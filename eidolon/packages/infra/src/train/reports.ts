/** Approval, dispatch and recovery of single-item CPU reports via the connected Infra launcher and DSH Jobs. */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { JobHandle, JobId, JobOutcome, JobRegistry } from '@deepseek-ai/dsh-jobs'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { EidolonInfra } from '../service.ts'
import { projectCard } from './approval.ts'
import { TrainingError } from './error.ts'
import { destination, destinationLabel, type Identity } from './identity.ts'
import { planView, readyItem, reportScores, type ReportOutcome, type ReportStart, type WorkItem, type WorkVersion } from './plan.ts'
import { Project, readLocalBytes, readLocalFile } from './record.ts'
import { releaseDigest } from './release.ts'
import { verifyReportRows } from './report-rows.ts'
import { isTrackerTeardown, type Follower, type RunSettings } from './runs.ts'
import { parseTable, type Table } from './table.ts'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap { report: 'report' }
}

const SCRIPTS = fileURLToPath(new URL('../../train/', import.meta.url))
const LAUNCHER = join(SCRIPTS, 'launch.py')
const stages = new Set(['preparing', 'submitting', 'submitted', 'queued', 'checking', 'cleaning', 'saving', 'reloading', 'unreachable', 'finished'])
const hash = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')
const result = z.object({
  run: z.string(), local: z.string(), error: z.string().optional(),
  seconds: z.number().nonnegative().optional(), report: reportScores.optional(),
})
const progress = z.object({ stage: z.string() })

interface Settings extends Pick<RunSettings, 'home' | 'cpuCores' | 'cpuMemoryMiB'> {
  readonly reportSeconds: number
  readonly maxReportBytes: number
  readonly maxViewBytes: number
}
interface Tracker {
  readonly controller: AbortController
  readonly worker: Promise<JobOutcome>
  stopping?: Promise<void>
}

function parse(text: string): unknown {
  try { return JSON.parse(text) } catch (_notJson) { return undefined }
}

function stale(): never {
  throw new TrainingError('The report no longer matches the approval. Review the plan and request a new card.', 'BRIEF_OUTDATED')
}

function mismatch(): never {
  throw new TrainingError('The report order or receipt does not match this project and version. Check the original workspace.', 'RECORD_DAMAGED')
}

function binding(project: Project, item: WorkItem, run: string, digests: readonly string[], implementation: string): string {
  return hash(JSON.stringify([project.viewId, item, run, digests, implementation]))
}

function sourceFiles(project: Project, item: WorkItem, settings: Settings) {
  let remaining = settings.maxReportBytes
  const held = new Set(project.briefs.map(brief => brief.facts.file))
  const reports: Table[] = []
  const files = item.files.map((file, index) => {
    const path = resolve(project.folder, file)
    const type = extname(path).toLowerCase()
    if (!['.csv', '.tsv', '.json', '.jsonl'].includes(type) || !path.startsWith(project.folder + sep)
        || path.startsWith(resolve(settings.home) + sep)) {
      throw new TrainingError('Choose project CSV, TSV, JSON or JSONL files outside the private training folder.', 'DATA_UNREADABLE')
    }
    let bytes: Buffer
    try { bytes = readLocalBytes(path, remaining) } catch (cause) {
      throw new TrainingError(`Check file ${String(index + 1)}. Reports need local, unlinked files within maxReportBytes.`, 'DATA_UNREADABLE', { cause })
    }
    const fileName = `file-${String(index + 1)}${type}`
    const digest = hash(bytes)
    if (held.has(digest)) throw new TrainingError('This table includes reserved evaluation rows. Supply independent report files.', 'DATA_UNREADABLE')
    if (held.size) reports.push(parseTable(fileName, bytes))
    remaining -= bytes.length
    return { file: fileName, digest, content: bytes.toString('base64') }
  })
  if (reports.length) verifyReportRows(project, item, reports, settings)
  return files
}

