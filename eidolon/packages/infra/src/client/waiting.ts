/** What the main conversation needs from the user before the AI can go on. */
import type { SessionPendingInteraction } from '@deepseek-ai/dsh-client-ui-session/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Requests that wait for the user, by Session. DSH publishes them for every open conversation. */
export type PendingInteractions = ObservableSnapshot<ReadonlyMap<SessionId, SessionPendingInteraction>>

/** `trial` is an approval to run a trial, `approval` one for anything else and `question` any other request. */
export type Waiting = 'trial' | 'approval' | 'question'

/** @param request - the open request of this conversation. @returns whose answer it needs, or nothing when none is open. */
export function waitingFor(request: SessionPendingInteraction | undefined): Waiting | undefined {
  if (!request) return
  if (request.kind !== 'approval') return 'question'
  return 'toolName' in request && request.toolName === 'train_trial' ? 'trial' : 'approval'
}
