/** Prepare local edits in the current retained Session. Draft actions have no submit or model-selection capability. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonPlan, EidolonTrainingSnapshot, EidolonTrainingTarget } from '../shared/training.ts'
import { artifactMention, artifactReference, proposalMention } from '../shared/artifacts.ts'
import { currentBinding, showConversation } from './binding.ts'
import { NS } from './locales.ts'
import { researchChip } from './ResearchReference.ts'
import { matchesSelection, matchesTarget } from './target.ts'

type Result = 'added' | 'duplicate' | 'draftBlocked' | 'quoteOnly' | 'finishDiscussion' | 'approvalInChat'
  | 'forbidden' | 'unavailable' | 'recordWithoutMessage'
type Selection = {
  address: string
  ownerId: EidolonPlan['ownerId']
  research?: true
  requestExecution?: true
  quoteSummary?: { body: string; label?: string; detail?: string }
  /** Aggregate figures for the confirmation dialog only. */
  reportSummary?: string
} & (
  | { revision: number; quote?: string }
  | { target: EidolonTrainingTarget; attempt?: string; delivery?: true; quote?: string; compare?: { address: string; target: EidolonTrainingTarget; attempt?: string; delivery?: true } }
  | { quote?: string; runId: string; version: number; scoring: string | undefined }
)
interface DraftPreview {
  readonly prompt: string
  /** Full display label for a removable research reference, separate from its editable request. */
  readonly reference?: string
  readonly reportSummary?: string | undefined
  readonly sourceTitle?: string
  readonly proposalRevision?: true
  /** A selected score needs its original published result before confirmation. */
  resolveReport?(signal: AbortSignal): Promise<ReturnType<PrepareDraft>>
  confirm(): Result
}

/** A plan edit always needs a preview. A starter can fill an empty draft immediately. */
export interface PrepareDraft {
  (text: string, selection?: Selection): Result | DraftPreview
  /** Execution controls follow the current Session's native approval, including decisions made in another view. */
  readonly approval?: {
    getSnapshot(): boolean
    subscribe(listener: () => void): () => void
  }
}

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
      && (!selection.reportSummary || !!snapshot.selected?.acceptance)
  }
  if (!('plan' in value)) return false
  const { plan } = value
  return !!plan && typeof plan === 'object'
    && 'ownerId' in plan && plan.ownerId === selection.ownerId
    && 'revision' in plan && plan.revision === selection.revision
}

