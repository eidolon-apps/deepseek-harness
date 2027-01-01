/** Puts an editable request into the visible composer of the current Session. Nothing here can send a message. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { trialCitation } from '../shared/links.ts'
import type { Trial } from '../shared/trials.ts'
import { currentBinding, showConversation } from './binding.ts'
import { NS } from './locales.ts'

/** What became of a request. Every value is also the key of its message. An empty request that replaces another is `added` once the other is gone. */
export type Outcome = 'added' | 'duplicate' | 'draftBlocked' | 'approvalInChat'

/** Words for the agent, ready to edit. */
export interface Request {
  readonly text: string
  /** Trial that the request is about. It is cited exactly and can be removed like any quote. */
  readonly trial?: Trial | undefined
  /** The request asks for a run, which leads to an approval. */
  readonly starts?: true | undefined
  /** Earlier text that gives way to this one while it stands unchanged in the draft. Everything the user wrote around it stays. */
  readonly replaces?: string | undefined
  /** Another choice may follow from the same control, so focus stays there. */
  readonly keepFocus?: boolean | undefined
}

/** Adds a request to the draft. */
export type AddRequest = (request: Request) => Outcome

/**
 * @param ctx - current registration scope.
 * @param sessionId - Session of the composer or sidebar slot.
 * @param connection - active Host generation.
 * @returns an action that only edits the draft of this Session while it is the one on screen.
 */
export function composerFor(ctx: Context, sessionId: SessionId, connection: ConnectionGenerationState): AddRequest {
  const t = ctx.locale.bind(NS)
  return ({ text, trial, starts, replaces, keepFocus }) => {
    const binding = currentBinding(ctx, sessionId)
    const input = binding?.ctx.get('conversation')?.input
    if (!connection.getSnapshot() || !binding || !input) return 'draftBlocked'
    const editor = input.for(binding.ctx)
    const { draft, phase, occurrences } = editor.state.getSnapshot()
    if (phase !== 'plain' || !editor.canInsertReferences()) return 'draftBlocked'
    if (starts && ctx.uiSession.pendingInteractions.getSnapshot().get(sessionId)?.kind === 'approval') return 'approvalInChat'
    const citation = trial && trialCitation(trial)
    const cited = !citation || draft.includes(citation)
    // Replacing the draft as plain text would drop inline references.
    const swap = replaces && !occurrences.length && draft.includes(replaces)
    if (!swap && cited && draft.includes(text)) return 'duplicate'
    if (!cited) {
      const number = t('trialsNumber', { number: trial!.number })
      if (!editor.insertQuote(citation, { label: number, title: number, body: trial!.title })) return 'draftBlocked'
    }
    const applied = input.requestDraftInitialization(binding, swap
      ? { prompt: draft.replace(replaces, () => text), whenDraftExists: 'replace' }
      : { prompt: text, whenDraftExists: 'append' })
    if (applied !== 'applied') return 'draftBlocked'
    if (!showConversation(ctx, sessionId) && !keepFocus) editor.focus()
    return 'added'
  }
}
