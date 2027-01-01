/** Resource addresses that name one Session and nothing else. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** @param prefix - protocol and path of the resource. @param sessionId - Session from the slot. @returns its address. */
export function sessionAddress(prefix: string, sessionId: SessionId): string {
  return prefix + encodeURIComponent(sessionId)
}

/** @param prefix - protocol and path of the resource. @param address - requested address. @returns the Session it names, or nothing for an address of another form. */
export function addressedSession(prefix: string, address: string): SessionId | undefined {
  const encoded = address.startsWith(prefix) ? address.slice(prefix.length) : ''
  if (!encoded || /[/?#]/u.test(encoded)) return
  try { return decodeURIComponent(encoded) as SessionId } catch (_invalidEncoding) { return }
}
