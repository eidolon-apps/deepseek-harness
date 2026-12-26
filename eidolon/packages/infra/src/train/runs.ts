/** Submits approved runs to Eidolon Infra, follows them, and records how they end. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { JobHandle, JobHooks, JobId, JobOutcome, JobRegistry, JobSpec } from '@deepseek-ai/dsh-jobs'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { EidolonInfra, ProgramOutcome } from '../service.ts'
import { answerWith, checkBaseline } from './baseline.ts'
import { openPoints, type Brief } from './brief.ts'
import { readCode, type Code } from './code.ts'
import { TrainingError } from './error.ts'
import { destination, type Identity } from './identity.ts'
import { Project, type Run, type RunResult } from './record.ts'
import { handOverBelow, judge, report, type Judged, type Prediction } from './score.ts'
import { localBinding, validateLocalSelfTest } from './self-test.ts'
import { verifiedParts, type Example, type Parts } from './split.ts'
import { parseTable, readTable, type Table } from './table.ts'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap { training: 'training' }
}

const LAUNCHER = fileURLToPath(new URL('../../train/launch.py', import.meta.url))
const PYTHON = '3.13'
const STOP_TIMEOUT_MS = 120_000
/**
 * DSH calls JobHooks.cancel for both teardown and job_kill. Only teardown detaches the tracker.
 * @param reason - forwarded by the Jobs registry. An absent reason is an explicit cancellation.
 * @returns whether the call should continue unattended on Infra.
 */
export function isTrackerTeardown(reason?: string): boolean {
  return reason === 'owner disposed' || reason === 'jobs service disposed' || reason === 'host shutdown'
}

const progress = z.object({ stage: z.string(), seconds: z.number().optional(), line: z.string().optional() })
/** Where a run is, as last reported. */
export type Progress = z.infer<typeof progress>
const prediction = z.object({ id: z.number(), output: z.string(), confidence: z.number().optional() })
const outcome = z.object({
  seconds: z.number().optional(), error: z.string().optional(), detail: z.string().optional(),
  dev: z.array(prediction).optional(), test: z.array(prediction).optional(),
})

/** Resources of a run and where models are downloaded from. */
export interface RunSettings {
  /** Folder outside every project for orders, results, and the divided rows. */
  readonly home: string
  readonly cpuCores: number
  readonly cpuMemoryMiB: number
  readonly gpuCores: number
  readonly gpuMemoryMiB: number
  /** Replaces huggingface.co inside the containers. */
  readonly modelHub?: string | undefined
}

/** Who follows a run. */
export type Follower = Pick<JobSpec, 'owner' | 'toolCall'>

interface Followed {
  progress: Progress
  stopping?: Promise<void>
  readonly stop: AbortController
  readonly worker: Promise<JobOutcome>
}

/** The rows, code, and table a brief stands for, as they are now. */
export interface Prepared { readonly table: Table; readonly parts: Parts; readonly code: Code }

/** The runs of every project this Host has open. */
export class Runs {
  private readonly followed = new Map<string, Followed>()
  private readonly cards = new WeakMap<ToolExecution['token'], { local: string; identity: Identity }>()

  /**
   * @param infra - runs the launcher.
   * @param jobs - shows a run as a background job, whose end wakes the agent.
   * @param settings - resources and folders.
   */
  constructor(
    private readonly infra: Pick<EidolonInfra, 'available' | 'python'>, private readonly jobs: Pick<JobRegistry, 'start'>,
    private readonly settings: RunSettings,
  ) {}

  /**
   * Check that a version can be trained as it was approved.
   * @param project - the project.
   * @param version - the version the user approves.
   * @returns the brief with everything it stands for.
   * @throws {TrainingError} when another version is newer, something is open or changed since, or a run is active.
   */
  prepare(project: Project, version: number): { brief: Brief } & Prepared {
    const { brief, active } = project
    if (brief === undefined || brief.version !== version) {
      throw new TrainingError(`version ${String(version)} is not the newest; the newest is ${String(brief?.version ?? 'none')}`, 'BRIEF_OUTDATED')
    }
    if (active !== undefined) throw new TrainingError(`${active.id} has not ended; wait for it or stop it first`, 'RUN_ACTIVE')
    const table = readTable(resolve(project.folder, brief.draft.data.file))
    const { parts, facts } = verifiedParts(table, brief, project)
    const measured = { ...brief, facts: { ...facts, code: brief.facts.code } }
    const open = openPoints(measured)
    if (open.length > 0 || brief.draft.method === undefined) throw new TrainingError(open.join('; '), 'BRIEF_NOT_READY')
    const baseline = project.baseline
    if (brief.draft.data.current === undefined && baseline !== undefined) checkBaseline(baseline, table, brief.draft.data.answer)
    const code = readCode(resolve(project.folder, brief.draft.method.code), table.digest)
    if (code.digest !== brief.facts.code) {
      throw new TrainingError(`the training code changed after version ${String(version)}; call train_brief again so that the user approves what will run`, 'BRIEF_OUTDATED')
    }
    return { brief: measured, table, code, parts }
  }

