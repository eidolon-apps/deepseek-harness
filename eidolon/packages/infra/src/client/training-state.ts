/** Session training history and version reads owned by the DSH resource registry. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ResourceOpenContext, ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  PlaygroundHistory, TrainingHead, TrainingState, ReviewExamples, ReviewExamplesInput,
} from '../shared/training.ts'

type Remote = Context['remote']['eidolonTraining']
/** Local subscription state. The Host alone reports denial or missing records. */
export type FeedStatus = { state: 'disconnected' | 'reconnecting' }
type Directory = TrainingState | FeedStatus
const PREFIX = 'dsh-resource://eidolon-playgrounds/session/'
const HISTORY = 'dsh-resource://eidolon-history/session/'
const REVIEW = 'dsh-resource://eidolon-review/session/'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-playgrounds': Directory
    'eidolon-history': PlaygroundHistory
    'eidolon-review': ReviewExamples
  }
}

/** @returns the address for the Session’s latest training revision. */
export function stateAddress(sessionId: SessionId): string {
  return PREFIX + encodeURIComponent(sessionId)
}

/** @returns the immutable cache key for a revision's version list. */
export function historyAddress(sessionId: SessionId, record: TrainingHead): string {
  return HISTORY + encodeURIComponent(sessionId) + '/' + record.revision
}

function decodeSession(encoded: string | undefined): SessionId | undefined {
  if (!encoded || /[/?#]/u.test(encoded)) return
  try { return decodeURIComponent(encoded) as SessionId } catch (_invalidEncoding) { return }
}

/** @param target - a published brief and the revision that authorizes reading it.
 * @returns identifiers only. No excerpts or file paths enter the address.
 */
export function reviewAddress(target: ReviewExamplesInput): string {
  return REVIEW + encodeURIComponent(target.sessionId) + '/' + target.revision + '/' + target.version
}

/** One transient sample. The registry releases it with the last visible owner. */
export class ReviewSamples implements ResourceProvider<'eidolon-review'> {
  readonly protocol = 'eidolon-review'

  constructor(private readonly remote: Pick<Remote, 'reviewExamples'>) {}

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<ReviewExamples>> {
    if (signal.aborted) return
    const [encoded, revision, version, extra] = address.slice(REVIEW.length).split('/')
    const sessionId = decodeSession(encoded)
    if (!address.startsWith(REVIEW) || !sessionId || extra !== undefined
      || !revision || !version || ![revision, version].every(value => /^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value)))) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    try {
      const result = await this.remote.reviewExamples({ sessionId, revision: Number(revision), version: Number(version) }, signal)
      if (!signal.aborted) yield result
    } catch (_releasedRemote) {
      if (!signal.aborted) yield { ok: true, value: { state: 'unavailable' } }
    }
  }
}

/** A historical menu holds a single read until it closes or the revision changes. */
export class HistoryReader implements ResourceProvider<'eidolon-history'> {
  readonly protocol = 'eidolon-history'

  constructor(private readonly remote: Pick<Remote, 'history'>) {}

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<PlaygroundHistory>> {
    if (signal.aborted) return
    const [encoded, revision, extra] = address.slice(HISTORY.length).split('/')
    const sessionId = decodeSession(encoded)
    if (!address.startsWith(HISTORY) || !sessionId
      || !revision || !/^(0|[1-9]\d*)$/u.test(revision) || extra !== undefined) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    try {
      const frame = await this.remote.history({ sessionId }, signal)
      if (!signal.aborted) yield frame
    } catch (_releasedRemote) {
      if (!signal.aborted) yield { ok: true, value: { state: 'unavailable' } }
    }
  }
}

/** A generation change drops the old Session view before subscribing to the next Host. */
export class SessionFeed<T extends { state: string }> {
  private readonly retries = new EventTarget()

  constructor(
    private readonly prefix: string, private readonly connection: ConnectionGenerationState,
    private readonly follow: (sessionId: SessionId, signal: AbortSignal) => AsyncIterable<T>,
  ) {}

  /** @param sessionId - Session whose stream needs a fresh baseline. */
  refresh(sessionId: SessionId): void {
    this.retries.dispatchEvent(new Event(this.prefix + encodeURIComponent(sessionId)))
  }

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<T | FeedStatus | { state: 'unavailable' }>> {
    if (signal.aborted) return
    const sessionId = address.startsWith(this.prefix) && decodeSession(address.slice(this.prefix.length))
    if (!sessionId) {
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
        if (active && !reading.aborted) {
          // A Host plugin reload can close its subscriptions without replacing the connection.
          // Reopen an interrupted read once. Explicit denials and other Host decisions stand.
          for (const retry of [false, true]) {
            if (retry) yield { ok: true, value: { state: 'reconnecting' } }
            if (reading.aborted) break
            let reported = false
            try {
              for await (const frame of this.follow(sessionId, reading)) {
                if (reading.aborted) break
                reported = frame.state !== 'ready'
                yield { ok: true, value: frame }
              }
            } catch (_releasedRemote) {
              // A disposed stream can also reject its pending read.
            }
            if (reading.aborted || reported) break
            if (retry) yield { ok: true, value: { state: 'unavailable' } }
          }
        }
        await wake
      }
    } finally {
      reset()
      unsubscribe()
      this.retries.removeEventListener(address, reset)
    }
  }
}

/** The current Session's revision invalidates live cards and history. */
export class TrainingFeed extends SessionFeed<TrainingState> implements ResourceProvider<'eidolon-playgrounds'> {
  readonly protocol = 'eidolon-playgrounds'

  constructor(remote: Pick<Remote, 'followTraining'>, connection: ConnectionGenerationState) {
    super(PREFIX, connection, (sessionId, signal) => remote.followTraining({ sessionId }, signal))
  }
}
