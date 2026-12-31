/** Approval, dispatch and recovery of single-item CPU reports via the connected Infra launcher and DSH Jobs. */

import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { JobHandle, JobId, JobOutcome, JobRegistry } from '@deepseek-ai/dsh-jobs'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { manifest, matchesOutputs } from './experiment.ts'
import { approvalQuote, confirmationCard } from './approval.ts'
import { TrainingError } from './error.ts'
import { checkGrant, computeGrant, destination, destinationLabel, type ComputeGrant, type ComputeInfra, type Identity } from './identity.ts'
import { planView, readyItem, reportScores, type ReportOutcome, type ReportStart, type WorkItem, type WorkVersion } from './plan.ts'
import { TrainingRecord, readLocalBytes, readLocalFile } from './record.ts'
import { confirmedRelease, hasSubmission, stopOrder } from './release.ts'
import { verifyReportRows } from './report-rows.ts'
import { Approvals, authorize, ManagedJobs } from './execution.ts'
import type { Follower, RunSettings } from './runs.ts'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap { report: 'report' }
}

const SCRIPTS = fileURLToPath(new URL('../../train/', import.meta.url))
const LAUNCHER = join(SCRIPTS, 'launch.py')
const stages = ['checking', 'preparing', 'submitting', 'submitted', 'queued', 'cleaning', 'executing', 'saving', 'releasing', 'reloading', 'finished']
const hash = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')
const result = z.object({
  run: z.string(), local: z.string(), error: z.string().optional(),
  seconds: z.number().nonnegative().optional(), report: reportScores.optional(), experiment: manifest.optional(),
})
const progress = z.object({ stage: z.string() })

interface Settings extends Pick<RunSettings, 'home' | 'cpuCores' | 'cpuMemoryMiB' | 'gpuCores' | 'gpuMemoryMiB' | 'holdoutFile'> {
  readonly maxExperimentGpus: number
  readonly reportSeconds: number
  readonly maxReportBytes: number
  readonly maxViewBytes: number
}
function parse(text: string): unknown {
  try { return JSON.parse(text) } catch (_notJson) { return undefined }
}

function stale(): never {
  throw new TrainingError('The report no longer matches the approval. Review the plan and request a new card.', 'BRIEF_OUTDATED')
}

function mismatch(): never {
  throw new TrainingError('The report order or receipt does not match this record and version. Check the original workspace.', 'RECORD_DAMAGED')
}

function binding(record: TrainingRecord, item: WorkItem, run: string, digests: readonly string[], implementation: string): string {
  return hash(JSON.stringify([record.sessionId, item, run, digests, implementation]))
}

function sourceFiles(record: TrainingRecord, item: WorkItem, settings: Settings) {
  let remaining = settings.maxReportBytes
  return item.files.map((file, index) => {
    const path = resolve(record.folder, file)
    const type = extname(path).toLowerCase()
    const table = ['.csv', '.tsv', '.json', '.jsonl'].includes(type)
    if ((!item.experiment && !table) || !path.startsWith(record.folder + sep) || path === settings.holdoutFile
        || path.startsWith(resolve(settings.home) + sep)) {
      throw new TrainingError('Choose permitted workspace files outside private training storage. Reports need CSV, TSV, JSON or JSONL.', 'DATA_UNREADABLE')
    }
    let bytes: Buffer
    try { bytes = readLocalBytes(path, remaining) } catch (cause) {
      throw new TrainingError(`Check file ${String(index + 1)}. Reports need local, unlinked files within maxReportBytes.`, 'DATA_UNREADABLE', { cause })
    }
    const fileName = item.experiment ? file : `file-${String(index + 1)}${type}`
    remaining -= bytes.length
    return { file: fileName, digest: hash(bytes), bytes, table }
  })
}

function blockedInput({ block, failure }: NonNullable<ReturnType<typeof verifyReportRows>>, stage: 'request' | 'dispatch'): never {
  const effect = stage === 'request' ? 'No approval was requested.' : 'No job was submitted.'
  const reason = block.reason === 'reserved'
    ? 'This file contains protected training data or reserved evaluation rows. Use independent inputs and save a new version.'
    : 'Cannot verify reserved rows. Restore the original local training table and request a fresh check.'
  throw new TrainingError(`${effect} Check files[${block.fileIndex}]. ${reason}`, 'DATA_UNREADABLE', failure)
}