function prepare(project: Project, item: WorkItem, settings: Settings, account: Identity, run: string) {
  const files = sourceFiles(project, item, settings)
  const digests = files.map(file => file.digest)
  let implementation: string
  try {
    implementation = hash(['identity.py', 'job.py', 'launch.py', 'report.py'].map(file => hash(readFileSync(join(SCRIPTS, file)))).join(''))
  } catch (cause) {
    throw new TrainingError('The report launcher is incomplete. Check the installed plugin.', 'INFRA_FAILED', { cause })
  }
  const local = binding(project, item, run, digests, implementation)
  const { input, answer, current } = item
  const { reportSeconds: seconds, cpuCores: cpu, cpuMemoryMiB: memory } = settings
  const order = JSON.stringify({
    kind: 'report', app: `eidolon-${run}`, run, local, implementation, identity: account, volume: project.reportVolume,
    seconds, cpu, memory, python: '3.13', gpus: 0, files, input, answer, current,
  })
  const submission: ReportStart = {
    kind: 'report', id: item.id, version: item.version, run, local, implementation, orderHash: hash(order), digests, seconds, cpu, memory,
  }
  return { submission, order }
}

/** Bind a report to its original project, DSH approval and site. A read never starts a call. */
export class Reports {
  private readonly cards = new WeakMap<ToolExecution['token'], { run: string; revision: number; orderHash: string }>()
  private readonly active = new Map<string, Tracker>()

  /**
   * @param infra - the plugin's connected CLI.
   * @param jobs - owns the background task and its cancellation.
   * @param settings - Host limits, compute and private order directory.
   */
  constructor(
    private readonly infra: Pick<EidolonInfra, 'available' | 'python'>,
    private readonly jobs: Pick<JobRegistry, 'start'>,
    private readonly settings: Settings,
  ) {}

  /**
   * @param project - authorized local history.
   * @returns aggregate reports without source files or private order details.
   */
  summary(project: Project) {
    return planView(project.work, project.viewId, project.reportVolume, this.active)
  }

  /**
   * @param folder - the Session's local project folder.
   * @returns a bounded, unlinked project record if present.
   */
  read(folder: string): Project | undefined {
    try {
      return Project.read(folder, { localOnly: true, maxViewBytes: this.settings.maxViewBytes })
    } catch (cause) {
      throw new TrainingError('Cannot safely open the local project record. Check the folder, history and maxViewBytes.', 'RECORD_DAMAGED', { cause })
    }
  }

  /**
   * @param signal - cancellation of the current DSH tool execution.
   * @returns the authenticated destination, used only by the card and private launcher.
   */
  async destination(signal: AbortSignal): Promise<Identity> {
    return destination(this.infra, signal)
  }

  /**
   * @param project - the directory and plan for the requested item.
   * @param item - a selected remote report version.
   * @param exec - one DSH approval and its cancellation signal.
   * @returns a bilingual description of every file sent and the allowed operation.
   */
  async forApproval(project: Project, item: WorkItem, exec: ToolExecution) {
    const account = await this.destination(exec.signal)
    const run = `report-${randomUUID()}`
    const { submission } = prepare(project, item, this.settings, account, run)
    const { cpu, memory, seconds, orderHash } = submission
    this.cards.set(exec.token, { run, revision: project.work.revision, orderHash })
    const destination = destinationLabel(account)
    const details = `${item.title} (${item.id} v${String(item.version)}) · ${String(cpu)} CPU · ${String(memory)} MiB`
    const files = item.files.map(file => JSON.stringify(file)).join(', ')
    const compare = item.current ? ` · ${item.current} = ${item.answer}` : ''
    const keys = item.input.join(', ')
    return projectCard(project, {
      en: `${details} per container, up to two containers. Send all columns of ${files} to ${destination}. Group by ${keys || 'all columns except reference and prediction'}${compare}. Clean, save and reload on Infra. Up to ${String(seconds)} s per function. No training.`,
      zh: `${details}，按每个容器计，最多两个容器。将 ${files} 的全部列发送到 ${destination}。按${keys || '除答案和预测外的全部列'}分组${compare}，在站点清洗、保存并重载。每个函数最多 ${String(seconds)} 秒，不训练。`,
    })
  }