  /**
   * Bind the card to one execution. DSH dispatches that execution only after confirmation.
   * @param project - the project when DSH requests confirmation.
   * @param version - the proposed version.
   * @param exec - the registry's single-call identity.
   * @returns the checked brief and authenticated recipient to display.
   */
  async forApproval(project: Project, version: number, exec: Pick<ToolExecution, 'token' | 'signal'>): Promise<{ brief: Brief; identity: Identity }> {
    const { brief } = this.prepare(project, version)
    const local = localBinding(project, brief, nextRun(project))
    const identity = await destination(this.infra, exec.signal)
    this.cards.set(exec.token, { local, identity })
    return { brief, identity }
  }

  /**
   * Consume the matching card once before submitting the approved run.
   * @param readProject - reads the current project synchronously after the destination check.
   * @param version - confirmed version.
   * @param follower - who is told when the run ends.
   * @param exec - the execution DSH approved.
   * @returns the dispatched project and its run and job ids.
   * @throws {TrainingError} when the card is absent or stale, or the brief can no longer run.
   */
  async startApproved(
    readProject: () => Project | undefined, version: number, follower: Follower, exec: Pick<ToolExecution, 'token' | 'signal'>,
  ): Promise<{ project: Project; run: string; job: JobId }> {
    const card = this.cards.get(exec.token)
    this.cards.delete(exec.token)
    if (!card) throw new TrainingError('Request a new training confirmation card.', 'BRIEF_OUTDATED')
    const identity = await destination(this.infra, exec.signal)
    if (!isDeepStrictEqual(identity, card.identity)) {
      throw new TrainingError('The Eidolon Infra destination changed. Check the connected account and request a new card.', 'BRIEF_OUTDATED')
    }
    const project = readProject()
    if (project === undefined) throw new TrainingError('the approved project is no longer here', 'BRIEF_OUTDATED')
    const { brief } = project
    if (brief === undefined || version !== brief.version || card.local !== localBinding(project, brief, nextRun(project))) {
      throw new TrainingError('the training request no longer matches the confirmation card; ask for confirmation again', 'BRIEF_OUTDATED')
    }
    return { project, ...this.start(project, version, follower, identity) }
  }

  /**
   * Submit the newest version. The caller has the user's approval for it.
   * @param project - the project.
   * @param version - the approved version.
   * @param follower - who is told when the run ends.
   * @param identity - approved recipient, checked again by the launcher before using the site.
   * @returns the run's id and its job.
   */
  start(project: Project, version: number, follower: Follower, identity: Identity): { run: string; job: JobId } {
    const { brief, code, parts } = this.prepare(project, version)
    const { method, minutes = 0 } = brief.draft
    const gpus = method?.gpus ?? 0
    const run = nextRun(project)
    const { settings } = this
    const memory = method?.memory_gib === undefined ? (gpus === 0 ? settings.cpuMemoryMiB : settings.gpuMemoryMiB * gpus) : method.memory_gib * 1024
    const input = ({ id, input: text }: Example) => ({ id, input: text })
    const path = this.orderPath(project, run)
    mkdirSync(join(settings.home, project.id), { recursive: true, mode: 0o700 })
    writeFileSync(path, JSON.stringify({
      run, identity, local: localBinding(project, brief, run), app: `eidolon-train-${project.id}-${run}`, volume: volumeName(project), seconds: minutes * 60, python: PYTHON,
      gpus, cpu: gpus === 0 ? settings.cpuCores : settings.gpuCores * gpus, memory,
      env: settings.modelHub === undefined ? {} : { HF_ENDPOINT: settings.modelHub },
      requirements: code.requirements, code: code.files,
      args: { ...method?.params, classes: brief.facts.classes === undefined ? null : Object.keys(brief.facts.classes) },
      train: parts.train, dev: parts.dev.map(input), test: parts.test.map(input),
    }), { mode: 0o600 })
    project.append({ kind: 'run', id: run, version, minutes, gpus, memory_gib: memory / 1024 })
    return { run, job: this.follow(project, run, 'start', follower) }
  }

