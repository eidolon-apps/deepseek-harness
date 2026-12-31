/** Submits approved runs to Eidolon Infra, follows them, and records how they end. */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import type { JobHandle, JobId, JobOutcome, JobRegistry, JobSpec } from '@deepseek-ai/dsh-jobs'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { ProgramOutcome } from '../service.ts'
import { answerWith, checkBaseline } from './baseline.ts'
import { openPoints, type Brief } from './brief.ts'
import { methodCode, TEXT_ROUTE, type Code } from './code.ts'
import { requireSourceConditions, runBaseline } from './comparison.ts'
import { TrainingError } from './error.ts'
import { evaluationScope, predictionDigest, verifyReport } from './verification.ts'
import { checkGrant, computeGrant, destination, destinationLabel, type ComputeGrant, type ComputeInfra, type Identity } from './identity.ts'
import { TrainingRecord, trainingCurve, type Run, type RunResult } from './record.ts'
import { Approvals, authorize, ManagedJobs } from './execution.ts'
import { confirmedRelease, hasSubmission, stopOrder } from './release.ts'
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
  /** Folder outside every record for orders, results, and the divided rows. */
  readonly home: string
  /** Maximum size of a local release receipt. Required for record-backed executions. */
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

/** The rows, code, and table a brief stands for, as they are now. */
export interface Prepared { readonly table: Table; readonly parts: Parts; readonly code: Code }

/** The runs of every record this Host has open. */
export class Runs {
  private readonly followed = new ManagedJobs<Progress>()
  private readonly evaluations = new Approvals<{ binding: string; grant: ComputeGrant | undefined }>()
  private readonly cards = new Approvals<{
    local: string; identity: Identity; revision: number; sessionId: TrainingRecord['sessionId']; grant: ComputeGrant | undefined
  }>()

  /**
   * @param infra - runs the launcher.
   * @param jobs - shows a run as a background job, whose end wakes the agent.
   * @param settings - resources and folders.
   */
  constructor(
    private readonly infra: ComputeInfra, private readonly jobs: Pick<JobRegistry, 'start'>,
    private readonly settings: RunSettings,
  ) {}

  /** Infra and local evidence for a confirmed student delivery. */
  get delivery() { return { infra: this.infra, settings: this.settings } }

  /**
   * Check that a version can be trained as it was approved.
   * @param record - the record.
   * @param version - the version the user approves.
   * @returns the brief with everything it stands for.
   * @throws {TrainingError} when another version is newer, something is open or changed since, or a run is active.
   */
  prepare(record: TrainingRecord, version: number): { brief: Brief } & Prepared {
    const { brief, active } = record
    if (brief === undefined || brief.version !== version) {
      throw new TrainingError(`version ${String(version)} is not the newest; the newest is ${String(brief?.version ?? 'none')}`, 'BRIEF_OUTDATED')
    }
    if (active !== undefined) throw new TrainingError(`${active.id} has not ended; wait for it or stop it first`, 'RUN_ACTIVE')
    requireSourceConditions(record, brief)
    if (brief.draft.teacher && record.review(version)?.decision !== 'accept') {
      throw new TrainingError('Review the exact teacher batch with train_review before proposing student training.', 'BRIEF_NOT_READY')
    }
    const table = readTable(resolve(record.folder, brief.draft.data.file))
    const { parts, facts } = verifiedParts(table, brief, record)
    const measured = { ...brief, facts: { ...facts, code: brief.facts.code } }
    const open = openPoints(measured)
    if (open.length > 0 || brief.draft.method === undefined) throw new TrainingError(open.join('; '), 'BRIEF_NOT_READY')
    const baseline = record.baseline
    if (brief.draft.data.current === undefined && baseline !== undefined) checkBaseline(baseline, table, brief.draft.data.answer)
    const code = methodCode(record.folder, brief.draft.method.code, table.digest)
    if (code.digest !== brief.facts.code) {
      throw new TrainingError(`the training code changed after version ${String(version)}; call train_brief again so that the user approves what will run`, 'BRIEF_OUTDATED')
    }
    return { brief: measured, table, code, parts }
  }