function prepare(record: TrainingRecord, item: WorkItem, settings: Settings, account: Identity, run: string, retryOf?: string) {
  const spec = item.experiment
  if (spec && (spec.seconds > settings.reportSeconds || spec.gpus > settings.maxExperimentGpus)) {
    throw new TrainingError(`Request at most ${settings.reportSeconds} seconds and ${settings.maxExperimentGpus} GPUs for this workspace.`, 'BRIEF_INVALID')
  }
  const inputs = sourceFiles(record, item, settings)
  const digests = inputs.map(file => file.digest)
  let implementation: string
  try {
    const scripts = ['identity.py', 'job.py', 'launch.py', spec ? 'experiment.py' : 'report.py']
    implementation = hash(scripts.map(file => hash(readFileSync(join(SCRIPTS, file)))).join(''))
  } catch (cause) {
    throw new TrainingError('The report launcher is incomplete. Check the installed plugin.', 'INFRA_FAILED', { cause })
  }
  const local = binding(record, item, run, digests, implementation)
  const { input, answer, current } = item
  const gpus = spec?.gpus ?? 0
  const seconds = spec?.seconds ?? settings.reportSeconds
  const cpu = gpus ? settings.gpuCores * gpus : settings.cpuCores
  const memory = gpus ? settings.gpuMemoryMiB * gpus : settings.cpuMemoryMiB
  if (retryOf) {
    const prior = record.work.latest.get(item.id)?.start
    if (prior?.run !== retryOf || prior.implementation !== implementation || prior.cpu !== cpu || prior.memory !== memory
      || prior.authorization.site !== account.site || prior.authorization.workspace !== account.workspace
      || prior.digests.some((digest, index) => digest !== digests[index])) stale()
  }
  const blocked = verifyReportRows(record, item, inputs, settings)
  if (blocked) return { blocked, digests }
  const files = inputs.map(({ file, digest, bytes }) => ({ file, digest, content: bytes.toString('base64') }))
  const order = JSON.stringify({
    kind: spec ? 'experiment' : 'report', app: `eidolon-${run}`, run, local, implementation, identity: account, volume: record.reportVolume,
    seconds, cpu, memory, python: '3.13', gpus, files,
    ...spec ? { spec, controlCpu: settings.cpuCores, controlMemory: settings.cpuMemoryMiB, outputLimit: settings.maxReportBytes, receiptLimit: settings.maxViewBytes, retryOf } : { input, answer, current },
  })
  if (Buffer.byteLength(order) > settings.maxReportBytes * 2 + settings.maxViewBytes) {
    throw new TrainingError('The order exceeds the recovery size limit. Reduce files or options.', 'BRIEF_INVALID')
  }
  const submission: Omit<ReportStart, 'authorization'> = {
    kind: 'report', id: item.id, version: item.version, run, local, implementation, orderHash: hash(order), digests, seconds, cpu, memory, ...retryOf && { retryOf },
  }
  return { submission, order, digests }
}

/** Bind a report to its original record, DSH approval and site. A read never starts a call. */
export class Reports {
  private readonly cards = new Approvals<{ run: string; revision: number; orderHash: string; grant: ComputeGrant | undefined; retryOf?: string }>()
  private readonly active = new ManagedJobs<string>()

  /**
   * @param infra - the plugin's connected CLI.
   * @param jobs - owns the background task and its cancellation.
   * @param settings - Host limits, compute and private order directory.
   */
  constructor(
    private readonly infra: ComputeInfra,
    private readonly jobs: Pick<JobRegistry, 'start'>,
    private readonly settings: Settings,
  ) {}

  /**
   * @param record - authorized local history.
   * @returns aggregate reports without source files or private order details.
   */
  summary(record: TrainingRecord) {
    return planView(record.work, record.sessionId, record.reportVolume, this.active)
  }

  /**
   * @param signal - cancellation of the current DSH tool execution.
   * @returns the authenticated destination, used only by the card and private launcher.
   */
  async destination(signal: AbortSignal): Promise<Identity> {
    return destination(this.infra, signal)
  }