  /**
   * Follow a run that an earlier process submitted. Never submits.
   * @param project - the project.
   * @param follower - who is told when the run ends.
   */
  resume(project: Project, follower: Follower): void {
    const { active } = project
    if (active === undefined || this.followed.has(this.key(project, active.id)) || !this.infra.available()) return
    this.follow(project, active.id, 'follow', follower)
  }

  /**
   * Tell where a run is.
   * @param project - the project.
   * @param run - the run's id.
   * @returns what was last reported, or undefined while nobody follows it.
   */
  progress(project: Project, run: string): Progress | undefined { return this.followed.get(this.key(project, run))?.progress }

  /**
   * Stop a run.
   * @param project - the project.
   * @param run - the run.
   * @returns once Eidolon Infra confirmed that nothing of it runs.
   * @throws {TrainingError} when it has ended already or Eidolon Infra did not confirm.
   */
  async stop(project: Project, run: Run): Promise<void> {
    if (run.end !== undefined) throw new TrainingError(`${run.id} has ended already`, 'RUN_NOT_FOUND')
    const followed = this.followed.get(this.key(project, run.id))
    if (!followed) return this.release(project, run.id)
    return this.cancel(project, run.id, followed)
  }

  private cancel(project: Project, run: string, followed: Followed): Promise<void> {
    followed.stop.abort()
    // Quiesce the submitter before looking up its app. Only the Job, never the worker, waits for release.
    followed.stopping ??= followed.worker.then(() => this.release(project, run, followed.progress.seconds))
    return followed.stopping
  }

  private async release(project: Project, run: string, seconds?: number): Promise<void> {
    let stopped = false
    try {
      const { exitCode } = await this.infra.python([LAUNCHER, 'stop', this.orderPath(project, run)], {
        onLine: line => { if (progress.safeParse(parseJson(line)).data?.stage === 'stopped') stopped = true },
        signal: AbortSignal.timeout(STOP_TIMEOUT_MS),
      })
      if (exitCode !== 0 || !stopped) throw new TrainingError('Missing release confirmation.', 'INFRA_FAILED')
    } catch (cause) {
      throw new TrainingError(`Eidolon Infra did not confirm the stop, so ${run} may still run. Check it with train_status.`, 'INFRA_FAILED', { cause })
    }
    this.end(project, run, { status: 'stopped', ...seconds === undefined ? {} : { seconds } })
  }

  /**
   * Read a finished run's self-test answers.
   * @param project - the project as it was read last.
   * @param run - the run.
   * @param options - workspace reads require bound local files with a byte limit. Tool reads allow legacy orders.
   * @returns the judged self-test rows and the table they came from.
   * @throws {TrainingError} when the run gave no result or the table changed since.
   */
  selfTest(project: Project, run: Run, options?: { readonly localOnly: true; readonly maxBytes: number }): { rows: Judged[]; table: Table; brief: Brief } {
    const brief = project.briefs.find(({ version }) => version === run.version)
    if (run.end?.result === undefined || brief === undefined) throw new TrainingError(`${run.id} has no results`, 'RUN_NOT_FOUND')
    const local = options?.localOnly ? validateLocalSelfTest(project, brief, run, this.orderPath(project, run.id), options.maxBytes) : undefined
    const { table, parts } = this.rows(project, brief, local?.table)
    const { dev } = this.outcome(project, run.id, local?.result) ?? {}
    const expected = new Set(parts.dev.map(({ id }) => id))
    if (dev === undefined || dev.length !== expected.size || !dev.every(({ id }) => expected.delete(id))) {
      throw new TrainingError(`${run.id} has no matching self-test results`, 'RECORD_DAMAGED')
    }
    return { rows: judge(parts.dev, dev, run.end.result.hand_over_below), table, brief }
  }