  /**
   * Bind the checked order to one execution, with its automatic authorization if available.
   * @param record - the record when DSH requests confirmation.
   * @param version - the proposed version.
   * @param exec - the registry's single-call identity.
   * @returns the checked brief, recipient and whether a confirmation can be skipped.
   */
  async forApproval(record: TrainingRecord, version: number, exec: Pick<ToolExecution, 'token' | 'signal'>) {
    const { brief } = this.prepare(record, version)
    const local = localBinding(record, brief, nextRun(record))
    const identity = await destination(this.infra, exec.signal)
    const grant = computeGrant(this.infra, identity)
    this.cards.bind(exec.token, { local, identity, revision: record.revision, sessionId: record.sessionId, grant })
    return { brief, identity, automatic: !!grant }
  }

  /**
   * Consume the matching card once before submitting the approved run.
   * @param readRecord - reads the current record synchronously after the destination check.
   * @param version - confirmed version.
   * @param follower - who is told when the run ends.
   * @param exec - the execution DSH approved.
   * @returns the dispatched record and its run and job ids.
   * @throws {TrainingError} when the card is absent or stale, or the brief can no longer run.
   */
  async startApproved(
    readRecord: () => TrainingRecord | undefined, version: number, follower: Follower, exec: Pick<ToolExecution, 'token' | 'signal' | 'callId'>,
  ): Promise<{ record: TrainingRecord; run: string; job: JobId; automatic: boolean }> {
    const card = this.cards.take(exec.token)
    const identity = await destination(this.infra, exec.signal)
    if (!isDeepStrictEqual(identity, card.identity)) {
      throw new TrainingError('The Eidolon Infra destination changed. Check the connected account and request a new card.', 'BRIEF_OUTDATED')
    }
    checkGrant(this.infra, identity, card.grant)
    const record = readRecord()
    if (record === undefined) throw new TrainingError('the approved record is no longer here', 'BRIEF_OUTDATED')
    const { brief } = record
    if (brief === undefined || version !== brief.version || card.revision !== record.revision
      || card.sessionId !== record.sessionId || card.local !== localBinding(record, brief, nextRun(record))) {
      throw new TrainingError('the training request no longer matches the confirmation card; ask for confirmation again', 'BRIEF_OUTDATED')
    }
    const directory = join(this.settings.home, record.id)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    return withFileLock(join(directory, 'training'), async () => {
      const current = record.reopen()
      if (current.id !== record.id || current.revision !== card.revision) {
        throw new TrainingError('The record changed. Review the latest decision before training.', 'BRIEF_OUTDATED')
      }
      const { request, order, path } = this.prepareOrder(record, version, identity)
      const run = request.id
      if (existsSync(path)) throw new TrainingError('This order already exists. Reconcile the previous run.', 'RECORD_DAMAGED')
      checkGrant(this.infra, identity, card.grant)
      const authorization = authorize(record, exec, identity, order)
      record.append({ ...request, authorization })
      await record.commit()
      try {
        writeFileSync(path, order, { mode: 0o600, flag: 'wx', flush: true })
        record.checkDispatch()
        return { record, run, job: this.follow(record, run, 'start', follower, card.grant), automatic: !!card.grant }
      } catch (cause) {
        await this.end(record, run, { status: 'failed', error: 'not started: the approved order could not be dispatched' })
        throw new TrainingError('No call was submitted. Check the record and request a new card.', 'BRIEF_OUTDATED', { cause })
      }
    }, { signal: exec.signal })
  }

  private prepareOrder(record: TrainingRecord, version: number, identity: Identity) {
    const { brief, code, parts } = this.prepare(record, version)
    const { method, minutes = 0 } = brief.draft
    const gpus = method?.gpus ?? 0
    const run = nextRun(record)
    const { settings } = this
    const memory = method?.memory_gib === undefined ? (gpus === 0 ? settings.cpuMemoryMiB : settings.gpuMemoryMiB * gpus) : method.memory_gib * 1024
    const input = ({ id, input: text }: Example) => ({ id, input: text })
    const path = this.orderPath(record, run)
    const order = JSON.stringify({
      run, identity, local: localBinding(record, brief, run), app: `eidolon-train-${record.id}-${run}`, volume: volumeName(record), seconds: minutes * 60, python: PYTHON,
      gpus, cpu: gpus === 0 ? settings.cpuCores : settings.gpuCores * gpus, memory,
      env: settings.modelHub === undefined ? {} : { HF_ENDPOINT: settings.modelHub },
      requirements: code.requirements, code: code.files,
      args: { ...method?.params, classes: brief.facts.classes === undefined ? null : Object.keys(brief.facts.classes) },
      train: parts.train, dev: parts.dev.map(input), test: parts.test.map(input),
      ...method?.code === TEXT_ROUTE ? { artifact: 'classifier.json' }
        : brief.draft.teacher?.artifact ? { artifact: brief.draft.teacher.artifact } : {},
    })
    const request = { kind: 'run', id: run, version, minutes, gpus, memory_gib: memory / 1024 } as const
    return { request, order, path }
  }

