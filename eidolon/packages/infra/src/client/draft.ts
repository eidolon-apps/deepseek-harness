/** Prepare local edits in the current retained Session. Draft actions have no submit or model-selection capability. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonPlan } from '../shared/training.ts'
import { currentBinding } from './feedback.ts'

type Result = 'added' | 'duplicate' | 'draftBlocked'
type Selection = Pick<EidolonPlan, 'projectId' | 'revision'> & { address: string }
interface DraftPreview {
  readonly prompt: string
  confirm(): Result
}

/** A plan edit always needs a preview. A starter can fill an empty draft immediately. */
export type PrepareDraft = (prompt: string, selection?: Selection) => Result | DraftPreview

function currentPlan(ctx: Context, selection: Selection): boolean {
  const { status, value } = ctx.resources.source(selection.address).getSnapshot()
  if (status !== 'live' || !value || typeof value !== 'object' || !('plan' in value)) return false
  const { plan } = value
  return !!plan && typeof plan === 'object'
    && 'projectId' in plan && plan.projectId === selection.projectId
    && 'revision' in plan && plan.revision === selection.revision
}

/**
 * Only the same visible editor, directory and resource can receive an edit after a preview.
 * @param ctx - current registration scope.
 * @param sessionId - retained Session from the hero or sidebar slot.
 * @param connection - active Host generation.
 * @returns a local draft action that never replaces an existing document.
 */
export function draftFor(ctx: Context, sessionId: SessionId, connection: ConnectionGenerationState): PrepareDraft {
  return (prompt, selection) => {
    try {
      const generation = connection.getSnapshot()
      const binding = currentBinding(ctx, sessionId)
      const input = binding?.ctx.get('conversation')?.input
      if (!generation || !binding || !input || !prompt.trim()) return 'draftBlocked'
      const editor = input.for(binding.ctx)
      const cwd = binding.session.projections.faceOf('workingDirectory')
      const host = binding.session.projections.faceOf('workingDirectoryHost')
      const folder = cwd.getSnapshot()
      const machine = host.getSnapshot()
      const { phase, draft, attachmentIds } = editor.state.getSnapshot()
      if (phase !== 'plain' || !editor.canInsertReferences()) return 'draftBlocked'
      if (draft.includes(prompt)) return 'duplicate'
      const preview = !!selection || draft !== '' || attachmentIds.length > 0
      const confirm = (): Result => {
        try {
          if (connection.getSnapshot()?.id !== generation.id || currentBinding(ctx, sessionId) !== binding
            || cwd.getSnapshot() !== folder || host.getSnapshot() !== machine || binding.ctx.get('conversation')?.input !== input
            || !editor.canInsertReferences() || editor.state.getSnapshot().phase !== 'plain'
            || (selection && !currentPlan(ctx, selection))) return 'draftBlocked'
          if (editor.state.getSnapshot().draft.includes(prompt)) return 'duplicate'
          const outcome = input.requestDraftInitialization(binding, { prompt, whenDraftExists: preview ? 'append' : 'keep' })
          return outcome === 'applied' ? 'added' : 'draftBlocked'
        } catch (_releasedEditor) {
          return 'draftBlocked'
        }
      }
      if (preview) return { prompt, confirm }
      return confirm()
    } catch (_releasedSession) {
      return 'draftBlocked'
    }
  }
}
