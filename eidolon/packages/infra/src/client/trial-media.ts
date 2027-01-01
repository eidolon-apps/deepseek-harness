/** One picture, sound or video of an attempt, held only while it is on screen. */
import type { Context } from '@deepseek-ai/cordis'
import type { ResourceOpenContext, ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { Trial, TrialId, TrialMediaContent, TrialMediaInput } from '../shared/trials.ts'

const PREFIX = 'dsh-resource://eidolon-media/session/'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-media': TrialMediaContent
  }
}

/**
 * @param sessionId - active main Session.
 * @param trial - the attempt whose samples are open.
 * @param path - file that a sample shows.
 * @returns identifiers only.
 */
export function mediaAddress(sessionId: SessionId, { id, version, run }: Trial & { run: string }, path: string): string {
  return PREFIX + [sessionId, id, String(version), run, path].map(encodeURIComponent).join('/')
}

function parse(address: string): TrialMediaInput | undefined {
  if (!address.startsWith(PREFIX)) return
  const parts = address.slice(PREFIX.length).split('/')
  if (parts.length !== 5) return
  try {
    const [sessionId, id, version, run, path] = parts.map(decodeURIComponent) as [string, string, string, string, string]
    return sessionId && id && run && path && /^[1-9]\d*$/u.test(version) ? { sessionId, id: id as TrialId, version: Number(version), run, path } : undefined
  } catch (_invalidEncoding) {
    return
  }
}

/** Saved files never change, so each address is read once. */
export class TrialMediaReader implements ResourceProvider<'eidolon-media'> {
  readonly protocol = 'eidolon-media'

  constructor(private readonly remote: Pick<Context['remote']['eidolonTraining'], 'trialMedia'>) {}

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<TrialMediaContent>> {
    const input = parse(address)
    const result = input ? await this.read(input, signal) : undefined
    if (signal.aborted) return
    yield result ?? { ok: true, value: { state: 'unavailable' } }
    // The registry keeps the content for as long as this stays open.
    const closed = Promise.withResolvers<void>()
    signal.addEventListener('abort', () => { closed.resolve() }, { once: true })
    if (!signal.aborted) await closed.promise
  }

  private async read(input: TrialMediaInput, signal: AbortSignal): Promise<RemoteResult<TrialMediaContent> | undefined> {
    try {
      return await this.remote.trialMedia(input, signal)
    } catch (_releasedRemote) {
      return undefined
    }
  }
}
