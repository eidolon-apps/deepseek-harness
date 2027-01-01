/** Follow submitted work again after a Host restart, a lost connection or the end of its Agent. Nothing here can submit. */

import { setImmediate as breathe, setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { JobHandle, JobId, JobOutcome, JobRegistry, JobSpec } from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from './playgrounds/index.ts'
import { TrainingError } from './error.ts'
import { receiptId, TrainingRecord } from './record.ts'

/** One submitted order without a recorded outcome. */
export interface Unfinished {
  /** Unique among all records of this Host. */
  readonly key: string
  /** Whether this Host follows it right now. */
  followed(): boolean
  /** Reconnect to the original call. @param jobs - registry that carries the tracking. */
  follow(jobs: Pick<JobRegistry, 'start'>): void
  /** Stop following and leave the call running. */
  detach(): Promise<void>
}

/** A source of submitted work that can be followed again. */
export interface Recoverable {
  /**
   * @param record - published record of one Session.
   * @returns orders the same Session authorized that have no outcome yet.
   */
  unfinished(record: TrainingRecord): readonly Unfinished[]
}

/** The longest pause between attempts, as a multiple of the configured interval. */
const LONGEST_PAUSE = 16

/** @returns a record that accepts how approved runs ended and nothing else, or nothing for a Session without one. */
function receiptRecord(ctx: Context, sessionId: SessionId): TrainingRecord | undefined {
  const store = ctx.eidolonPlaygrounds
  const base = store.get(sessionId)
  if (!base) return
  const { workspaceId, revision, entries } = base
  // The order folder of the plugin identifies a run. The working directory plays no part.
  return new TrainingRecord(undefined, {
    sessionId, revision, entries,
    reopen() {
      const record = receiptRecord(ctx, sessionId)
      if (!record) throw new TrainingError('The record of this conversation is gone.', 'RECORD_DAMAGED')
      return record
    },
    async publish(changes) {
      const published = await store.publishReceipt({ workspaceId, revision, sessionId, entries: changes, operationId: receiptId(changes) })
      return published.revision
    },
  })
}

class Recovery {
  private readonly lifetime = new AbortController()
  /** Sessions that may have unfinished work. */
  private readonly sessions = new Set<SessionId>()
  private readonly attempts = new Map<string, { pause: number; next: number }>()
  private readonly followed = new Map<string, Unfinished>()

  constructor(private readonly ctx: Context, private readonly sources: readonly Recoverable[], private readonly interval: number) {
    for (const workspace of ctx.workspaceRegistry.list()) {
      for (const id of ctx.eidolonPlaygrounds.sessions(workspace.id)) this.sessions.add(id)
    }
    ctx.on('eidolon/training-changed', id => { this.sessions.add(id) })
    const loop = this.run()
    ctx.effect(() => async () => {
      this.lifetime.abort()
      await Promise.all([...this.followed.values()].map(work => work.detach()))
      await loop
    }, 'eidolon: follow unfinished runs')
  }

  private async run(): Promise<void> {
    const { signal } = this.lifetime
    while (!signal.aborted) {
      for (const id of [...this.sessions]) {
        try { this.check(id) } catch (error) {
          // One unreadable record must not keep the others from being followed.
          this.ctx.logger.warn(`Could not look for unfinished runs of one conversation: ${error instanceof HarnessError ? error.code : 'unexpected error'}`)
        }
        // Reading many records must not hold up the Host.
        await breathe()
        if (signal.aborted) return
      }
      await delay(this.interval, undefined, { signal, ref: false }).catch(() => {})
    }
  }

  /** Only a Session that is still in its workspace and not archived gets its own submitted work followed. */
  private check(id: SessionId): void {
    const { workspaceRegistry: registry, eidolonPlaygrounds: store } = this.ctx
    if (registry.archivedSessionIds.includes(id)) return
    if (!this.pending(receiptRecord(this.ctx, id)).length) {
      this.sessions.delete(id)
      return
    }
    if (store.get(id)?.workspaceId !== (registry.resolveBySession(id)?.id ?? null)) return
    for (const item of this.pending(receiptRecord(this.ctx, id))) {
      const attempt = this.attempts.get(item.key)
      if (item.followed() || (attempt && attempt.next > Date.now())) continue
      try { this.follow(id, item) } catch (error) {
        // Another Host holds the order or the CLI is not ready. A later attempt can succeed.
        if (!(error instanceof TrainingError)) throw error
        this.postpone(item.key)
      }
    }
  }

  private pending(record: TrainingRecord | undefined): Unfinished[] {
    return record ? this.sources.flatMap(source => source.unfinished(record)) : []
  }

  private postpone(key: string): void {
    const pause = Math.min((this.attempts.get(key)?.pause ?? this.interval / 2) * 2, this.interval * LONGEST_PAUSE)
    this.attempts.set(key, { pause, next: Date.now() + pause })
  }

  /** Track without a Job of the conversation: it may have no live Agent, and a lost connection is not news for it. */
  private follow(session: SessionId, work: Unfinished): void {
    const { key } = work
    work.follow({
      start: spec => {
        const id = brandString<JobId>(`recovery-${key}`)
        const handle: JobHandle = {
          id, append() {},
          updateProgress: stage => { if (stage !== 'checking' && stage !== 'unreachable') this.attempts.delete(key) },
        }
        const since = Date.now()
        const { done } = spec.run(handle)
        this.followed.set(key, work)
        void done.then(async outcome => {
          this.followed.delete(key)
          this.postpone(key)
          if (this.lifetime.signal.aborted) return
          if (this.pending(receiptRecord(this.ctx, session)).some(other => other.key === key)) return
          this.attempts.delete(key)
          // A person who stopped the run already has the answer.
          if (outcome.status === 'killed' || await this.told(session, spec, outcome, since) || !this.ctx.get('agents')?.get(session)) return
          this.ctx.jobs.start({ ...spec, owner: session, run: () => ({ cancel() {}, done: Promise.resolve(outcome) }) })
        }).catch((error: unknown) => {
          // The outcome is recorded. Only its announcement to a conversation that is closing can fail here.
          this.ctx.logger.warn(`Could not announce the end of a run: ${error instanceof HarnessError ? error.code : 'unexpected error'}`)
        })
        return id
      },
    })
  }

  /**
   * A Job of the conversation outlives a configuration change of this plugin and tells the end itself.
   * @param session - conversation that authorized the run.
   * @param job - the kind and label that identify its Job.
   * @param outcome - the end to tell.
   * @param since - when this Host began to follow the run. An earlier attempt can have ended in the same words.
   * @returns whether nothing is left to tell.
   */
  private async told(session: SessionId, { kind, label }: JobSpec, { detail }: JobOutcome, since: number): Promise<boolean> {
    const { signal } = this.lifetime
    while (!signal.aborted) {
      const same = this.ctx.jobs.list(session).filter(job => job.kind === kind && job.label === label)
      if (same.some(job => job.finishedAt !== undefined && job.finishedAt >= since && job.detail === detail)) return true
      if (same.every(job => job.finishedAt !== undefined)) return false
      await delay(this.interval, undefined, { signal, ref: false }).catch(() => {})
    }
    return true
  }
}

/**
 * Keep following submitted work while the record store is available. Looks once at start and then at every interval.
 * @param ctx - scope of the training plugin.
 * @param sources - owners of submitted orders.
 * @param interval - milliseconds between two looks, and the first pause after a failed attempt.
 */
export function recoverRuns(ctx: Context, sources: readonly Recoverable[], interval: number): void {
  ctx.inject(['eidolonPlaygrounds', 'workspaceRegistry', 'sessions', 'jobs'], scope => {
    new Recovery(scope, sources, interval)
  })
}