  /**
   * @param record - the directory and plan for the requested item.
   * @param item - a selected remote report version.
   * @param exec - one DSH approval and its cancellation signal.
   * @param retryOf - preceding released attempt, only for an explicit retry.
   * @returns the confirmation card, or undefined for an automatically authorized operation.
   * @throws {TrainingError} before binding a card for protected inputs. Only the check is persisted.
   */
  async forApproval(record: TrainingRecord, item: WorkItem, exec: ToolExecution, retryOf?: string) {
    const account = await this.destination(exec.signal)
    const run = `report-${randomUUID()}`
    const { blocked, digests, submission } = prepare(record, item, this.settings, account, run, retryOf)
    const previous = record.work.latest.get(item.id)?.blockedCheck
    const check = blocked && { digests, block: blocked.block }
    if (!isDeepStrictEqual(previous, check)) {
      record.append({ kind: 'report-check', id: item.id, version: item.version, digests, block: check?.block ?? null, ...retryOf && { retryOf } })
      await record.commit()
    }
    if (blocked) blockedInput(blocked, 'request')
    const { cpu, memory, seconds, orderHash } = submission
    const grant = computeGrant(this.infra, account)
    this.cards.bind(exec.token, { run, revision: record.revision, orderHash, grant, ...retryOf && { retryOf } })
    if (grant) return
    const destination = destinationLabel(account)
    const details = `${item.title} (${item.id}) · ${String(cpu)} CPU · ${String(memory)} MiB`
    const files = item.files.map(file => JSON.stringify(file)).join(', ')
    if (item.experiment) {
      const { entry, outputs, packages = [], gpus } = item.experiment
      const describe = (values: string[]) => values.map(approvalQuote).join(', ') || '—'
      const resources = `${cpu} CPU · ${memory} MiB · ${gpus} GPU · ${seconds} s`
      const scope = `${approvalQuote(item.title)} · ${item.id} · ${hash(JSON.stringify([item, submission.digests])).slice(0, 12)}`
      const limits = `${this.settings.cpuCores} CPU · ${this.settings.cpuMemoryMiB} MiB`
      return confirmationCard(record, {
        en: `${retryOf ? 'Retry ' + retryOf : 'Run custom code'} · ${scope}\nSend only ${describe(item.files)} to ${destination}. Run ${approvalQuote(entry)} offline on Infra. Packages: ${describe(packages)}. Worker: ${resources}. Controller: ${limits}. Cost unknown. Save ${describe(outputs)}. No deployment.`,
        zh: `${retryOf ? '重试 ' + retryOf : '运行自定义程序'} · ${scope}\n只向 ${destination} 发送 ${describe(item.files)}。在 Infra 上运行 ${approvalQuote(entry)}，程序运行时禁用网络。依赖 ${describe(packages)}。计算上限 ${resources}。协调容器 ${limits}。费用未知。保存 ${describe(outputs)}。不发布服务。`,
      })
    }
    const compare = item.current ? ` · ${item.current} = ${item.answer}` : ''
    const keys = item.input.join(', ')
    return confirmationCard(record, {
      en: `${details} per container, up to two containers. Send all columns of ${files} to ${destination}. Group by ${keys || 'all columns except reference and prediction'}${compare}. Clean, save and reload on Infra. Up to ${String(seconds)} s per function. Cost unknown. No training.`,
      zh: `${details}，按每个容器计，最多两个容器。将 ${files} 的全部列发送到 ${destination}。按${keys || '除答案和预测外的全部列'}分组${compare}，在站点清洗、保存并重载。每个函数最多 ${String(seconds)} 秒，费用未知。不训练。`,
    })
  }

  /**
   * @param record - record re-read after resolving the current destination.
   * @param item - selected version at dispatch.
   * @param account - current authenticated site and workspace.
   * @param exec - the original execution, which consumes the confirmation once.
   * @param follower - owner of the job.
   * @param retryOf - the same preceding attempt named in the approval.
   * @returns one job id. Only this path can submit a report.
   */
  async start(record: TrainingRecord, item: WorkItem, account: Identity, exec: ToolExecution, follower: Follower, retryOf?: string): Promise<JobId> {
    const approved = this.cards.take(exec.token)
    if (approved.revision !== record.revision || approved.retryOf !== retryOf) stale()
    readyItem(record.work, item.id, item.version, retryOf)
    const prepared = prepare(record, item, this.settings, account, approved.run, retryOf)
    if (prepared.blocked) blockedInput(prepared.blocked, 'dispatch')
    const { order, submission } = prepared
    if (approved.orderHash !== submission.orderHash) stale()
    checkGrant(this.infra, account, approved.grant)
    const authorization = authorize(record, exec, account, order)
    const started = this.track(record, { ...submission, authorization }, follower, order, approved.grant)
    await started.published
    return started.job
  }

