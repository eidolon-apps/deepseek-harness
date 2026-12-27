/** The chat composer and Playground share the retained main Session. */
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
