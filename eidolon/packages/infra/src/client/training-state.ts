/** Follows the revision of each open Session. The Host alone reports denial or missing records. */
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ResourceOpenContext, ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { PlaygroundSession, TrainingState } from '../shared/training.ts'
import { rereadLater } from './refresh.ts'
import { addressedSession, sessionAddress } from './session-address.ts'

/** The state of the record, or of the subscription to it. */
export type FollowedState = TrainingState | { readonly state: 'disconnected' | 'reconnecting' }
const PREFIX = 'dsh-resource://eidolon-state/session/'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-state': FollowedState
  }
}

/** @param sessionId - Session from the slot. @returns the address of its followed state. */
export function stateAddress(sessionId: SessionId): string {
  return sessionAddress(PREFIX, sessionId)
}

/**
 * Least time in ms between one opening of an interrupted stream and the next, by the number of failures since the last content.
 * A stream that had run for longer reopens at once. After the last entry the reader has to retry.
 */
const REOPEN_SPACING = [500, 500, 1_000, 2_000, 4_000, 8_000]

/** @returns after the delay, or as soon as the read is released. */
async function pause(delay: number, signal: AbortSignal): Promise<void> {
  if (delay <= 0 || signal.aborted) return
  const { promise, resolve } = Promise.withResolvers<void>()
  const cancel = rereadLater(delay, resolve)
  signal.addEventListener('abort', () => { resolve() }, { once: true })
  await promise
  cancel()
}

/** A generation change drops the old view before subscribing to the next Host. */
export class TrainingFeed implements ResourceProvider<'eidolon-state'> {
  readonly protocol = 'eidolon-state'
  private readonly retries = new EventTarget()
  private readonly revisions = new Map<SessionId, number>()

  /**
   * @param remote - state stream.
   * @param connection - generation owner.
   * @param published - called when a followed Session has a different revision than before.
   */
  constructor(
    private readonly remote: { followTraining(input: PlaygroundSession, signal: AbortSignal): AsyncIterable<TrainingState> },
    private readonly connection: ConnectionGenerationState, private readonly published: (sessionId: SessionId) => void,
  ) {}

  /** @param sessionId - Session whose stream needs a fresh start. */
  refresh(sessionId: SessionId): void {
    this.retries.dispatchEvent(new Event(stateAddress(sessionId)))
  }

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<FollowedState>> {
    if (signal.aborted) return
    const sessionId = addressedSession(PREFIX, address)
    if (sessionId === undefined) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    let request = new AbortController()
    const reset = () => { request.abort() }
    const unsubscribe = this.connection.subscribe(reset)
    this.retries.addEventListener(address, reset)
    try {
      let generation = this.connection.getSnapshot()?.id
      while (!signal.aborted) {
        request = new AbortController()
        const reading = AbortSignal.any([request.signal, signal])
        const wake = new Promise<void>(resolve => { reading.addEventListener('abort', () => { resolve() }, { once: true }) })
        const active = this.connection.getSnapshot()
        if (!active || (generation !== undefined && generation !== active.id)) {
          yield { ok: true, value: { state: 'disconnected' } }
        }
        generation = active?.id
        if (active && !reading.aborted) yield* this.follow(sessionId, reading)
        await wake
      }
    } finally {
      reset()
      unsubscribe()
      this.retries.removeEventListener(address, reset)
    }
  }

  /**
   * A Host plugin reload can close its subscriptions without replacing the connection.
   * Reopen an interrupted read. Explicit denials and other Host decisions stand.
   */
  private async *follow(sessionId: SessionId, reading: AbortSignal): AsyncIterable<RemoteResult<FollowedState>> {
    let failures = 0
    while (!reading.aborted) {
      const opened = performance.now()
      let state: TrainingState['state'] | undefined
      try {
        for await (const frame of this.remote.followTraining({ sessionId }, reading)) {
          if (reading.aborted) break
          ({ state } = frame)
          if (frame.state === 'ready') failures = 0
          yield { ok: true, value: frame }
          if (frame.state === 'ready') this.announce(sessionId, frame.revision)
        }
      } catch (_releasedRemote) {
        // A disposed stream can also reject its pending read.
      }
      if (reading.aborted || state === 'forbidden' || state === 'mismatch') return
      const spacing = REOPEN_SPACING[failures++]
      if (spacing === undefined) {
        yield { ok: true, value: { state: 'unavailable' } }
        return
      }
      yield { ok: true, value: { state: 'reconnecting' } }
      await pause(opened + spacing - performance.now(), reading)
    }
  }

  private announce(sessionId: SessionId, revision: number): void {
    const last = this.revisions.get(sessionId)
    this.revisions.set(sessionId, revision)
    if (last !== undefined && last !== revision) this.published(sessionId)
  }
}