  private recordOrder(record: TrainingRecord, submission: ReportStart, order: string): void {
    try {
      const folder = join(this.settings.home, record.id)
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      const path = this.path(record, submission)
      writeFileSync(path, order, { flag: 'wx', mode: 0o600, flush: true })
      record.append(submission)
    } catch (cause) {
      throw new TrainingError('Could not save the private report order. No call was submitted. Check the record and plugin folders.', 'RECORD_DAMAGED', { cause })
    }
  }

  /**
   * @param record - local record with an open report.
   * @param value - matching historical item.
   * @param follower - owner to notify when its report ends.
   * @returns the job id, or undefined when this Host is already following the call.
   */
  resume(record: TrainingRecord, value: WorkVersion, follower: Follower): JobId | undefined {
    const submission = this.openOrder(record, value)
    if (!this.active.has(submission.run)) return this.track(record, submission, follower).job
  }

  /**
   * @param record - local record containing the report.
   * @param value - exact version to cancel.
   * @returns after the launcher confirms release. Unconfirmed calls stay open.
   */
  async stop(record: TrainingRecord, value: WorkVersion): Promise<void> {
    const submission = this.openOrder(record, value)
    const tracker = this.active.get(submission.run)
    return tracker ? tracker.stop() : this.release(record, submission)
  }

  private path(record: TrainingRecord, submission: ReportStart): string {
    const folder = join(realpathSync.native(this.settings.home), record.id)
    if (realpathSync.native(folder) !== folder) mismatch()
    return join(folder, `${submission.run}.json`)
  }

  private openOrder(record: TrainingRecord, value: WorkVersion): ReportStart {
    const { start, item, outcome } = value
    if (!start || outcome) throw new TrainingError('This item has no open report to follow or stop.', 'RUN_NOT_FOUND')
    if (start.authorization.sessionId !== record.sessionId) {
      throw new TrainingError('Follow or stop this report in the initiating Session.', 'BRIEF_OUTDATED')
    }
    if (!this.infra.available()) throw new TrainingError('Reconnect to the original Eidolon Infra site to check this call.', 'INFRA_FAILED')
    try {
      const bytes = readLocalBytes(this.path(record, start), this.settings.maxReportBytes * 2 + this.settings.maxViewBytes)
      const order = z.object({ run: z.string(), local: z.string() }).parse(parse(bytes.toString('utf8')))
      if (hash(bytes) !== start.orderHash || order.run !== start.run || order.local !== start.local
        || order.local !== binding(record, item, start.run, start.digests, start.implementation)) mismatch()
    } catch (cause) {
      throw new TrainingError('Cannot verify the original order. Use the same working directory and Host.', 'RECORD_DAMAGED', { cause })
    }
    return start
  }

  private track(record: TrainingRecord, submission: ReportStart, follower: Follower, order?: string, grant?: ComputeGrant) {
    const { run, id, version } = submission
    const command = order === undefined ? 'follow' : 'start'
    return this.active.start(this.jobs, {
      ...follower, key: run, kind: 'report', label: `${id} v${String(version)} on Eidolon Infra`,
      stopped: `${run} was stopped`,
      initial: command === 'start' ? 'preparing' : 'checking',
      ...order !== undefined && { publish: () => {
        this.recordOrder(record, submission, order)
        return record.commit().then(() => record.checkDispatch())
      } },
      watch: (handle, signal) => this.watch(record, submission, command, handle, signal, grant),
      release: () => this.release(record, submission),
      uncertain: () => pending(submission),
    })
  }