  private checkOrder(record: TrainingRecord, run: Run): void {
    const { authorization } = run
    if (authorization.sessionId !== record.sessionId) {
      throw new TrainingError('Follow or stop training in the initiating Session.', 'BRIEF_OUTDATED')
    }
    try {
      const bytes = readFileSync(this.orderPath(record, run.id))
      if (createHash('sha256').update(bytes).digest('hex') === authorization.scopeDigest) return
    } catch (cause) {
      throw new TrainingError('Cannot read the original training order. Check the original Host.', 'RECORD_DAMAGED', { cause })
    }
    throw new TrainingError('This training order differs from the approved request.', 'RECORD_DAMAGED')
  }

  /** No deployed app exists when a launch is explicitly denied or stopped before submission. */
  private confirmedRelease(record: TrainingRecord, run: string, requireCall: boolean): { releaseDigest?: string } {
    const path = realpathSync.native(this.orderPath(record, run))
    return confirmedRelease(path, this.settings.maxViewBytes, requireCall)
  }

  /**
   * Follow a run that an earlier process submitted. Never submits.
   * @param record - the record.
   * @param follower - who is told when the run ends.
   */
  resume(record: TrainingRecord, follower: Follower): void {
    const { active } = record
    if (active === undefined || this.followed.has(this.key(record, active.id)) || !this.infra.available()) return
    this.checkOrder(record, active)
    this.follow(record, active.id, 'follow', follower)
  }

  /**
   * Tell where a run is.
   * @param record - the record.
   * @param run - the run's id.
   * @returns what was last reported, or undefined while nobody follows it.
   */
  progress(record: TrainingRecord, run: string): Progress | undefined { return this.followed.get(this.key(record, run))?.progress }

  /**
   * Stop a run.
   * @param record - the record.
   * @param run - the run.
   * @returns once Eidolon Infra confirmed that nothing of it runs.
   * @throws {TrainingError} when it has ended already or Eidolon Infra did not confirm.
   */
  async stop(record: TrainingRecord, run: Run): Promise<void> {
    if (run.end !== undefined) throw new TrainingError(`${run.id} has ended already`, 'RUN_NOT_FOUND')
    this.checkOrder(record, run)
    const followed = this.followed.get(this.key(record, run.id))
    return followed ? followed.stop() : this.release(record, run.id)
  }

  private async release(record: TrainingRecord, run: string, seconds?: number): Promise<void> {
    this.checkOrder(record, record.run(run))
    let proof
    try {
      proof = await stopOrder(this.infra, LAUNCHER, realpathSync.native(this.orderPath(record, run)), STOP_TIMEOUT_MS, this.settings.maxViewBytes)
    } catch (cause) {
      throw new TrainingError(`Eidolon Infra did not confirm the stop, so ${run} may still run. Check it with train_status.`, 'INFRA_FAILED', { cause })
    }
    await this.end(record, run, { status: 'stopped', ...proof, ...seconds === undefined ? {} : { seconds } })
  }

  /**
   * Read a finished run's self-test answers.
   * @param record - the record as it was read last.
   * @param run - the run.
   * @param options - workspace reads require bound local files with a byte limit.
   * @returns the judged self-test rows and the table they came from.
   * @throws {TrainingError} when the run gave no result or the table changed since.
   */
  selfTest(record: TrainingRecord, run: Run, options?: { readonly localOnly: true; readonly maxBytes: number }): { rows: Judged[]; table: Table; brief: Brief } {
    const brief = record.briefs.find(({ version }) => version === run.version)
    if (run.end?.result === undefined || brief === undefined) throw new TrainingError(`${run.id} has no results`, 'RUN_NOT_FOUND')
    const local = options?.localOnly ? validateLocalSelfTest(record, brief, run, this.orderPath(record, run.id), options.maxBytes) : undefined
    const { table, parts } = this.rows(record, brief, local?.table)
    const { dev } = this.outcome(record, run.id, local?.result) ?? {}
    const expected = new Set(parts.dev.map(({ id }) => id))
    if (dev === undefined || dev.length !== expected.size || !dev.every(({ id }) => expected.delete(id))) {
      throw new TrainingError(`${run.id} has no matching self-test results`, 'RECORD_DAMAGED')
    }
    return { rows: judge(parts.dev, dev, run.end.result.hand_over_below), table, brief }
  }

