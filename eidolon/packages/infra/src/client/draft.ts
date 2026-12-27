/** Prepare local edits in the current retained Session. Draft actions have no submit or model-selection capability. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonPlan, EidolonTrainingSnapshot, EidolonTrainingTarget, PlaygroundProject } from '../shared/training.ts'
import { writable } from './projects.ts'
import { contextStart, projectChip, SOURCE } from './ProjectReference.tsx'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { QuoteSummary } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { parseProjectTarget, projectReference } from '../shared/project-target.ts'
import { artifactMention, proposalMention } from '../shared/artifacts.ts'
import { currentBinding, showConversation } from './binding.ts'
import { matchesTarget } from './target.ts'

type Result = 'added' | 'duplicate' | 'draftBlocked' | 'targetConflict' | 'targetOnly' | 'quoteOnly' | 'finishDiscussion'
type Selection = {
  address: string
  projectId: EidolonPlan['projectId']
  quoteSummary?: Pick<QuoteSummary, 'body' | 'detail'>
} & (
  | { revision: number; quote?: string }
  | { target: EidolonTrainingTarget; quote?: string }
  | { quote?: string; runId: string; version: number; scoring: string | undefined }
)
interface DraftPreview {
  readonly prompt: string
  readonly marker?: string
  readonly destination?: string
  readonly sourceTitle?: string
  readonly proposalRevision?: true
  readonly quoteDetails?: string | undefined
  readonly replacing?: boolean
  confirm(): Result
}

/** A plan edit always needs a preview. A starter can fill an empty draft immediately. */
export type PrepareDraft = (
  text: string, selection?: Selection, project?: PlaygroundProject,
) => Result | DraftPreview

/** @returns the only editable link for this Session, independent of the project shown in the sidebar. */
export function singleLinkedProject(projects: readonly PlaygroundProject[], sessionId: SessionId): PlaygroundProject | undefined {
  const linked = projects.filter(row => !row.archived && row.linkedSessionIds.includes(sessionId))
  return linked.length === 1 ? linked[0] : undefined
}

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

/** @returns the start of the plain context from a recalled message. Never splice inside a chip or quote. */
export function recalledContext(input: InputState & { readonly hasQuotes?: true }): number | undefined {
  if (input.occurrences.length || input.hasQuotes) return
  const target = parseProjectTarget(input.draft)
  if (target) return contextStart(input.draft, target)
}