  private follow(project: Project, run: string, command: 'start' | 'follow', follower: Follower): JobId {
    const key = this.key(project, run)
    const stop = new AbortController()
    return this.jobs.start({
      ...follower, kind: 'training', label: `${run} on Eidolon Infra`,
      run: (handle: JobHandle): JobHooks => {
        // Starts after `followed` holds this run, so that the first progress line has somewhere to go.
        const worker = Promise.resolve().then(() => this.watch(project, run, command, handle, stop.signal))
        const followed: Followed = { progress: { stage: command === 'start' ? 'preparing' : 'checking' }, stop, worker }
        this.followed.set(key, followed)
        const settled = worker.then(async (result): Promise<JobOutcome> => {
          if (!followed.stopping) return result
          try {
            await followed.stopping
          } catch (_unconfirmed) {
            return { status: 'failed', detail: `The stop of ${run} is unconfirmed. Check it with train_status.` }
          }
          return { status: 'killed', detail: `${run} was stopped` }
        }).finally(() => { this.followed.delete(key) })
        return {
          done: settled,
          cancel: (reason) => {
            if (stop.signal.aborted) return
            if (isTrackerTeardown(reason)) { stop.abort(); return }
            void this.cancel(project, run, followed)
          },
        }
      },
    })
  }

  private async watch(project: Project, run: string, command: 'start' | 'follow', handle: JobHandle, signal: AbortSignal): Promise<JobOutcome> {
    let finished = false
    let accepting = false
    let submitting = false
    const onLine = (line: string): void => {
      const said = progress.safeParse(parseJson(line))
      if (!said.success) {
        if (!accepting) handle.append(`${line}\n`, { channel: 'log' })
        return
      }
      const { stage, seconds } = said.data
      if (stage === 'submitting') submitting = true
      if (stage === 'acceptance') accepting = true
      const training = !accepting && stage === 'training'
      const data: Progress = { stage, seconds, line: training ? said.data.line : undefined }
      if (data.stage === 'submitted' && !project.run(run).submitted) project.append({ kind: 'submitted', id: run })
      if (data.stage === 'finished') finished = true
      const followed = this.followed.get(this.key(project, run))
      if (followed !== undefined) followed.progress = { ...followed.progress, ...data }
      handle.updateProgress([data.stage, data.seconds === undefined ? '' : `${String(data.seconds)} s`, data.line ?? ''].filter(part => part !== '').join(' · '))
    }
    let ended: ProgramOutcome | undefined
    if (signal.aborted) return { status: 'killed', detail: `Tracking stopped. Check ${run} with train_status.` }
    try {
      ended = await this.infra.python([LAUNCHER, command, this.orderPath(project, run)], { onLine, signal })
    } catch (_launchFailure) {
      // The client error can contain private data. The markers below still distinguish an uncertain submission.
    }
    if (signal.aborted) return { status: 'killed', detail: `no longer following ${run}, which continues on Eidolon Infra` }
    if (!finished || ended?.exitCode !== 0) {
      let why = 'The launcher lost contact with Eidolon Infra. Check the connection and the run in train_status.'
      if (accepting) why = 'The acceptance result was not received. Check this run with train_status.'
      else if (ended?.exitCode === 3) why = 'the user has to sign in on the Eidolon Infra plugin page'
      // The durable marker precedes deployment. A lost response to spawn is not evidence that the call failed.
      const path = this.orderPath(project, run)
      const uncertain = submitting || project.run(run).submitted || existsSync(path.replace(/\.json$/u, '.submitting')) || existsSync(path.replace(/\.json$/u, '.call'))
      if (command === 'start' && !uncertain) {
        this.end(project, run, { status: 'failed', error: `not started: ${why}` })
        return { status: 'failed', detail: `${run} did not start`, result: why }
      }
      return { status: 'failed', detail: `lost sight of ${run}, which may still run; check it with train_status`, result: why }
    }
    // Read again: another conversation may have written since.
    return this.settle(Project.open(project.folder), run, accepting)
  }

