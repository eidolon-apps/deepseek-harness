/** The Session on screen, which the composer and the Playground share. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/**
 * @param ctx - plugin scope with the visible sidebar and Session registry.
 * @param sessionId - Session owning a draft action.
 * @returns the retained, open main Session binding while it remains visible.
 */
export function currentBinding(ctx: Context, sessionId: SessionId) {
  if (ctx.sidebarRight.mounted.getSnapshot() !== sessionId) return
  if (!ctx.sessions.retainInfo(sessionId).getSnapshot().retainedBy.mainView) return
  const binding = ctx.sessions.binding(sessionId)
  const session = binding?.session.getSnapshot()
  if (!session || session.removed || session.openState !== 'open' || session.sessionId !== sessionId) return
  return binding
}

/**
 * Leave the fullscreen sidebar after Chat accepted a navigation or draft. DSH collapses automatic fullscreen and restores a manual split.
 * @param ctx - the current client scope.
 * @param sessionId - the Session that accepted the action.
 * @returns whether the panel was covering Chat, so the caller can avoid forcing a virtual keyboard.
 */
export function showConversation(ctx: Context, sessionId: SessionId): boolean {
  const panel = ctx.sidebarRight
  if (panel.mounted.getSnapshot() !== sessionId || !panel.isFullscreen()) return false
  panel.exitFullscreen()
  return true
}