  private follow(record: TrainingRecord, run: string, command: 'start' | 'follow', follower: Follower, grant?: ComputeGrant): JobId {
    const key = this.key(record, run)
    return this.followed.start(this.jobs, {
      ...follower, key, kind: 'training', label: `${run} on Eidolon Infra`, stopped: `${run} was stopped`,
      initial: { stage: command === 'start' ? 'preparing' : 'checking' },
      watch: (handle, signal) => this.watch(record, run, command, handle, signal, grant),
      release: progress => this.release(record, run, progress.seconds),
      uncertain: () => ({ status: 'failed', detail: `Could not verify the outcome of ${run}. Reconcile it with train_status.` }),
    }).job
  }

  private async watch(record: TrainingRecord, run: string, command: 'start' | 'follow', handle: JobHandle, signal: AbortSignal, grant?: ComputeGrant): Promise<JobOutcome> {
    let finished = false
    let accepting = false
    let submitting = false
    let observed = -1
    let acknowledgement: Promise<boolean> | undefined
    const path = this.orderPath(record, run)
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
      if (stage === 'submitted' && !record.run(run).submitted) {
        const marker = path.replace(/\.json$/u, '.call')
        const call = existsSync(marker) ? readFileSync(marker, 'utf8').trim() : ''
        record.append({ kind: 'submitted', id: run, ...call ? { call } : {} })
        // The process callback cannot await storage. Keep the tracker responsible for completing the receipt.
        acknowledgement = record.commit().then(() => true, () => false)
      }
      if (stage === 'finished') finished = true
      const followed = this.followed.get(this.key(record, run))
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
    if (grant?.signal.aborted) {
      const detail = `${run} did not start because automatic compute authorization was revoked.`
      await this.end(record, run, { status: 'failed', error: detail })
      return { status: 'failed', detail }
    }
    try {
      this.checkOrder(record, record.run(run))
      if (command === 'start') record.checkDispatch()
      ended = await this.infra.python([LAUNCHER, command, path], { onLine, signal, ...grant && { loginKey: grant.loginKey } })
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
      const uncertain = submitting || record.run(run).submitted || hasSubmission(path)
      if (command === 'start' && !uncertain) {
        await this.end(record, run, { status: 'failed', error: `not started: ${why}` })
        return { status: 'failed', detail: `${run} did not start`, result: why }
      }
      return { status: 'failed', detail: `lost sight of ${run}, which may still run; check it with train_status`, result: why }
    }
    // Read again: another conversation may have written since.
    return this.settle(record.reopen(), run, accepting)
  }

  /** Check the supplied report from the original order folder without contacting the site. */
  verify(record: TrainingRecord, id: string) {
    const limit = this.settings.maxViewBytes
    if (!limit) throw new TrainingError('Set a local verification size limit.', 'BRIEF_NOT_READY')
    return verifyReport(record, record.run(id), this.orderPath(record, id), limit)
  }