  /** Score a finished run and record it. */
  private settle(project: Project, run: string, accepting: boolean): JobOutcome {
    let found: z.infer<typeof outcome>
    try { found = this.outcome(project, run) ?? {} } catch (error) {
      if (!(error instanceof TrainingError)) throw error
      this.end(project, run, { status: 'failed', error: error.message })
      return { status: 'failed', detail: `${run} could not be judged`, result: error.message }
    }
    const { seconds } = found
    const time = seconds === undefined ? {} : { seconds }
    const brief = project.briefs.find(({ version }) => version === project.run(run).version)
    if (found.error !== undefined || found.dev === undefined || found.test === undefined || brief === undefined) {
      let error = 'Acceptance failed. Check predict.py and its predictions on self-test inputs.'
      if (found.error === 'timeout') error = 'timeout'
      else if (!accepting && found.error !== 'acceptance') {
        error = [found.error ?? 'no result', found.detail ?? ''].filter(part => part !== '').join('\n')
      }
      this.end(project, run, { status: 'failed', ...time, error })
      return { status: 'failed', detail: `${run} failed`, result: error }
    }
    let result: RunResult
    try { result = this.scoreRun(project, run, brief, found.dev, found.test) } catch (error) {
      if (!(error instanceof TrainingError)) throw error
      this.end(project, run, { status: 'failed', ...time, error: `trained, but not judged: ${error.message}` })
      return { status: 'failed', detail: `${run} could not be judged`, result: error.message }
    }
    this.end(project, run, { status: 'done', ...time, result })
    return { status: 'completed', detail: `${run} finished`, result: JSON.stringify({ run, version: brief.version, ...time, ...result }) }
  }

  private scoreRun(project: Project, run: string, brief: Brief, dev: readonly Prediction[], test: readonly Prediction[]): RunResult {
    const { table, parts } = this.rows(project, brief)
    const { standard } = brief.draft
    const below = handOverBelow(standard, parts.dev, dev)
    const { current } = brief.draft.data
    const baseline = current === undefined ? project.baselineBeforeRun(run) : { kind: 'column', column: current } as const
    const uses = project.runs.filter(other => other.end?.status === 'done'
      && project.briefs.some(({ version, facts }) => version === other.version && facts.digests.test === brief.facts.digests.test)).length
    return {
      acceptance: report(standard, judge(parts.test, test, below)),
      self_test: report(standard, judge(parts.dev, dev, below)),
      ...baseline === undefined ? {} : { baseline_on_acceptance: report(standard, judge(parts.test, answerWith(baseline, table, parts.test, brief.draft.data.answer), undefined)) },
      acceptance_use: uses + 1,
      ...below === undefined ? {} : { hand_over_below: below },
      model: { volume: volumeName(project), path: `${run}/model` },
    }
  }

  private rows(project: Project, brief: Brief, bytes?: Buffer): { table: Table; parts: Parts } {
    const path = resolve(project.folder, brief.draft.data.file)
    const table = bytes === undefined ? readTable(path) : parseTable(path, bytes)
    return { table, parts: verifiedParts(table, brief, project).parts }
  }

  /** What the launcher wrote when the run ended; undefined before that. */
  private outcome(project: Project, run: string, contents?: string): z.infer<typeof outcome> | undefined {
    const path = this.orderPath(project, run).replace(/\.json$/u, '.result.json')
    if (contents === undefined && !existsSync(path)) return undefined
    const parsed = outcome.safeParse(parseJson(contents ?? readFileSync(path, 'utf8')))
    if (!parsed.success) throw new TrainingError(`${run} has an unreadable result`, 'RECORD_DAMAGED', { cause: parsed.error })
    return parsed.data
  }

  /** Record how a run ended, once. */
  private end(project: Project, id: string, how: { status: 'done' | 'failed' | 'stopped'; seconds?: number; error?: string; result?: RunResult }): void {
    const now = Project.open(project.folder)
    if (now.run(id).end === undefined) now.append({ kind: 'end', id, ...how })
  }

  private key(project: Project, run: string): string { return `${project.id}/${run}` }

  private orderPath(project: Project, run: string): string { return join(this.settings.home, project.id, `${run}.json`) }
}

/**
 * Name a path the way a brief keeps it.
 * @param folder - the project folder.
 * @param path - absolute or relative to the folder.
 * @returns relative to the folder when it is inside, otherwise absolute.
 */
export function briefPath(folder: string, path: string): string {
  const inside = relative(folder, resolve(folder, path))
  return inside.startsWith('..') || isAbsolute(inside) ? resolve(folder, path) : inside
}

const volumeName = (project: Project): string => `eidolon-train-${project.id}`
const nextRun = (project: Project): string => `run-${String(project.runs.length + 1)}`

function parseJson(line: string): unknown {
  try { return JSON.parse(line) } catch (_plainText) { return undefined }
}