  /**
   * @param project - project re-read after resolving the current destination.
   * @param item - selected version at dispatch.
   * @param account - current authenticated site and workspace.
   * @param exec - the original execution, which consumes the confirmation once.
   * @param follower - owner of the job.
   * @returns one job id. Only this path can submit a report.
   */
  async start(project: Project, item: WorkItem, account: Identity, exec: ToolExecution, follower: Follower): Promise<JobId> {
    const approved = this.cards.get(exec.token)
    this.cards.delete(exec.token)
    if (!approved || approved.revision !== project.work.revision) stale()
    readyItem(project.work, item.id, item.version)
    const { order, submission } = prepare(project, item, this.settings, account, approved.run)
    if (approved.orderHash !== submission.orderHash) stale()
    exec.signal.throwIfAborted()
    if (project.sessionId) {
      submission.authorization = {
        sessionId: project.sessionId, callId: exec.callId, site: account.site, workspace: account.workspace,
        scopeDigest: submission.orderHash,
      }
    }
    const started = this.track(project, submission, follower, order)
    await started.published
    return started.job
  }

  private recordOrder(project: Project, submission: ReportStart, order: string): void {
    try {
      const folder = join(this.settings.home, project.id)
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      const path = this.path(project, submission)
      writeFileSync(path, order, { flag: 'wx', mode: 0o600 })
      project.append(submission)
    } catch (cause) {
      throw new TrainingError('Could not save the private report order. No call was submitted. Check the project and plugin folders.', 'RECORD_DAMAGED', { cause })
    }
  }

  /**
   * @param project - local project with an open report.
   * @param value - matching historical item.
   * @param follower - owner to notify when its report ends.
   * @returns the job id, or undefined when this Host is already following the call.
   */
  resume(project: Project, value: WorkVersion, follower: Follower): JobId | undefined {
    const submission = this.openOrder(project, value)
    if (!this.active.has(submission.run)) return this.track(project, submission, follower).job
  }

  /**
   * @param project - local project containing the report.
   * @param value - exact version to cancel.
   * @returns after the launcher confirms release. Unconfirmed calls stay open.
   */
  async stop(project: Project, value: WorkVersion): Promise<void> {
    const submission = this.openOrder(project, value)
    const tracker = this.active.get(submission.run)
    if (!tracker) return this.release(project, submission)
    tracker.controller.abort()
    tracker.stopping ??= tracker.worker.then(() => this.release(project, submission))
    return tracker.stopping
  }

  private path(project: Project, submission: ReportStart): string {
    const folder = join(realpathSync.native(this.settings.home), project.id)
    if (realpathSync.native(folder) !== folder) mismatch()
    return join(folder, `${submission.run}.json`)
  }

  private openOrder(project: Project, value: WorkVersion): ReportStart {
    const { start, item, outcome } = value
    if (!start || outcome) throw new TrainingError('This item has no open report to follow or stop.', 'RUN_NOT_FOUND')
    if (project.sessionId && start.authorization?.sessionId !== project.sessionId) {
      throw new TrainingError('Follow or stop this report in the initiating Session.', 'BRIEF_OUTDATED')
    }
    if (!this.infra.available()) throw new TrainingError('Reconnect to the original Eidolon Infra site to check this call.', 'INFRA_FAILED')
    try {
      const bytes = readLocalBytes(this.path(project, start), this.settings.maxReportBytes * 2 + this.settings.maxViewBytes)
      const order = z.object({ run: z.string(), local: z.string() }).parse(parse(bytes.toString('utf8')))
      if (hash(bytes) !== start.orderHash || order.run !== start.run || order.local !== start.local
        || order.local !== binding(project, item, start.run, start.digests, start.implementation)) mismatch()
    } catch (cause) {
      throw new TrainingError('Cannot verify the original order. Use the same project folder and Host.', 'RECORD_DAMAGED', { cause })
    }
    return start
  }

  private track(project: Project, submission: ReportStart, follower: Follower, order?: string) {
    const { run, id, version } = submission
    const command = order === undefined ? 'follow' : 'start'
    let published = Promise.resolve()
    const job = this.jobs.start({
      ...follower, kind: 'report', label: `${id} v${String(version)} on Eidolon Infra`,
      run: handle => {
        // Job admission can fail. Persist the submission only after DSH has accepted the job.
        if (order !== undefined) {
          this.recordOrder(project, submission, order)
          published = project.commit().then(() => project.checkDispatch())
        }
        const controller = new AbortController()
        const worker = published.then(
          () => this.watch(project, submission, command, handle, controller.signal),
          (): JobOutcome => ({ status: 'failed', detail: 'The project decision was not verified. No report was sent.' }),
        )
        const tracker: Tracker = { controller, worker }
        this.active.set(run, tracker)
        const done = worker.then(async (outcome): Promise<JobOutcome> => {
          if (!tracker.stopping) return outcome
          try { await tracker.stopping } catch (_unconfirmed) { return pending(submission) }
          return { status: 'killed', detail: `${run} stopped and released` }
        }).finally(() => { this.active.delete(run) })
        return {
          done,
          cancel: (reason) => {
            if (controller.signal.aborted) return
            controller.abort()
            if (!isTrackerTeardown(reason)) tracker.stopping = worker.then(() => this.release(project, submission))
          },
        }
      },
    })
    return { job, published }
  }