  /**
   * @param record - target selected by the initiating Session.
   * @param id - local run to evaluate.
   * @param signal - cancellation during account lookup.
   * @returns a fresh scope and fixed evaluator request. Only the confirmation text may be displayed.
   */
  private async evaluation(record: TrainingRecord, id: string, signal: AbortSignal) {
    const { holdoutFile, maxViewBytes } = this.settings
    if (!holdoutFile || !maxViewBytes) {
      throw new TrainingError('No sealed set configured. The Host operator can configure holdoutFile outside the workspace or supply an independent report. Do not ask for the answers.', 'BRIEF_NOT_READY')
    }
    const run = record.run(id)
    const path = this.orderPath(record, id)
    const identity = await destination(this.infra, signal)
    const { rows, matched, orderDigest, fileDigest, matches } = evaluationScope(record, run, path, holdoutFile, maxViewBytes)
    if (!matches(identity)) throw new TrainingError('Reconnect to the original Infra destination for this student.', 'BRIEF_OUTDATED')
    const target = destinationLabel(identity)
    const text = {
      en: `Reload ${id} on Eidolon Infra (${target})? Send ${matched} acceptance inputs and ${rows} sealed inputs for inference on 1 GPU (up to ${run.minutes} min). A separate CPU scorer receives predictions, baseline and answers (up to 120 s). No training or publication.`,
      zh: `在 Eidolon Infra（${target}）重载并复测 ${id} 吗？用 1 张显卡复现 ${matched} 条验收结果、预测 ${rows} 条封存输入，最多 ${run.minutes} 分钟。仅独立 CPU 评分任务接收预测、对照和答案，最多 120 秒。不训练或发布。`,
    }
    const args = [EVALUATOR, path, PLUGIN, holdoutFile, orderDigest, fileDigest] as const
    const binding = JSON.stringify([record.sessionId, record.revision, args, identity])
    return { text, binding, args, path, orderDigest, identity }
  }

  /**
   * @param record - current training record.
   * @param id - run selected for evaluation.
   * @param exec - one DSH invocation.
   * @returns the confirmation text unless automatic compute covers this evaluation.
   */
  async forEvaluation(record: TrainingRecord, id: string, exec: ToolExecution) {
    const { text, binding, identity } = await this.evaluation(record, id, exec.signal)
    const grant = computeGrant(this.infra, identity)
    this.evaluations.bind(exec.token, { binding, grant })
    if (!grant) return text
  }