function currentRecord(ctx: Context, selection: Selection): boolean {
  const { status, value } = ctx.resources.source(selection.address).getSnapshot()
  if (status !== 'live' || !value || typeof value !== 'object') return false
  if ('target' in selection) return selection.target.projectId === selection.projectId
    && matchesTarget(selection.target, value as EidolonTrainingSnapshot)
  if ('runId' in selection) {
    if (!('state' in value) || value.state !== 'ready') return false
    const snapshot = value as Extract<EidolonTrainingSnapshot, { state: 'ready' }>
    return matchesTarget(selection, snapshot) && snapshot.learning?.evaluation?.scoring === selection.scoring
  }
  if (!('plan' in value)) return false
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
 * @param defaultTarget - current implicit target, absent when the composer only supports explicit references.
 * @returns a local draft action that never replaces an existing document.
 */
export function draftFor(
  ctx: Context, sessionId: SessionId, connection: ConnectionGenerationState, defaultTarget?: () => PlaygroundProject | undefined,
): PrepareDraft {
  return (text, selection, project) => {
    try {
      const generation = connection.getSnapshot()
      const binding = currentBinding(ctx, sessionId)
      const input = binding?.ctx.get('conversation')?.input
      const quote = selection?.quote
      if (!generation || !binding || !input || (!project && !text.trim() && !quote)) return 'draftBlocked'
      const editor = input.for(binding.ctx)
      const cwd = binding.session.projections.faceOf('workingDirectory')
      const host = binding.session.projections.faceOf('workingDirectoryHost')
      const folder = cwd.getSnapshot()
      const machine = host.getSnapshot()
      const state = editor.state.getSnapshot()
      const { phase, draft, attachmentIds, draftRev } = state
      if (phase !== 'plain' || !editor.canInsertReferences()) return 'draftBlocked'
      const before = draftTarget(draft)
      const operation = selection && ('runId' in selection || 'target' in selection) && !quote
      if (operation && (!project || !text.trim() || parseProjectTarget(text) !== undefined)) return 'draftBlocked'
      if (operation && (artifactMention(draft) || proposalMention(draft) || ('hasQuotes' in state && state.hasQuotes))) return 'finishDiscussion'
      if (project && (!writable(ctx, sessionId, project) || (selection && selection.projectId !== project.projectId))) return 'draftBlocked'
      const sameTarget = () => {
        const implicit = defaultTarget?.()
        return !!project && !!implicit && projectReference(implicit) === projectReference(project)
      }
      const implicit = !!text && !quote && !before && sameTarget()
      const marker = !quote && !implicit && project && before !== projectReference(project) ? projectReference(project) : undefined
      // DSH counts each chip as one unit. A leading reference never crosses a file chip or a quote.
      const recalled = marker ? recalledContext(state) : undefined
      const end = recalled !== undefined ? draft.length : referenceLength(state)
      if (marker && before !== undefined && (!end || text)) return 'targetConflict'
      const prompt = [marker, quote, text].filter(Boolean).join('\n')
      const sourceTitle = quote && project && projectChip(project).label
      const summary = sourceTitle && selection?.quoteSummary
        ? { ...selection.quoteSummary, label: sourceTitle, title: sourceTitle } : undefined
      if (draft.includes(quote ?? prompt)) return 'duplicate'
      const preview = !!selection || (!!project && !implicit) || draft !== '' || attachmentIds.length > 0
      const confirm = (): Result => {
        try {
          if (connection.getSnapshot()?.id !== generation.id || currentBinding(ctx, sessionId) !== binding
            || cwd.getSnapshot() !== folder || host.getSnapshot() !== machine || binding.ctx.get('conversation')?.input !== input
            || !editor.canInsertReferences() || editor.state.getSnapshot().phase !== 'plain'
            || (operation && editor.state.getSnapshot().draftRev !== draftRev)
            || (selection && !currentRecord(ctx, selection))) return 'draftBlocked'
          const latest = editor.state.getSnapshot().draft
          if (project && (!writable(ctx, sessionId, project) || draftTarget(latest) !== before)) return 'draftBlocked'
          if (implicit && !sameTarget()) return 'draftBlocked'
          if (latest.includes(quote ?? prompt)) return 'duplicate'
          if (quote) {
            if (editor.state.getSnapshot().draftRev !== draftRev || !editor.insertQuote(quote, summary)) return 'draftBlocked'
            if (text && input.requestDraftInitialization(binding, { prompt: text, whenDraftExists: 'append' }) !== 'applied') return 'quoteOnly'
            if (!showConversation(ctx, sessionId)) editor.focus()
            return 'added'
          }
          if (marker && project) {
            if (editor.state.getSnapshot().draftRev !== draftRev) return 'draftBlocked'
            const inserted = editor.insertReference(projectChip(project), { start: recalled === undefined ? 0 : recalled + 2, end, draftRev })
            if (!inserted) return 'draftBlocked'
            if (text && input.requestDraftInitialization(binding, { prompt: text, whenDraftExists: 'append' }) !== 'applied') {
              return 'targetOnly'
            }
            if (!showConversation(ctx, sessionId)) editor.focus()
            return 'added'
          }
          const outcome = input.requestDraftInitialization(binding, { prompt, whenDraftExists: preview ? 'append' : 'keep' })
          if (outcome === 'applied') showConversation(ctx, sessionId)
          return outcome === 'applied' ? 'added' : 'draftBlocked'
        } catch (_releasedEditor) {
          return 'draftBlocked'
        }
      }
      if (marker && project) return { prompt: text, marker, confirm, destination: projectChip(project).label, replacing: end > 0 }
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
