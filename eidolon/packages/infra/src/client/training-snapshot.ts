/** One read-only record per open Session, read again after new publications, job changes, running work and user actions. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type { IJobs } from '@deepseek-ai/dsh-api-job-controller/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ResourceOpenContext, ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@eidolon-apps/dsh-infra/remote'
import type { TrainingSnapshot } from '../shared/training.ts'
import { rereadLater, RUNNING_INTERVAL } from './refresh.ts'
import { addressedSession, sessionAddress } from './session-address.ts'

type Snapshot = TrainingSnapshot | { readonly state: 'disconnected' }
type Roster = Pick<IJobs, 'state' | 'watchRows'>
const PREFIX = 'dsh-resource://eidolon-training/session/'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-training': Snapshot
  }
}

/** @param sessionId - Session from the slot. @returns the address of its record. It stays the same across revisions, so a new one updates it in place. */
export function snapshotAddress(sessionId: SessionId): string {
  return sessionAddress(PREFIX, sessionId)
}

/** The shared Jobs roster signals changes. Its output and progress strings never supply the content of the Playground. */
function observeTrials(jobs: Roster, sessionId: SessionId, refresh: () => void): () => void {
  const release = jobs.watchRows(sessionId)
  const read = () => jobs.state.getSnapshot().rows[sessionId]
  let roster = read()
  const trials = () => roster?.filter(job => job.kind === 'trial') ?? []
  let last = trials()
  const unsubscribe = jobs.state.subscribe(() => {
    const next = read()
    if (roster === next) return
    roster = next
    const rows = trials()
    const unchanged = rows.length === last.length && rows.every((job, i) =>
      job.id === last[i]?.id && job.status === last[i]?.status && job.progress === last[i]?.progress)
    last = rows
    if (!unchanged) refresh()
  })
  return () => { unsubscribe(); release() }
}

/** Held only by the plugin instance. The shared DSH resource registry owns the snapshots. */
export class TrainingSnapshots implements ResourceProvider<'eidolon-training'> {
  readonly protocol = 'eidolon-training'
  private readonly updates = new EventTarget()
  private roster?: Roster

  constructor(
    private readonly remote: Pick<Context['remote']['eidolonTraining'], 'snapshot'>,
    private readonly connection: ConnectionGenerationState,
  ) {}

  /**
   * Observe the optional Jobs service for every held and future record.
   * @param jobs - shared Session rosters.
   * @returns release all Jobs references while keeping other updates available.
   */
  watch(jobs: Roster): () => void {
    this.roster = jobs
    this.updates.dispatchEvent(new Event('jobs'))
    return () => {
      delete this.roster
      this.updates.dispatchEvent(new Event('jobs'))
    }
  }

  /** @param sessionId - Session whose record changed or that the user opened again. Ignored while nothing shows it. */
  refresh(sessionId: SessionId): void {
    this.updates.dispatchEvent(new Event(snapshotAddress(sessionId)))
  }

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<Snapshot>> {
    if (signal.aborted) return
    const sessionId = addressedSession(PREFIX, address)
    if (sessionId === undefined) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    let wake = Promise.withResolvers<void>()
    const refresh = () => { wake.resolve() }
    let authorized = false
    let release: (() => void) | undefined
    const bind = () => {
      release?.()
      release = authorized && this.roster ? observeTrials(this.roster, sessionId, refresh) : undefined
    }
    const observe = (allowed: boolean) => {
      if (authorized === allowed) return
      authorized = allowed
      bind()
    }
    let generation = new AbortController()
    const unsubscribe = this.connection.subscribe(() => {
      observe(false)
      generation.abort()
      generation = new AbortController()
      refresh()
    })
    signal.addEventListener('abort', refresh, { once: true })
    this.updates.addEventListener(address, refresh, { signal })
    this.updates.addEventListener('jobs', bind, { signal })
    try {
      while (!signal.aborted) {
        wake = Promise.withResolvers<void>()
        let live = false
        if (this.connection.getSnapshot() === undefined) {
          yield { ok: true, value: { state: 'disconnected' } }
        } else {
          const reading = AbortSignal.any([signal, generation.signal])
          const result = await this.read(sessionId, reading)
          if (reading.aborted) continue
          if (result.ok) {
            const { value } = result
            observe(value.state === 'ready')
            // Progress of running work changes without a new publication.
            live = value.state === 'ready' && value.trials.some(trial => trial.status === 'running')
          }
          yield result
        }
        const cancel = live ? rereadLater(RUNNING_INTERVAL, refresh) : undefined
        await wake.promise
        cancel?.()
      }
    } finally {
      unsubscribe()
      release?.()
      signal.removeEventListener('abort', refresh)
      this.updates.removeEventListener(address, refresh)
      this.updates.removeEventListener('jobs', bind)
    }
  }

  private async read(sessionId: SessionId, signal: AbortSignal): Promise<RemoteResult<Snapshot>> {
    try {
      const frame = await this.remote.snapshot({ sessionId }, signal)
      if (!frame.ok && frame.error.code === 'remote-access/denied') return { ok: true, value: { state: 'forbidden' } }
      return frame
    } catch (_unmountedRemote) {
      return { ok: true, value: { state: 'unavailable' } }
    }
  }
}
