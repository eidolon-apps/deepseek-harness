/** Submits approved runs to Eidolon Infra, follows them, and records how they end. */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import type { JobHandle, JobHooks, JobId, JobOutcome, JobRegistry, JobSpec } from '@deepseek-ai/dsh-jobs'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { EidolonInfra, ProgramOutcome } from '../service.ts'
import { answerWith, checkBaseline } from './baseline.ts'
import { openPoints, type Brief } from './brief.ts'
import { readCode, type Code } from './code.ts'
import { requireSourceConditions, runBaseline } from './comparison.ts'
import { TrainingError } from './error.ts'
import { evaluationScope, predictionDigest, verifyReport } from './verification.ts'
import { destination, destinationLabel, type Identity } from './identity.ts'
import { Project, trainingCurve, type Run, type RunResult } from './record.ts'
import { releaseDigest } from './release.ts'
import { handOverBelow, judge, report, type Judged, type Prediction } from './score.ts'
import { localBinding, validateLocalSelfTest } from './self-test.ts'
import { verifiedParts, type Example, type Parts } from './split.ts'
import { parseTable, readTable, type Table } from './table.ts'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap { training: 'training' }
}

const LAUNCHER = fileURLToPath(new URL('../../train/launch.py', import.meta.url))
const PLUGIN = fileURLToPath(new URL('../../', import.meta.url))
const EVALUATOR = join(PLUGIN, 'skills/eidolon-training/student/verify.py')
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

const progress = z.object({
  stage: z.string(), seconds: z.number().nonnegative().optional(), line: z.string().optional(),
  curve: trainingCurve.optional(),
})
/** Where a run is, as last reported. */
export type Progress = z.infer<typeof progress>
/** Monotonic stages within one observed call. Loss of connectivity does not start a new call. */
export const runStages = ['checking', 'preparing', 'submitting', 'submitted', 'queued', 'training', 'acceptance', 'saving', 'releasing', 'finished'] as const
const prediction = z.object({ id: z.number(), output: z.string(), confidence: z.number().optional() })
const outcome = z.object({
  curve: trainingCurve.optional(),
  seconds: z.number().optional(), error: z.string().optional(), detail: z.string().optional(),
  dev: z.array(prediction).optional(), test: z.array(prediction).optional(),
  weights: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
})

/** Resources of a run and where models are downloaded from. */
export interface RunSettings {
  /** Folder outside every project for orders, results, and the divided rows. */
  readonly home: string
  /** Maximum size of a local release receipt. Required for project-backed executions. */
  readonly maxViewBytes?: number
  readonly cpuCores: number
  readonly cpuMemoryMiB: number
  readonly gpuCores: number
  readonly gpuMemoryMiB: number
  /** Replaces huggingface.co inside the containers. */
  readonly modelHub?: string | undefined
  /** Sealed inputs, answers and comparison labels. Never chosen by a tool argument. */
  readonly holdoutFile?: string | undefined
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
  private readonly cards = new WeakMap<ToolExecution['token'], {
    local: string; identity: Identity; revision: number | undefined; sessionId: string | undefined
  }>()

  /**
   * @param infra - runs the launcher.
   * @param jobs - shows a run as a background job, whose end wakes the agent.
   * @param settings - resources and folders.
   */
  constructor(
    private readonly infra: Pick<EidolonInfra, 'available' | 'python'>, private readonly jobs: Pick<JobRegistry, 'start'>,
    private readonly settings: RunSettings,
  ) {}

