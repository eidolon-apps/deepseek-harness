/** Prepare local edits in the current retained Session. Draft actions have no submit or model-selection capability. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonPlan, EidolonTrainingSnapshot, EidolonTrainingTarget } from '../shared/training.ts'
import type { QuoteSummary } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { artifactMention, proposalMention } from '../shared/artifacts.ts'
import { currentBinding, showConversation } from './binding.ts'
import { matchesSelection, matchesTarget } from './target.ts'

type Result = 'added' | 'duplicate' | 'draftBlocked' | 'quoteOnly' | 'finishDiscussion'
type Selection = {
  address: string
  ownerId: EidolonPlan['ownerId']
  quoteSummary?: Pick<QuoteSummary, 'body' | 'detail'> & { label?: string }
} & (
  | { revision: number; quote?: string }
  | { target: EidolonTrainingTarget; attempt?: string; delivery?: true; quote?: string; compare?: { address: string; target: EidolonTrainingTarget; attempt?: string; delivery?: true } }
  | { quote?: string; runId: string; version: number; scoring: string | undefined }
)
interface DraftPreview {
  readonly prompt: string
  readonly sourceTitle?: string
  readonly proposalRevision?: true
  readonly quoteDetails?: string | undefined
  confirm(): Result
}

/** A plan edit always needs a preview. A starter can fill an empty draft immediately. */
export type PrepareDraft = (
  text: string, selection?: Selection,
) => Result | DraftPreview

function currentRecord(ctx: Context, selection: Selection): boolean {
  const { status, value } = ctx.resources.source(selection.address).getSnapshot()
  if (status !== 'live' || !value || typeof value !== 'object') return false
  if ('target' in selection) return selection.target.ownerId === selection.ownerId
    && matchesSelection(selection, value as EidolonTrainingSnapshot)
    && (!selection.compare || currentRecord(ctx, { ...selection.compare, ownerId: selection.ownerId }))
  if ('runId' in selection) {
    if (!('state' in value) || value.state !== 'ready') return false
    const snapshot = value as Extract<EidolonTrainingSnapshot, { state: 'ready' }>
    return matchesTarget(selection, snapshot) && snapshot.learning?.evaluation?.scoring === selection.scoring
  }
  if (!('plan' in value)) return false
  const { plan } = value
  return !!plan && typeof plan === 'object'
    && 'ownerId' in plan && plan.ownerId === selection.ownerId
    && 'revision' in plan && plan.revision === selection.revision
}

/**
 * Only the same visible editor, directory and resource can receive an edit after a preview.
 * @param ctx - current registration scope.
 * @param sessionId - retained Session from the composer or sidebar slot.
 * @param connection - active Host generation.
 * @returns a local draft action that never replaces an existing document.
 */
export function draftFor(
  ctx: Context, sessionId: SessionId, connection: ConnectionGenerationState,
): PrepareDraft {
  return (text, selection) => {
    try {
      const generation = connection.getSnapshot()
      const binding = currentBinding(ctx, sessionId)
      const input = binding?.ctx.get('conversation')?.input
      const quote = selection?.quote
      if (!generation || !binding || !input || (!text.trim() && !quote)) return 'draftBlocked'
      const editor = input.for(binding.ctx)
      const cwd = binding.session.projections.faceOf('workingDirectory')
      const host = binding.session.projections.faceOf('workingDirectoryHost')
      const folder = cwd.getSnapshot()
      const machine = host.getSnapshot()
      const state = editor.state.getSnapshot()
      const { phase, draft, attachmentIds, draftRev } = state
      if (phase !== 'plain' || !editor.canInsertReferences()) return 'draftBlocked'
      const operation = selection && ('runId' in selection || 'target' in selection) && !quote
      if (operation && (!text.trim())) return 'draftBlocked'
      if (operation && (artifactMention(draft) || proposalMention(draft) || ('hasQuotes' in state && state.hasQuotes))) return 'finishDiscussion'
      if (selection && selection.ownerId !== sessionId) return 'draftBlocked'
      const prompt = [quote, text].filter(Boolean).join('\n')
      const sourceTitle = quote && selection?.quoteSummary?.body
      const summary = sourceTitle && selection?.quoteSummary
        ? { ...selection.quoteSummary, label: selection.quoteSummary.label ?? sourceTitle, title: sourceTitle } : undefined
      if (draft.includes(quote ?? prompt)) return 'duplicate'
      const preview = !!selection || draft !== '' || attachmentIds.length > 0
      const confirm = (): Result => {
        try {
          if (connection.getSnapshot()?.id !== generation.id || currentBinding(ctx, sessionId) !== binding
            || cwd.getSnapshot() !== folder || host.getSnapshot() !== machine || binding.ctx.get('conversation')?.input !== input
            || !editor.canInsertReferences() || editor.state.getSnapshot().phase !== 'plain'
            || (operation && editor.state.getSnapshot().draftRev !== draftRev)
            || (selection && !currentRecord(ctx, selection))) return 'draftBlocked'
          const latest = editor.state.getSnapshot().draft
          if (latest.includes(quote ?? prompt)) return 'duplicate'
          if (quote) {
            if (editor.state.getSnapshot().draftRev !== draftRev || !editor.insertQuote(quote, summary)) return 'draftBlocked'
            if (text && input.requestDraftInitialization(binding, { prompt: text, whenDraftExists: 'append' }) !== 'applied') return 'quoteOnly'
            if (!showConversation(ctx, sessionId)) editor.focus()
            return 'added'
          }
          const outcome = input.requestDraftInitialization(binding, { prompt, whenDraftExists: preview ? 'append' : 'keep' })
          if (outcome === 'applied' && !showConversation(ctx, sessionId)) editor.focus()
          return outcome === 'applied' ? 'added' : 'draftBlocked'
        } catch (_releasedEditor) {
          return 'draftBlocked'
        }
      }
      if (sourceTitle) {
        const previewText = summary ? [summary.body, text].filter(Boolean).join('\n') : prompt
        return { prompt: previewText, confirm, sourceTitle, quoteDetails: summary?.detail }
      }
      if (preview) return { prompt, confirm }
      return confirm()
    } catch (_releasedSession) {
      return 'draftBlocked'
    }
  }
}