  private async watch(project: Project, submission: ReportStart, command: 'start' | 'follow', handle: JobHandle, signal: AbortSignal): Promise<JobOutcome> {
    const { run, id, version, local } = submission
    let finished = false
    let submitted = command === 'follow'
    try {
      if (signal.aborted) return pending(submission)
      const path = this.path(project, submission)
      const { exitCode } = await this.infra.python([LAUNCHER, command, path], {
        signal,
        onLine: line => {
          const stage = progress.safeParse(parse(line)).data?.stage
          if (!stage || !stages.has(stage)) return
          if (stage === 'submitting' || stage === 'submitted') submitted = true
          if (stage === 'finished') finished = true
          handle.updateProgress(stage)
        },
      })
      if (signal.aborted) return { status: 'killed', detail: `Tracking stopped. Check ${run} before continuing.` }
      if (!finished || exitCode !== 0) {
        if (submitted || existsSync(path.replace(/\.json$/u, '.submitting')) || existsSync(path.replace(/\.json$/u, '.call'))) return pending(submission)
      } else {
        const data = readLocalFile(path.replace(/\.json$/u, '.result.json'), this.settings.maxViewBytes)
        const receipt = result.safeParse(parse(data)).data
        if (!receipt || receipt.run !== run || receipt.local !== local) return pending(submission)
        const { report, seconds, error } = receipt
        const item = project.work.versions.find(entry => entry.start?.run === run)?.item
        if (error === undefined && report && seconds !== undefined && item && (item.deliverable === 'baseline') === (report.compared !== undefined)) {
          const proof = releaseDigest(path, this.settings.maxViewBytes, true)
          if (!proof) return pending(submission)
          await this.end(project, submission, { status: 'done', scores: report, seconds }, proof)
          return { status: 'completed', detail: `${id} v${String(version)} finished`, result: JSON.stringify({ id, version, run, report, seconds }) }
        }
      }
      const proof = releaseDigest(path, this.settings.maxViewBytes, submitted)
      if (project.sessionId && submitted && !proof) return pending(submission)
      await this.end(project, submission, { status: 'failed' }, proof)
      return { status: 'failed', detail: `${id} v${String(version)} failed. Check the site and selected columns before revising the plan.` }
    } catch (_failure) {
      // The launcher may already have submitted the call. Its stderr can contain private data.
      return pending(submission)
    }
  }

  private async release(project: Project, submission: ReportStart): Promise<void> {
    let stopped = false
    try {
      const value = project.work.versions.find(entry => entry.start?.run === submission.run)
      if (!value) mismatch()
      this.openOrder(project, value)
      const path = this.path(project, submission)
      const { exitCode } = await this.infra.python([LAUNCHER, 'stop', path], {
        signal: AbortSignal.timeout(this.settings.reportSeconds * 1000),
        onLine: line => { if (progress.safeParse(parse(line)).data?.stage === 'stopped') stopped = true },
      })
      const submitted = ['.app', '.submitting', '.call'].some(suffix => existsSync(path.replace(/\.json$/u, suffix)))
      const proof = submitted ? releaseDigest(path, this.settings.maxViewBytes, false) : undefined
      if (exitCode === 0 && stopped && (!submitted || proof)) {
        await this.end(project, submission, { status: 'stopped' }, proof)
        return
      }
    } catch (cause) {
      throw new TrainingError('Stop not confirmed. Follow the original report before retrying.', 'INFRA_FAILED', { cause })
    }
    throw new TrainingError('Stop not confirmed. Follow the original report before retrying.', 'INFRA_FAILED')
  }

  private async end(project: Project, submission: ReportStart, outcome: ReportOutcome, proof?: string): Promise<void> {
    const current = project.sessionId ? project.reopen() : this.read(project.folder)
    if (!current || current.viewId !== project.viewId) mismatch()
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
