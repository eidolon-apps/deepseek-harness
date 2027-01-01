/** Private output and paired answers of one attempt, read only while its details are open. */
import type { Context } from '@deepseek-ai/cordis'
import type { ResourceOpenContext, ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { Trial, TrialEvidence, TrialEvidenceInput, TrialId } from '../shared/trials.ts'
import { rereadLater, RUNNING_INTERVAL } from './refresh.ts'

const PREFIX = 'dsh-resource://eidolon-trial/session/'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-trial': TrialEvidence
  }
}

/**
 * @param sessionId - active main Session.
 * @param trial - the attempt whose details are open.
 * @param offset - first pair of answers on the page.
 * @returns identifiers only. A running attempt has its own address because its output still grows.
 */
export function evidenceAddress(sessionId: SessionId, { id, version, run, status }: Trial & { run: string }, offset = 0): string {
  return PREFIX + [encodeURIComponent(sessionId), id, version, run, offset, status === 'running' ? 'live' : 'final'].join('/')
}

function parse(address: string): (TrialEvidenceInput & { live: boolean }) | undefined {
  if (!address.startsWith(PREFIX)) return
  const [session, id, version, run, offset, mode, extra] = address.slice(PREFIX.length).split('/')
  if (!session || !id || !run || extra !== undefined || !version || !/^[1-9]\d*$/u.test(version)
    || !offset || !/^\d+$/u.test(offset) || (mode !== 'live' && mode !== 'final')) return
  try {
    return { sessionId: decodeURIComponent(session), id: id as TrialId, version: Number(version), run,
      ...offset !== '0' && { offset: Number(offset) }, live: mode === 'live' }
  } catch (_invalidEncoding) {
    return
  }
}

/** The registry drops the text with the last open detail. */
export class TrialEvidenceReader implements ResourceProvider<'eidolon-trial'> {
  readonly protocol = 'eidolon-trial'
  private readonly retries = new EventTarget()

  constructor(private readonly remote: Pick<Context['remote']['eidolonTraining'], 'trialEvidence'>) {}

  /** @param address - an open page to read again after a failure. */
  retry(address: string): void {
    this.retries.dispatchEvent(new Event(address))
  }

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<TrialEvidence>> {
    const input = parse(address)
    if (!input) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    const { live, ...request } = input
    while (!signal.aborted) {
      const result = await this.read(request, signal)
      if (signal.aborted) return
      const wake = Promise.withResolvers<void>()
      const next = () => { wake.resolve() }
      this.retries.addEventListener(address, next, { once: true })
      signal.addEventListener('abort', next, { once: true })
      const cancel = live && result.ok && result.value.state === 'ready' ? rereadLater(RUNNING_INTERVAL, next) : undefined
      try {
        yield result
        await wake.promise
      } finally {
        cancel?.()
        this.retries.removeEventListener(address, next)
        signal.removeEventListener('abort', next)
      }
    }
  }

  private async read(input: TrialEvidenceInput, signal: AbortSignal): Promise<RemoteResult<TrialEvidence>> {
    try {
      return await this.remote.trialEvidence(input, signal)
    } catch (_releasedRemote) {
      return { ok: true, value: { state: 'unavailable' } }
    }
  }
}
