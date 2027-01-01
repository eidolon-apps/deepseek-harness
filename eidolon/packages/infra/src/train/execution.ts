/** One approval per dispatch. DSH Jobs owns tracking, while the durable order belongs to its Session. */
import { createHash } from 'node:crypto'
import type { JobHandle, JobId, JobOutcome, JobRegistry, JobSpec } from '@deepseek-ai/dsh-jobs'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { Identity } from './identity.ts'
import type { TrainingRecord } from './record.ts'
import { TrainingError } from './error.ts'

type Execution = Pick<ToolExecution, 'token' | 'signal' | 'callId'>
/** A card is private to the tool execution that requested it. Reopening a Session grants no new dispatch. */
export class Approvals<T> {
  private readonly pending = new WeakMap<ToolExecution['token'], T>()

  /** @param token - single DSH dispatch. @param card - exact prepared scope. */
  bind(token: ToolExecution['token'], card: T): void { this.pending.set(token, card) }

  /** @param token - approved DSH dispatch. @returns the original scope at most once. */
  take(token: ToolExecution['token']): T {
    const card = this.pending.get(token)
    this.pending.delete(token)
    if (!card) throw new TrainingError('Request a new confirmation card for this execution.', 'TRIAL_OUTDATED')
    return card
  }
}

/** @param record - checked Session. @param exec - approved invocation.
 * @param account - authenticated recipient. @param order - exact bytes passed to the launcher.
 * @returns the audit record committed before compute.
 */
export function authorize(record: TrainingRecord, exec: Execution, account: Identity, order: string) {
  exec.signal.throwIfAborted()
  return {
    sessionId: record.sessionId, callId: exec.callId, site: account.site, workspace: account.workspace,
    scopeDigest: createHash('sha256').update(order).digest('hex'),
  }
}

interface Request<P> extends Pick<JobSpec, 'owner' | 'toolCall' | 'kind' | 'label'> {
  readonly key: string
  readonly initial: P
  readonly stopped: string
  publish?(): Promise<void>
  watch(handle: JobHandle, signal: AbortSignal): Promise<JobOutcome>
  release(progress: P): Promise<void>
  uncertain(): JobOutcome
}
interface Tracker<P> {
  progress: P
  /** End the remote work and wait until its release is confirmed. */
  stop(): Promise<void>
  /** Leave the remote work running and wait until this Host no longer follows it. */
  detach(): Promise<void>
}

/** Tracks a single worker per execution. */
export class ManagedJobs<P> {
  private readonly active = new Map<string, Tracker<P>>()

  /** @param key - Session-scoped order. @returns whether a worker is already following it. */
  has(key: string): boolean { return this.active.has(key) }

  /** @param key - Session-scoped order. @returns the live progress, when present. */
  get(key: string): Tracker<P> | undefined { return this.active.get(key) }

  /** @param jobs - DSH job registry. @param request - one initial submission or read-only reconnection.
   * @returns job id and a barrier that rejects before dispatch on a failed publication.
   */
  start(jobs: Pick<JobRegistry, 'start'>, request: Request<P>): { job: JobId; published: Promise<void> } {
    const { key, owner, toolCall, kind, label } = request
    if (this.active.has(key)) throw new TrainingError('This job is already being followed.', 'RUN_ACTIVE')
    let published = Promise.resolve()
    const job = jobs.start({
      ...owner && { owner }, ...toolCall && { toolCall }, kind, label,
      run: handle => {
        const controller = new AbortController()
        let stopping: Promise<void> | undefined
        published = request.publish?.() ?? published
        const worker = published.then(() => request.watch(handle, controller.signal)).catch(() => request.uncertain())
        const tracker: Tracker<P> = {
          progress: request.initial,
          stop() {
            controller.abort()
            // Quiesce submission before looking up or stopping the app. Only the Job waits on release.
            stopping ??= worker.then(outcome => outcome.status === 'completed' ? undefined : request.release(tracker.progress))
            return stopping
          },
          async detach() {
            controller.abort()
            await done
          },
        }
        this.active.set(key, tracker)
        const done = worker.then(async (outcome): Promise<JobOutcome> => {
          if (!stopping || outcome.status === 'completed') return outcome
          try { await stopping } catch (_unconfirmed) { return request.uncertain() }
          return { status: 'killed', detail: request.stopped }
        }).finally(() => { this.active.delete(key) })
        return {
          done,
          cancel(reason) {
            if (controller.signal.aborted) return
            if (reason === 'owner disposed' || reason === 'jobs service disposed' || reason === 'host shutdown') {
              controller.abort()
            } else void tracker.stop()
          },
        }
      },
    })
    return { job, published }
  }
}
