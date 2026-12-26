/** Prepare local edits in the current retained Session. Draft actions have no submit or model-selection capability. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonPlan, PlaygroundProject } from '../shared/training.ts'
import { currentDirectory } from './projects.ts'
import { projectChip, SOURCE } from './ProjectReference.tsx'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { parseProjectTarget, projectReference } from '../shared/project-target.ts'
import { currentBinding } from './feedback.ts'

type Result = 'added' | 'duplicate' | 'draftBlocked' | 'targetConflict' | 'targetOnly'
type Selection = Pick<EidolonPlan, 'projectId' | 'revision'> & { address: string }
interface DraftPreview {
  readonly prompt: string
  readonly marker?: string
  readonly destination?: string
  readonly replacing?: boolean
  confirm(): Result
}

/** A plan edit always needs a preview. A starter can fill an empty draft immediately. */
export type PrepareDraft = (
  text: string, selection?: Selection, project?: PlaygroundProject,
) => Result | DraftPreview

/** @returns a single draft target, an empty string for ambiguity, or undefined for discussion. */
export function draftTarget(draft: string): string | undefined {
  const target = parseProjectTarget(draft)
  if (!target) return target === null ? '' : undefined
  return projectReference({ projectId: target.id, revision: target.revision })
}

/** @returns the length of the leading reference line the user can replace without touching any other content. */
export function referenceLength({ draft, occurrences }: InputState): number {
  const target = parseProjectTarget(draft)
  if (!target || target.start !== 0) return 0
  const first = occurrences[0]
  if (first && first.offset < target.end) {
    if (first.offset || first.source !== SOURCE || first.length !== target.end || first.ref !== first.clipboardText) return 0
    return 1
  }
  if (target.end === draft.length) return target.end
  return draft[target.end] === '\n' ? target.end + 1 : 0
}

function writable(ctx: Context, sessionId: SessionId, project: PlaygroundProject): boolean {
  return currentDirectory(ctx, sessionId)?.projects.some(row => row.projectId === project.projectId
    && row.revision === project.revision && !row.archived && row.linkedSessionIds.includes(sessionId)) === true
}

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
  return (text, selection, project) => {
    try {
      const generation = connection.getSnapshot()
      const binding = currentBinding(ctx, sessionId)
      const input = binding?.ctx.get('conversation')?.input
      if (!generation || !binding || !input || (!project && !text.trim())) return 'draftBlocked'
      const editor = input.for(binding.ctx)
      const cwd = binding.session.projections.faceOf('workingDirectory')
      const host = binding.session.projections.faceOf('workingDirectoryHost')
      const folder = cwd.getSnapshot()
      const machine = host.getSnapshot()
      const state = editor.state.getSnapshot()
      const { phase, draft, attachmentIds, draftRev } = state
      if (phase !== 'plain' || !editor.canInsertReferences()) return 'draftBlocked'
      const before = draftTarget(draft)
      if (project && (!writable(ctx, sessionId, project) || (selection && selection.projectId !== project.projectId))) return 'draftBlocked'
      const marker = project && before !== projectReference(project) ? projectReference(project) : undefined
      // DSH counts each chip as one unit. A leading reference never crosses a file chip or a quote.
      const end = marker && before !== undefined ? referenceLength(state) : 0
      if (marker && before !== undefined && (!end || text)) return 'targetConflict'
      const prompt = [marker, text].filter(Boolean).join('\n')
      if (draft.includes(prompt)) return 'duplicate'
      const preview = !!selection || !!project || draft !== '' || attachmentIds.length > 0
      const confirm = (): Result => {
        try {
          if (connection.getSnapshot()?.id !== generation.id || currentBinding(ctx, sessionId) !== binding
            || cwd.getSnapshot() !== folder || host.getSnapshot() !== machine || binding.ctx.get('conversation')?.input !== input
            || !editor.canInsertReferences() || editor.state.getSnapshot().phase !== 'plain'
            || (selection && !currentPlan(ctx, selection))) return 'draftBlocked'
          const latest = editor.state.getSnapshot().draft
          if (project && (!writable(ctx, sessionId, project) || draftTarget(latest) !== before)) return 'draftBlocked'
          if (latest.includes(prompt)) return 'duplicate'
          if (marker && project) {
            if (editor.state.getSnapshot().draftRev !== draftRev) return 'draftBlocked'
            const inserted = editor.insertReference(projectChip(project), { start: 0, end, draftRev })
            if (!inserted) return 'draftBlocked'
            if (text && input.requestDraftInitialization(binding, { prompt: text, whenDraftExists: 'append' }) !== 'applied') {
              return 'targetOnly'
            }
            editor.focus()
            return 'added'
          }
          const outcome = input.requestDraftInitialization(binding, { prompt, whenDraftExists: preview ? 'append' : 'keep' })
          return outcome === 'applied' ? 'added' : 'draftBlocked'
        } catch (_releasedEditor) {
          return 'draftBlocked'
        }
      }
      if (marker && project) return { prompt: text, marker, confirm, destination: projectChip(project).label + ' · ' + project.projectId.slice(0, 8), replacing: end > 0 }
      if (preview) return { prompt, confirm }
      return confirm()
    } catch (_releasedSession) {
      return 'draftBlocked'
    }
  }
}
