/** Return only to the visible Session's exact, still-current Chat event. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ArtifactCitation, ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import { currentBinding, showConversation } from './binding.ts'

/** Chat node kind used only for published tool results. */
export const RESULT_NODE = 'eidolon-artifacts'

// The independent DSH release predates Chat navigation. Older clients keep the result and never redirect.
type ChatEventAddress = Pick<ArtifactCitation, 'turnSeq'> & {
  eventSeq: ArtifactCitation['messageSeq']; id: string; kind?: typeof RESULT_NODE; part?: ArtifactKind
}
type ChatEventOutcome = 'landed' | 'missing' | 'cancelled' | 'unavailable'
interface ChatNavigation {
  reveal(sessionId: SessionId, address: ChatEventAddress, signal: AbortSignal): Promise<ChatEventOutcome>
}

async function reveal(ctx: Context, sessionId: SessionId, address: ChatEventAddress, signal?: AbortSignal): Promise<ChatEventOutcome> {
  const binding = currentBinding(ctx, sessionId)
  const navigation = ctx.get('chatNavigation') as ChatNavigation | undefined
  if (!binding || !navigation) return 'unavailable'
  const request = new AbortController()
  const check = () => { if (binding !== currentBinding(ctx, sessionId)) request.abort() }
  const off = ctx.sidebarRight.mounted.subscribe(check)
  const release = binding.session.subscribe(check)
  const reset = ctx.on('connection/reset', () => { request.abort() })
  try {
    const lifetime = signal ? AbortSignal.any([request.signal, signal]) : request.signal
    const outcome = await navigation.reveal(sessionId, address, lifetime)
    if (lifetime.aborted || currentBinding(ctx, sessionId) !== binding) return 'cancelled'
    if (outcome === 'landed') showConversation(ctx, sessionId)
    return outcome
  } finally { off(); release(); reset() }
}

/**
 * @param ctx - visible board scope.
 * @param sessionId - Session owning this message.
 * @param citation - position of an authorized sent reference.
 * @param signal - optional lifetime of a selection.
 * @returns confirmed Chat navigation outcome.
 */
export function returnToCitation(ctx: Context, sessionId: SessionId, citation: ArtifactCitation, signal?: AbortSignal) {
  return reveal(ctx, sessionId, {
    turnSeq: citation.turnSeq, eventSeq: citation.messageSeq, id: citation.messageId,
  }, signal)
}

/**
 * @param ctx - visible board scope.
 * @param sessionId - Session owning this result.
 * @param occurrence - authorized position of the result or a particular citation.
 * @param kind - one part of a multi-result message.
 * @param signal - optional lifetime of a selection.
 * @returns confirmed Chat navigation outcome without a nearby-turn fallback.
 */
export async function returnToMessage(
  ctx: Context, sessionId: SessionId, occurrence: ArtifactOccurrence, kind: ArtifactKind, signal?: AbortSignal,
): Promise<ChatEventOutcome> {
  if (!occurrence.kinds.includes(kind)) return 'missing'
  if (occurrence.citation) return returnToCitation(ctx, sessionId, occurrence.citation, signal)
  return reveal(ctx, sessionId, {
    turnSeq: occurrence.turnSeq, eventSeq: occurrence.resultSeq, id: occurrence.callId, kind: RESULT_NODE, part: kind,
  }, signal)
}