async function publishedReport(
  ctx: Context, selection: Extract<Selection, { runId: string }>, signal: AbortSignal, current: () => boolean,
) {
  const { ownerId: sessionId, runId, version, scoring } = selection
  let beforeSeq: number | undefined
  let run: string | undefined
  while (current()) {
    const result = await ctx.remote.eidolonBoard.artifacts({ sessionId, ...beforeSeq !== undefined && { beforeSeq } }, signal)
    if (!current()) return 'draftBlocked'
    if (!result.ok) return result.error.code === 'remote-access/denied' ? 'forbidden' : 'unavailable'
    if (result.value.state !== 'ready') return result.value.state === 'forbidden' ? 'forbidden' : 'unavailable'
    const { page } = result.value
    for (const entry of page.entries) {
      const { target } = entry
      if (entry.citation || target.ownerId !== sessionId || target.version !== version || target.runId !== runId
        || (entry.assessment === 'independent') !== (scoring !== undefined)) continue
      if (entry.kinds.includes('evaluation')) return { quote: artifactReference(entry, 'evaluation') }
      // A run can finish before a separate status query publishes its scores.
      if (scoring === undefined && entry.kinds.includes('run')) run ??= artifactReference(entry, 'run')
    }
    if (page.beforeSeq === undefined) return run ? { quote: run } : 'recordWithoutMessage'
    if (beforeSeq !== undefined && page.beforeSeq >= beforeSeq) return 'unavailable'
    beforeSeq = page.beforeSeq
  }
  return 'draftBlocked'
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
  const approval = {
    getSnapshot: () => ctx.uiSession.pendingInteractions.getSnapshot().get(sessionId)?.kind === 'approval',
    subscribe: (listener: () => void) => ctx.uiSession.pendingInteractions.subscribe(listener),
  }
  const prepare: PrepareDraft = (text, selection) => {
    try {
      const generation = connection.getSnapshot()
      const binding = currentBinding(ctx, sessionId)
      const input = binding?.ctx.get('conversation')?.input
      const quote = selection?.quote
      const report = selection?.research && 'runId' in selection && !quote ? selection : undefined
      if (!generation || !binding || !input || (!text.trim() && !quote && !report)) return 'draftBlocked'
      const approvalOpen = () => selection?.requestExecution && approval.getSnapshot()
      if (approvalOpen()) return 'approvalInChat'
      const editor = input.for(binding.ctx)
      const cwd = binding.session.projections.faceOf('workingDirectory')
      const host = binding.session.projections.faceOf('workingDirectoryHost')
      const folder = cwd.getSnapshot()
      const machine = host.getSnapshot()
      const state = editor.state.getSnapshot()
      const { phase, draft, attachmentIds, draftRev } = state
      if (phase !== 'plain' || !editor.canInsertReferences()) return 'draftBlocked'
      if (selection && selection.ownerId !== sessionId) return 'draftBlocked'
      const current = () => connection.getSnapshot()?.id === generation.id && currentBinding(ctx, sessionId) === binding
        && cwd.getSnapshot() === folder && host.getSnapshot() === machine && binding.ctx.get('conversation')?.input === input
        && editor.canInsertReferences() && (!selection || currentRecord(ctx, selection))
      const unchanged = (latest: typeof state) => latest.draftRev === draftRev && latest.attachmentIds.length === attachmentIds.length
        && attachmentIds.every((id, index) => latest.attachmentIds[index] === id)
      if (report) return {
        prompt: text, confirm: () => 'draftBlocked',
        async resolveReport(signal) {
          try {
            const active = () => !signal.aborted && current() && unchanged(editor.state.getSnapshot())
            const found = await publishedReport(ctx, report, signal, active)
            if (typeof found === 'string') return found
            return active() ? prepare(text, { ...report, ...found }) : 'draftBlocked'
          } catch (_unavailableRecord) {
            return 'unavailable'
          }
        },
      }
      const operation = selection && ('runId' in selection || 'target' in selection) && !quote
      if (operation && (!text.trim())) return 'draftBlocked'
      if (operation && (artifactMention(draft) || proposalMention(draft) || ('hasQuotes' in state && state.hasQuotes))) return 'finishDiscussion'
      // Receipt actions also supply a readable description after the marker. Only the marker can be revalidated.
      const display = selection?.quoteSummary
      const receipt = quote && !selection?.research ? artifactMention(quote) : undefined
      const token = selection?.research ? quote : receipt?.start === 0 ? receipt.token : undefined
      if (quote && !token) return 'draftBlocked'
      const run = receipt && selection && 'target' in selection && selection.target.runId
      const suffix = run && ' · ' + run
      const label = suffix && display?.body.endsWith(suffix) ? display.body.slice(0, -suffix.length) : display?.body
      const reference = token ? researchChip(sessionId, token, label || ctx.locale.bind(NS)('researchPins')) : undefined
      const alreadyAdded = (snapshot: typeof state) => reference
        ? snapshot.occurrences.some(row => row.source === reference.source && row.ref === reference.ref)
        : snapshot.draft.includes(text)
      if (alreadyAdded(state)) return 'duplicate'
      const preview = !!selection || draft !== '' || attachmentIds.length > 0
      const confirm = (): Result => {
        try {
          if (!current()) return 'draftBlocked'
          if (approvalOpen()) return 'approvalInChat'
          const latest = editor.state.getSnapshot()
          if (latest.phase !== 'plain') return 'draftBlocked'
          if ((operation || quote) && !unchanged(latest)) return 'draftBlocked'
          if (alreadyAdded(latest)) return 'duplicate'
          if (reference) {
            if (!editor.addReferences([reference])) return 'draftBlocked'
            if (text && input.requestDraftInitialization(binding, { prompt: text, whenDraftExists: 'append' }) !== 'applied') return 'quoteOnly'
            if (!showConversation(ctx, sessionId)) editor.focus()
            return 'added'
          }
          const outcome = input.requestDraftInitialization(binding, { prompt: text, whenDraftExists: preview ? 'append' : 'keep' })
          if (outcome === 'applied' && !showConversation(ctx, sessionId)) editor.focus()
          return outcome === 'applied' ? 'added' : 'draftBlocked'
        } catch (_releasedEditor) {
          return 'draftBlocked'
        }
      }
      if (reference) return { prompt: text, reference: reference.label, reportSummary: receipt ? display?.detail : selection?.reportSummary, confirm }
      if (preview) return { prompt: text, confirm }
      return confirm()
    } catch (_releasedSession) {
      return 'draftBlocked'
    }
  }
  return Object.assign(prepare, { approval })
}