  private async watch(record: TrainingRecord, submission: ReportStart, command: 'start' | 'follow', handle: JobHandle, signal: AbortSignal, grant?: ComputeGrant): Promise<JobOutcome> {
    const { run, id, version, local } = submission
    let observed = -1
    let finished = false
    let submitted = false
    try {
      if (signal.aborted) return pending(submission)
      if (grant?.signal.aborted) {
        await this.end(record, submission, { status: 'failed' })
        return { status: 'failed', detail: `${run} did not start because automatic compute authorization was revoked.` }
      }
      const versioned = record.work.versions.find(entry => entry.start?.run === run)
      if (!versioned) mismatch()
      this.openOrder(record, versioned)
      const path = this.path(record, submission)
      const { exitCode } = await this.infra.python([LAUNCHER, command, path], {
        signal, ...grant && { loginKey: grant.loginKey },
        onLine: line => {
          const stage = progress.safeParse(parse(line)).data?.stage
          if (!stage) return
          const index = stages.indexOf(stage)
          if (stage !== 'unreachable' && (index === -1 || index < observed)) return
          if (index >= 0) observed = index
          const tracker = this.active.get(run)
          if (tracker) tracker.progress = stage
          if (stage === 'submitting' || stage === 'submitted') submitted = true
          if (stage === 'finished') finished = true
          handle.updateProgress(stage)
        },
      })
      if (signal.aborted) return { status: 'killed', detail: `Tracking stopped. Check ${run} before continuing.` }
      if (!finished || exitCode !== 0) {
        if (command === 'follow' || submitted || hasSubmission(path)) return pending(submission)
      } else {
        const data = readLocalFile(path.replace(/\.json$/u, '.result.json'), this.settings.maxViewBytes)
        const receipt = result.safeParse(parse(data)).data
        if (!receipt || receipt.run !== run || receipt.local !== local
          || [receipt.error, receipt.report, receipt.experiment].filter(field => field !== undefined).length !== 1) return pending(submission)
        const { report, seconds, error } = receipt
        const item = record.work.versions.find(entry => entry.start?.run === run)?.item
        if (item?.experiment && error === undefined) {
          const data = receipt.experiment
          if (!data || report || seconds === undefined || !matchesOutputs(item.experiment, data)
            || data.files.reduce((sum, file) => sum + file.bytes, 0) > this.settings.maxReportBytes) return pending(submission)
          const { releaseDigest: proof } = confirmedRelease(path, this.settings.maxViewBytes, true)
          const complete = !data.missing.length
          await this.end(record, submission, { status: complete ? 'done' : 'failed', experiment: data, seconds }, proof)
          return {
            status: complete ? 'completed' : 'failed', detail: complete ? `${id} completed` : `${id} missing outputs`,
            result: JSON.stringify({ id, version, run, seconds, files: data.files, metrics: data.metrics, missing: data.missing }),
          }
        }
        if (error === undefined && report && seconds !== undefined && item && !item.experiment && (item.deliverable === 'baseline') === (report.compared !== undefined)) {
          const { releaseDigest: proof } = confirmedRelease(path, this.settings.maxViewBytes, true)
          await this.end(record, submission, { status: 'done', scores: report, seconds }, proof)
          return { status: 'completed', detail: `${id} v${String(version)} finished`, result: JSON.stringify({ id, version, run, report, seconds }) }
        }
      }
      const { releaseDigest: proof } = confirmedRelease(path, this.settings.maxViewBytes, submitted)
      await this.end(record, submission, { status: 'failed' }, proof)
      return { status: 'failed', detail: `${id} v${String(version)} failed. Check the site and approved inputs before revising the plan.` }
    } catch (_failure) {
      // The launcher may already have submitted the call. Its stderr can contain private data.
      return pending(submission)
    }
  }

  private async release(record: TrainingRecord, submission: ReportStart): Promise<void> {
    try {
      const value = record.work.versions.find(entry => entry.start?.run === submission.run)
      if (!value) mismatch()
      this.openOrder(record, value)
      const { releaseDigest } = await stopOrder(this.infra, LAUNCHER, this.path(record, submission),
        this.settings.reportSeconds * 1000, this.settings.maxViewBytes)
      await this.end(record, submission, { status: 'stopped' }, releaseDigest)
    } catch (cause) {
      throw new TrainingError('Stop not confirmed. Follow the original report before retrying.', 'INFRA_FAILED', { cause })
    }
  }

  private async end(record: TrainingRecord, submission: ReportStart, outcome: ReportOutcome, proof?: string): Promise<void> {
    const current = record.reopen()
    if (!current || current.sessionId !== record.sessionId) mismatch()
    const { run, id, version } = submission
    const item = current.work.versions.find(entry => entry.start?.run === run)
    if (!item || item.start?.local !== submission.local || item.item.id !== id || item.item.version !== version
      || binding(current, item.item, run, item.start.digests, item.start.implementation) !== submission.local) mismatch()
    if (item.outcome) {
      if (item.outcome.status !== outcome.status) mismatch()
      return
    }
    current.append({ kind: 'report-end', run, id, version, outcome, ...current.sessionId && proof ? { releaseDigest: proof } : {} })
    await current.commit()
  }
}

function pending({ id, version }: ReportStart): JobOutcome {
  return { status: 'failed', detail: `${id} v${String(version)} is unconfirmed. Use train_report follow to check the original call. Do not resubmit.` }
}
