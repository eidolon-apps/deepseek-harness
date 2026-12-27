/** One window’s last applied preferences belong to an exact DSH composer revision. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ConnectionGeneration, ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Exploration } from '../shared/exploration.ts'
import { currentBinding } from './binding.ts'
import type { PrepareDraft } from './draft.ts'

interface Applied {
  readonly generation: ConnectionGeneration['id']
  readonly revision: number
  readonly choices: Exploration
}

/** A preview is valid only until the composer changes or the retained session is released. */
export interface ExplorationEdit {
  readonly previous: Exploration
  append(choices: Exploration, text: string, prepareDraft: PrepareDraft): ReturnType<PrepareDraft>
}

/** The editor resolver is injected into the hero and sidebar of the same window. */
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
    const current = () => this.connection.getSnapshot()?.id === generation.id
      && currentBinding(this.ctx, sessionId) === binding
      && binding.ctx.get('conversation')?.input.for(binding.ctx) === editor
      && editor.state.getSnapshot().draftRev === state.draftRev
      && editor.state.getSnapshot().phase === 'plain'
    return {
      previous: this.applied.get(editor)?.choices ?? {},
      append: (choices, text, prepareDraft) => {
        if (!current()) return 'draftBlocked'
        const accept = (result: Extract<ReturnType<PrepareDraft>, string>) => {
          if (result === 'added') {
            const revision = editor.state.getSnapshot().draftRev
            this.applied.set(editor, { generation: generation.id, revision, choices })
          }
          return result
        }
        const outcome = prepareDraft(text)
        if (typeof outcome === 'string') return accept(outcome)
        return {
          ...outcome,
          confirm: () => {
            if (!current()) return 'draftBlocked'
            return accept(outcome.confirm())
          },
        }
      },
    }
  }
}