  /**
   * @param record - selected record, rechecked after approval.
   * @param id - run named by the confirmation.
   * @param exec - original DSH invocation.
   */
  async evaluate(record: TrainingRecord, id: string, exec: ToolExecution): Promise<void> {
    const { signal } = exec
    const card = this.evaluations.take(exec.token)
    const { binding, args, path, orderDigest, identity } = await this.evaluation(record, id, signal)
    if (card.binding !== binding) throw new TrainingError('The evaluation changed. Review the latest scope before proceeding.', 'BRIEF_OUTDATED')
    record.checkDispatch()
    const { grant } = card
    checkGrant(this.infra, identity, grant)
    const request = randomUUID()
    const onLine = () => {} // The Host reads only the bounded report after confirmed release.
    const result = await this.infra.python([...args, request], { signal, onLine, ...grant && { loginKey: grant.loginKey } }).catch(() => undefined)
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
  private async settle(record: TrainingRecord, run: string, accepting: boolean): Promise<JobOutcome> {
    let found: z.infer<typeof outcome>
    try { found = this.outcome(record, run) ?? {} } catch (error) {
      if (!(error instanceof TrainingError)) throw error
      await this.end(record, run, { status: 'failed', error: error.message })
      return { status: 'failed', detail: `${run} could not be judged`, result: error.message }
    }
    const { seconds } = found
    const proof = this.confirmedRelease(record, run, found.error === undefined)
    const time = seconds === undefined ? proof : { seconds, ...proof }
    const brief = record.briefs.find(({ version }) => version === record.run(run).version)
    if (found.error !== undefined || found.dev === undefined || found.test === undefined || brief === undefined) {
      let error = 'Acceptance failed. Check predict.py and its predictions on self-test inputs.'
      if (found.error === 'timeout') error = 'timeout'
      else if (!accepting && found.error !== 'acceptance') {
        error = [found.error ?? 'no result', found.detail ?? ''].filter(part => part !== '').join('\n')
      }
      await this.end(record, run, { status: 'failed', ...time, error })
      return { status: 'failed', detail: `${run} failed`, result: error }
    }
    let result: RunResult
    try {
      result = this.scoreRun(record, run, brief, found.dev, found.test)
      if (brief.draft.teacher?.artifact || brief.draft.method?.code === TEXT_ROUTE) {
        if (!found.weights) throw new TrainingError('Missing student weights digest.', 'RECORD_DAMAGED')
        result.model.verification = { weights: found.weights, predictions: predictionDigest(found.test) }
      }
    } catch (error) {
      if (!(error instanceof TrainingError)) throw error
      await this.end(record, run, { status: 'failed', ...time, error: `trained, but not judged: ${error.message}` })
      return { status: 'failed', detail: `${run} could not be judged`, result: error.message }
    }
    await this.end(record, run, { status: 'done', ...time, result, ...found.curve && { curve: found.curve } })
    return { status: 'completed', detail: `${run} finished`, result: JSON.stringify({ run, version: brief.version, ...time, ...result }) }
  }

  private scoreRun(record: TrainingRecord, run: string, brief: Brief, dev: readonly Prediction[], test: readonly Prediction[]): RunResult {
    const { table, parts } = this.rows(record, brief)
    const { standard } = brief.draft
    const below = handOverBelow(standard, parts.dev, dev)
    const baseline = runBaseline(record, brief, run)
    const uses = record.runs.filter(other => other.end?.status === 'done'
      && record.briefs.some(({ version, facts }) => version === other.version && facts.digests.test === brief.facts.digests.test)).length
    const reserved = judge(parts.test, test, below)
    const names = brief.draft.method?.params.label_names
    const mapping = typeof names === 'string' && brief.draft.method?.code === TEXT_ROUTE
      ? z.record(z.string(), z.string()).parse(JSON.parse(names)) : undefined
    const byClass = brief.draft.method?.code === TEXT_ROUTE ? Object.keys(brief.facts.classes ?? {}).map(label => ({
      label, name: mapping?.[label] ?? label, actual: reserved.filter(row => row.answer === label).length,
      missed: reserved.filter(row => row.answer === label && row.output !== label).length,
      extra: reserved.filter(row => row.answer !== label && row.output === label).length,
    })) : undefined
    return {
      acceptance: report(standard, reserved), ...byClass && { byClass },
      self_test: report(standard, judge(parts.dev, dev, below)),
      ...baseline === undefined ? {} : { baseline_on_acceptance: report(standard, judge(parts.test, answerWith(baseline, table, parts.test, brief.draft.data.answer), undefined)) },
      acceptance_use: uses + 1,
      ...below === undefined ? {} : { hand_over_below: below },
      model: { volume: volumeName(record), path: `${run}/model` },
    }
  }

  private rows(record: TrainingRecord, brief: Brief, bytes?: Buffer): { table: Table; parts: Parts } {
    const path = resolve(record.folder, brief.draft.data.file)
    const table = bytes === undefined ? readTable(path) : parseTable(path, bytes)
    return { table, parts: verifiedParts(table, brief, record).parts }
  }

  /** What the launcher wrote when the run ended; undefined before that. */
  private outcome(record: TrainingRecord, run: string, contents?: string): z.infer<typeof outcome> | undefined {
    const path = this.orderPath(record, run).replace(/\.json$/u, '.result.json')
    if (contents === undefined && !existsSync(path)) return undefined
    const parsed = outcome.safeParse(parseJson(contents ?? readFileSync(path, 'utf8')))
    if (!parsed.success) throw new TrainingError(`${run} has an unreadable result`, 'RECORD_DAMAGED', { cause: parsed.error })
    return parsed.data
  }

  /** Record how a run ended, once. */
  private async end(record: TrainingRecord, id: string, how: Omit<NonNullable<Run['end']>, 'kind' | 'at' | 'id'>): Promise<void> {
    const now = record.reopen()
    if (now.run(id).end !== undefined) return
    now.append({ kind: 'end', id, ...how })
    await now.commit()
  }

  private key(record: TrainingRecord, run: string): string { return `${record.id}/${run}` }

  private orderPath(record: TrainingRecord, run: string): string { return join(this.settings.home, record.id, `${run}.json`) }
}

/**
 * Name a path the way a brief keeps it.
 * @param folder - the working directory.
 * @param path - absolute or relative to the folder.
 * @returns relative to the folder when it is inside, otherwise absolute.
 */
export function briefPath(folder: string, path: string): string {
  const inside = relative(folder, resolve(folder, path))
  return inside.startsWith('..') || isAbsolute(inside) ? resolve(folder, path) : inside
}

const volumeName = (record: TrainingRecord): string => `eidolon-train-${record.id}`
const nextRun = (record: TrainingRecord): string => `run-${String(record.runs.length + 1)}`

function parseJson(line: string): unknown {
  try { return JSON.parse(line) } catch (_plainText) { return undefined }
}
