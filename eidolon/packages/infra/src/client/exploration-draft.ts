/** One window’s last applied preferences belong to an exact DSH composer revision. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ConnectionGeneration, ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { InputState, SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { AppliedExample } from './ExplorationExamples.tsx'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ArtifactCitation } from '../shared/artifacts.ts'
import type { BoardSnapshot, ExplorationPreview, ExplorationResult, ProposalInput, ProposalResult, SavedProposal } from '../shared/board.ts'
import { boardAddress, openProposal } from './canvas.ts'
import type { NS } from './locales.ts'
import { proposalPrompt, proposalChip } from './ProposalReference.ts'
import type { Exploration } from '../shared/exploration.ts'
import { currentBinding, showConversation } from './binding.ts'
import type { PrepareDraft } from './draft.ts'

interface Applied {
  readonly generation: ConnectionGeneration['id']
  readonly revision: number
  readonly choices: Exploration
  readonly attachments: InputState['attachmentIds']
  readonly example: AppliedExample | undefined
}

/** Session-bound commands. Only an explicit save writes a version. */
export interface ProposalEditor {
  preview(input: Omit<ExplorationPreview, 'sessionId'>, signal: AbortSignal): Promise<ExplorationResult>
  save(input: Omit<ProposalInput, 'sessionId'>, signal: AbortSignal): Promise<ProposalResult>
  open(version: SavedProposal, citation?: ArtifactCitation): void
  cite(t: PropsLocale<typeof NS>['t'], version: SavedProposal, revise?: boolean): ReturnType<PrepareDraft>
}

/** A preview expires when the composer, attachments, connection or retained Session changes. */
export interface ExplorationEdit {
  readonly previous: Exploration
  readonly applied?: AppliedExample
  readonly proposal?: ProposalEditor
  append(choices: Exploration, text: string, prepareDraft: PrepareDraft, example?: AppliedExample): ReturnType<PrepareDraft>
}

/** The editor resolver is injected into the chat and sidebar of the same window. */
export interface ExplorationAction {
  beginExploration(): ExplorationEdit | undefined
}

/** Owned by the plugin registration. Discarding an editor releases its choices without subscriptions. */
export class ExplorationDrafts {
  private readonly applied = new WeakMap<SessionInput, Applied>()

  constructor(private readonly ctx: Context, private readonly connection: ConnectionGenerationState) {}

  /**
   * @param sessionId - main session whose draft the user intends to edit.
   * @returns a revision-bound edit, absent when the composer is not ready.
   */
  open(sessionId: SessionId): ExplorationEdit | undefined {
    const binding = currentBinding(this.ctx, sessionId)
    const editor = binding?.ctx.get('conversation')?.input.for(binding.ctx)
    const generation = this.connection.getSnapshot()
    if (!editor || !binding || !generation) return
    const state = editor.state.getSnapshot()
    if (state.phase !== 'plain') return
    const last = this.applied.get(editor)
    if (last && (last.generation !== generation.id || last.revision !== state.draftRev || !state.draft)) {
      this.applied.delete(editor)
    }
    const applied = this.applied.get(editor)
    const example = applied?.attachments === state.attachmentIds ? applied.example : undefined
    const current = () => this.connection.getSnapshot()?.id === generation.id
      && currentBinding(this.ctx, sessionId) === binding
      && binding.ctx.get('conversation')?.input.for(binding.ctx) === editor
      && editor.state.getSnapshot().draftRev === state.draftRev
      && editor.state.getSnapshot().attachmentIds === state.attachmentIds
      && editor.state.getSnapshot().phase === 'plain'
    const remote = this.ctx.remote.eidolonBoard
    async function request<T extends ExplorationResult | ProposalResult>(signal: AbortSignal, call: () => Promise<RemoteResult<T>>) {
      if (signal.aborted || !current()) return { state: 'mismatch' } as const
      try {
        const response = await call()
        if (signal.aborted || !current()) return { state: 'mismatch' } as const
        if (response.ok) return response.value
        if (response.error.code === 'remote-access/denied') return { state: 'forbidden' } as const
      } catch (_released) {
        // An interrupted save can be retried using the original operation id.
      }
      return { state: 'unavailable' } as const
    }
    const visible = (version: SavedProposal) => {
      const { status, value } = this.ctx.resources.source(boardAddress(sessionId)).getSnapshot()
      if (status !== 'live' || !value || typeof value !== 'object' || !('versions' in value)) return false
      const board = value as Extract<BoardSnapshot, { state: 'ready' }>
      return board.versions.some(row => row.versionId === version.versionId)
    }
    const proposal: ProposalEditor = {
      preview: (input, signal) => request(signal, () => remote.preview({ ...input, sessionId }, signal)),
      save: (input, signal) => request(signal, () => remote.saveProposal({ ...input, sessionId }, signal)),
      open: (version, citation) => {
        if (current()) openProposal(this.ctx, sessionId, version.versionId, citation)
      },
      cite: (t, version, revise = false) => {
        const chip = proposalChip(t, version, revise)
        if (!current() || !visible(version) || !editor.canInsertReferences()) return 'draftBlocked'
        if (state.draft.includes(chip.ref)) return 'duplicate'
        if (state.occurrences.some(row => row.source === chip.source)) return 'draftBlocked'
        return {
          sourceTitle: chip.label, prompt: proposalPrompt(t, version, revise), ...revise && { proposalRevision: true },
          confirm: () => {
            if (!current() || !visible(version) || !editor.addReferences([chip])) return 'draftBlocked'
            if (!showConversation(this.ctx, sessionId)) editor.focus()
            return 'added'
          },
        }
      },
    }
    return {
      ...remote ? { proposal } : {},
      previous: applied?.choices ?? {},
      ...example && { applied: example },
      append: (choices, text, prepareDraft, next) => {
        if (!current()) return 'draftBlocked'
        const accept = (result: Extract<ReturnType<PrepareDraft>, string>) => {
          if (result === 'added') {
            const { draftRev, attachmentIds } = editor.state.getSnapshot()
            this.applied.set(editor, { generation: generation.id, revision: draftRev, choices, attachments: attachmentIds, example: next })
          }
          return result
        }
        const outcome = example && text === next?.question
          ? prepareDraft(text, undefined, { draftRev: state.draftRev, attachmentIds: state.attachmentIds, previousExample: example.question })
          : prepareDraft(text)
        if (typeof outcome === 'string') return accept(outcome)
        const guard = (confirm: typeof outcome.confirm) => () => current() ? accept(confirm()) : 'draftBlocked' as const
        return {
          ...outcome,
          confirm: guard(outcome.confirm),
          ...outcome.replace && { replace: { ...outcome.replace, confirm: guard(outcome.replace.confirm) } },
        }
      },
    }
  }
}