  /** Infra and local evidence for a confirmed student delivery. */
  get delivery() { return { infra: this.infra, settings: this.settings } }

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
    requireSourceConditions(project, brief)
    if (brief.draft.teacher && (!project.sessionId || project.review(version)?.decision !== 'accept')) {
      throw new TrainingError('Review the exact teacher batch with train_review before proposing student training.', 'BRIEF_NOT_READY')
    }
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
    this.cards.set(exec.token, { local, identity, revision: project.projectRevision, sessionId: project.sessionId })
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
    readProject: () => Project | undefined, version: number, follower: Follower, exec: Pick<ToolExecution, 'token' | 'signal' | 'callId'>,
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
    if (brief === undefined || version !== brief.version || card.revision !== project.projectRevision
      || card.sessionId !== project.sessionId || card.local !== localBinding(project, brief, nextRun(project))) {
      throw new TrainingError('the training request no longer matches the confirmation card; ask for confirmation again', 'BRIEF_OUTDATED')
    }
    if (project.projectRevision === undefined) return { project, ...this.start(project, version, follower, identity) }
    const { sessionId } = project
    if (!sessionId) throw new TrainingError('Open the linked Session to start training.', 'BRIEF_OUTDATED')
    const directory = join(this.settings.home, project.id)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    return withFileLock(join(directory, 'training'), async () => {
      const current = project.reopen()
      if (current.id !== project.id || current.projectRevision !== card.revision) {
        throw new TrainingError('The project changed. Review the latest decision before training.', 'BRIEF_OUTDATED')
      }
      const { request, order, path } = this.prepareOrder(project, version, identity)
      const run = request.id
      if (existsSync(path)) throw new TrainingError('This order already exists. Reconcile the previous run.', 'RECORD_DAMAGED')
      const authorization = {
        sessionId, callId: exec.callId, site: identity.site, workspace: identity.workspace,
        scopeDigest: createHash('sha256').update(order).digest('hex'),
      }
      project.append({ ...request, authorization })
      await project.commit()
      try {
        writeFileSync(path, order, { mode: 0o600, flag: 'wx', flush: true })
        project.checkDispatch()
        return { project, run, job: this.follow(project, run, 'start', follower) }
      } catch (cause) {
        await this.end(project, run, { status: 'failed', error: 'not started: the approved order could not be dispatched' })
        throw new TrainingError('No call was submitted. Check the project and request a new card.', 'BRIEF_OUTDATED', { cause })
      }
    }, { signal: exec.signal })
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
    if (project.projectRevision !== undefined) throw new TrainingError('Request a training confirmation card.', 'BRIEF_OUTDATED')
    const { request, order, path } = this.prepareOrder(project, version, identity)
    mkdirSync(join(this.settings.home, project.id), { recursive: true, mode: 0o700 })
    writeFileSync(path, order, { mode: 0o600 })
    project.append(request)
    return { run: request.id, job: this.follow(project, request.id, 'start', follower) }
  }

  private prepareOrder(project: Project, version: number, identity: Identity) {
    const { brief, code, parts } = this.prepare(project, version)
    const { method, minutes = 0 } = brief.draft
    const gpus = method?.gpus ?? 0
    const run = nextRun(project)
    const { settings } = this
    const memory = method?.memory_gib === undefined ? (gpus === 0 ? settings.cpuMemoryMiB : settings.gpuMemoryMiB * gpus) : method.memory_gib * 1024
    const input = ({ id, input: text }: Example) => ({ id, input: text })
    const path = this.orderPath(project, run)
    const order = JSON.stringify({
      run, identity, local: localBinding(project, brief, run), app: `eidolon-train-${project.id}-${run}`, volume: volumeName(project), seconds: minutes * 60, python: PYTHON,
      gpus, cpu: gpus === 0 ? settings.cpuCores : settings.gpuCores * gpus, memory,
      env: settings.modelHub === undefined ? {} : { HF_ENDPOINT: settings.modelHub },
      requirements: code.requirements, code: code.files,
      args: { ...method?.params, classes: brief.facts.classes === undefined ? null : Object.keys(brief.facts.classes) },
      train: parts.train, dev: parts.dev.map(input), test: parts.test.map(input),
      ...brief.draft.teacher?.artifact ? { artifact: brief.draft.teacher.artifact } : {},
    })
    const request = { kind: 'run', id: run, version, minutes, gpus, memory_gib: memory / 1024 } as const
    return { request, order, path }
  }

  private checkOrder(project: Project, run: Run): void {
    if (project.projectRevision === undefined) return
    const { authorization } = run
    if (!authorization || authorization.sessionId !== project.sessionId) {
      throw new TrainingError('Follow or stop training in the initiating Session.', 'BRIEF_OUTDATED')
    }
    try {
      const bytes = readFileSync(this.orderPath(project, run.id))
      if (createHash('sha256').update(bytes).digest('hex') === authorization.scopeDigest) return
    } catch (cause) {
      throw new TrainingError('Cannot read the original training order. Check the original Host.', 'RECORD_DAMAGED', { cause })
    }
    throw new TrainingError('This training order differs from the approved request.', 'RECORD_DAMAGED')
  }

  /** No deployed app exists when a launch is explicitly denied or stopped before submission. */
  private confirmedRelease(project: Project, run: string, requireCall: boolean): { releaseDigest?: string } {
    if (project.projectRevision === undefined) return {}
    const path = realpathSync.native(this.orderPath(project, run))
    const markers = ['.submitting', '.app', '.call']
    if (!requireCall && !markers.some(suffix => existsSync(path.replace(/\.json$/u, suffix)))) return {}
    const limit = this.settings.maxViewBytes
    const digest = limit && releaseDigest(path, limit, requireCall)
    if (!digest) throw new TrainingError('The original deployment has no verified release receipt. Reconcile it before retrying.', 'INFRA_FAILED')
    return { releaseDigest: digest }
  }

  /**
   * Follow a run that an earlier process submitted. Never submits.
   * @param project - the project.
   * @param follower - who is told when the run ends.
   */
  resume(project: Project, follower: Follower): void {
    const { active } = project
    if (active === undefined || this.followed.has(this.key(project, active.id)) || !this.infra.available()) return
    this.checkOrder(project, active)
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
    this.checkOrder(project, run)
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
    this.checkOrder(project, project.run(run))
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
    await this.end(project, run, { status: 'stopped', ...this.confirmedRelease(project, run, false), ...seconds === undefined ? {} : { seconds } })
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
          .catch((): JobOutcome => ({ status: 'failed', detail: `Could not verify the outcome of ${run}. Reconcile it with train_status.` }))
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
    let observed = -1
    let acknowledgement: Promise<boolean> | undefined
    const path = this.orderPath(project, run)
    const onLine = (line: string): void => {
      const message = parseJson(line)
      const said = progress.safeParse(message)
      if (!said.success) {
        if (!accepting && message === undefined) handle.append(`${line}\n`, { channel: 'log' })
        return
      }
      const { stage, seconds } = said.data
      if (stage === 'submitting') submitting = true
      if (stage === 'acceptance') accepting = true
      const training = !accepting && stage === 'training'
      if (stage === 'submitted' && !project.run(run).submitted) {
        const marker = path.replace(/\.json$/u, '.call')
        const call = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : ''
        project.append({ kind: 'submitted', id: run, ...call ? { call } : {} })
        // The process callback cannot await storage. Keep the tracker responsible for completing the receipt.
        acknowledgement = project.commit().then(() => true, () => false)
      }
      if (stage === 'finished') finished = true
      const followed = this.followed.get(this.key(project, run))
      if (!followed) return
      const previous = followed.progress
      const index = runStages.findIndex(item => item === stage)
      if (stage !== 'unreachable' && (index === -1 || index < observed)) return
      if (seconds !== undefined && previous.seconds !== undefined && seconds < previous.seconds) return
      const curve = stage === 'training' || stage === 'acceptance' || stage === 'saving' || stage === 'releasing'
        ? said.data.curve : undefined
      if (curve && previous.curve && (curve.total !== previous.curve.total
        || curve.points.at(-1)!.step < previous.curve.points.at(-1)!.step)) return
      if (index >= 0) observed = index
      const data: Progress = {
        stage, seconds: seconds ?? previous.seconds, line: training ? said.data.line : undefined,
        curve: curve ?? previous.curve,
      }
      followed.progress = data
      handle.updateProgress([stage, data.seconds === undefined ? '' : `${String(data.seconds)} s`,
        data.curve ? `step ${data.curve.points.at(-1)!.step}/${data.curve.total}` : '', data.line ?? ''].filter(part => part !== '').join(' · '))
    }
    let ended: ProgramOutcome | undefined
    if (signal.aborted) return { status: 'killed', detail: `Tracking stopped. Check ${run} with train_status.` }
    try {
      this.checkOrder(project, project.run(run))
      if (command === 'start') project.checkDispatch()
      ended = await this.infra.python([LAUNCHER, command, path], { onLine, signal })
    } catch (_launchFailure) {
      // The client error can contain private data. The markers below still distinguish an uncertain submission.
    }
    if (acknowledgement && !await acknowledgement) {
      return { status: 'failed', detail: `Could not record the site response. Reconcile ${run} with train_status before retrying.` }
    }
    if (signal.aborted) return { status: 'killed', detail: `no longer following ${run}, which continues on Eidolon Infra` }
    if (!finished || ended?.exitCode !== 0) {
      let why = 'The launcher lost contact with Eidolon Infra. Check the connection and the run in train_status.'
      if (accepting) why = 'The acceptance result was not received. Check this run with train_status.'
      else if (ended?.exitCode === 3) why = 'the user has to sign in on the Eidolon Infra plugin page'
      // The durable marker precedes deployment. A lost response to spawn is not evidence that the call failed.
      const uncertain = submitting || project.run(run).submitted || existsSync(path.replace(/\.json$/u, '.submitting')) || existsSync(path.replace(/\.json$/u, '.call'))
      if (command === 'start' && !uncertain) {
        await this.end(project, run, { status: 'failed', error: `not started: ${why}` })
        return { status: 'failed', detail: `${run} did not start`, result: why }
      }
      return { status: 'failed', detail: `lost sight of ${run}, which may still run; check it with train_status`, result: why }
    }
    // Read again: another conversation may have written since.
    return this.settle(project.reopen(), run, accepting)
  }

  /** Check the supplied report from the original order folder without contacting the site. */
  verify(project: Project, id: string) {
    const limit = this.settings.maxViewBytes
    if (!limit) throw new TrainingError('Set a local verification size limit.', 'BRIEF_NOT_READY')
    return verifyReport(project, project.run(id), this.orderPath(project, id), limit)
  }

  /**
   * @param project - target selected by the initiating Session.
   * @param id - local run to evaluate.
   * @param signal - cancellation during account lookup.
   * @returns a fresh scope and fixed evaluator request. Only the confirmation text may be displayed.
   */
  async evaluation(project: Project, id: string, signal: AbortSignal) {
    const { holdoutFile, maxViewBytes } = this.settings
    if (!holdoutFile || !maxViewBytes) {
      throw new TrainingError('No sealed set configured. The Host operator can configure holdoutFile outside the workspace or supply an independent report. Do not ask for the answers.', 'BRIEF_NOT_READY')
    }
    const run = project.run(id)
    const path = this.orderPath(project, id)
    const identity = await destination(this.infra, signal)
    const { rows, matched, orderDigest, fileDigest, matches } = evaluationScope(project, run, path, holdoutFile, maxViewBytes)
    if (!matches(identity)) throw new TrainingError('Reconnect to the original Infra destination for this student.', 'BRIEF_OUTDATED')
    const target = destinationLabel(identity)
    const text = {
      en: `Reload ${id} on Eidolon Infra (${target})? Send ${matched} acceptance inputs and ${rows} sealed inputs for inference on 1 GPU (up to ${run.minutes} min). A separate CPU scorer receives predictions, baseline and answers (up to 120 s). No training or publication.`,
      zh: `在 Eidolon Infra（${target}）重载并复测 ${id} 吗？用 1 张显卡复现 ${matched} 条验收结果、预测 ${rows} 条封存输入，最多 ${run.minutes} 分钟。仅独立 CPU 评分任务接收预测、对照和答案，最多 120 秒。不训练或发布。`,
    }
    const args = [EVALUATOR, path, PLUGIN, holdoutFile, orderDigest, fileDigest] as const
    const binding = JSON.stringify([project.viewId, project.sessionId, project.projectRevision, args, identity])
    return { text, binding, args, path, orderDigest }
  }

  /**
   * @param project - selected project, rechecked after approval.
   * @param id - run named by the confirmation.
   * @param card - private scope of the one-use confirmation.
   * @param signal - cancellation of this invocation.
   */
  async evaluate(project: Project, id: string, card: string, signal: AbortSignal): Promise<void> {
    const { binding, args, path, orderDigest } = await this.evaluation(project, id, signal)
    if (card !== binding) throw new TrainingError('The evaluation changed. Review the latest scope before proceeding.', 'BRIEF_OUTDATED')
    project.checkDispatch()
    const request = randomUUID()
    const onLine = () => {} // The Host reads only the bounded report after confirmed release.
    const result = await this.infra.python([...args, request], { signal, onLine }).catch(() => undefined)
    if (result?.exitCode === 0) return
    const stop = [EVALUATOR, '--stop', path, PLUGIN, orderDigest, request] as const
    const release = await this.infra.python(stop, { signal: AbortSignal.timeout(STOP_TIMEOUT_MS), onLine }).catch(() => undefined)
    if (release?.exitCode !== 0) {
      throw new TrainingError('Independent evaluation release unknown. Check the original Infra app. Do not resubmit.', 'INFRA_FAILED')
    }
    signal.throwIfAborted()
    throw new TrainingError('Independent evaluation unconfirmed. Check the original report and site. Do not resubmit.', 'INFRA_FAILED')
  }

  /** Score a finished run and record it. */
  private async settle(project: Project, run: string, accepting: boolean): Promise<JobOutcome> {
    let found: z.infer<typeof outcome>
    try { found = this.outcome(project, run) ?? {} } catch (error) {
      if (!(error instanceof TrainingError)) throw error
      await this.end(project, run, { status: 'failed', error: error.message })
      return { status: 'failed', detail: `${run} could not be judged`, result: error.message }
    }
    const { seconds } = found
    const proof = this.confirmedRelease(project, run, found.error === undefined)
    const time = seconds === undefined ? proof : { seconds, ...proof }
    const brief = project.briefs.find(({ version }) => version === project.run(run).version)
    if (found.error !== undefined || found.dev === undefined || found.test === undefined || brief === undefined) {
      let error = 'Acceptance failed. Check predict.py and its predictions on self-test inputs.'
      if (found.error === 'timeout') error = 'timeout'
      else if (!accepting && found.error !== 'acceptance') {
        error = [found.error ?? 'no result', found.detail ?? ''].filter(part => part !== '').join('\n')
      }
      await this.end(project, run, { status: 'failed', ...time, error })
      return { status: 'failed', detail: `${run} failed`, result: error }
    }
    let result: RunResult
    try {
      result = this.scoreRun(project, run, brief, found.dev, found.test)
      if (brief.draft.teacher?.artifact) {
        if (!found.weights) throw new TrainingError('Missing student weights digest.', 'RECORD_DAMAGED')
        result.model.verification = { weights: found.weights, predictions: predictionDigest(found.test) }
      }
    } catch (error) {
      if (!(error instanceof TrainingError)) throw error
      await this.end(project, run, { status: 'failed', ...time, error: `trained, but not judged: ${error.message}` })
      return { status: 'failed', detail: `${run} could not be judged`, result: error.message }
    }
    await this.end(project, run, { status: 'done', ...time, result, ...found.curve && { curve: found.curve } })
    return { status: 'completed', detail: `${run} finished`, result: JSON.stringify({ run, version: brief.version, ...time, ...result }) }
  }

  private scoreRun(project: Project, run: string, brief: Brief, dev: readonly Prediction[], test: readonly Prediction[]): RunResult {
    const { table, parts } = this.rows(project, brief)
    const { standard } = brief.draft
    const below = handOverBelow(standard, parts.dev, dev)
    const baseline = runBaseline(project, brief, run)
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
  private async end(project: Project, id: string, how: Omit<NonNullable<Run['end']>, 'kind' | 'at' | 'id'>): Promise<void> {
    const now = project.reopen()
    if (now.run(id).end !== undefined) return
    now.append({ kind: 'end', id, ...how })
    await now.commit()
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
