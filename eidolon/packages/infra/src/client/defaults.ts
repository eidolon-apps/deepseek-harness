/** The visible draft owns a single-project default. The Host still receives an exact project revision. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InputState, SessionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { artifactMention, proposalMention } from '../shared/artifacts.ts'
import { projectReference } from '../shared/project-target.ts'
import { currentBinding } from './binding.ts'
import { currentDirectory } from './projects.ts'
import { draftTarget, singleLinkedProject } from './draft.ts'
import { NS } from './locales.ts'

// The separately published DSH release predates message context providers and atomic quote visibility.
type Draft = InputState & { readonly hasQuotes?: true }
type Submission = { readonly sessionId: SessionId; readonly signal: AbortSignal; readonly hasQuotes: boolean }
interface ContextHost {
  readonly messageContext?: {
    register(definition: { id: string; serialize(request: Submission): Promise<string> | undefined }): () => void
  }
}

/** Only an untouched composer follows a changing directory. A typed draft holds one revision or stays unbound. */
type Choice = 'empty' | 'discussion' | 'unbound' | { readonly reference: string }
interface DraftChoice extends ObservableSnapshot<Choice> {
  /** Exclude implicit project context until this message is accepted. */
  discuss(): void
}

/** @returns whether the editor is eligible for a single-project default. */
export function ordinaryDraft(input: Draft): boolean {
  return !input.hasQuotes && !artifactMention(input.draft) && !proposalMention(input.draft) && !input.claim && !input.draft.trimStart().startsWith('/') && draftTarget(input.draft) === undefined
}

function empty(input: Draft): boolean {
  return !input.draft && !input.attachmentIds.length
}

function choiceFor(editor: SessionInput, reference: () => string | undefined): DraftChoice {
  const state = editor.state
  let previous = state.getSnapshot()
  const store = createSnapshotStore<Choice>(empty(previous) ? 'empty' : 'unbound')
  let subscriptions = 0
  let unsubscribe: (() => void) | undefined
  const update = () => {
    const next = state.getSnapshot()
    const accepted = previous.phase === 'sending' && next.phase === 'plain' && empty(next)
    const removed = draftTarget(previous.draft) !== undefined && draftTarget(next.draft) === undefined
    previous = next
    const choice = store.getSnapshot()
    if (accepted) store.set('empty')
    else if (removed) store.set('discussion')
    else if (choice !== 'discussion') {
      if (empty(next)) store.set('empty')
      else if (!ordinaryDraft(next)) store.set('unbound')
      else if (choice === 'empty') {
        const ref = reference()
        store.set(ref ? { reference: ref } : 'unbound')
      }
    }
  }
  return {
    getSnapshot: store.getSnapshot,
    discuss: () => { store.set('discussion') },
    subscribe(listener) {
      if (!subscriptions++) {
        unsubscribe = state.subscribe(update)
        update()
      }
      const off = store.subscribe(listener)
      return () => {
        off()
        if (!--subscriptions) unsubscribe?.()
      }
    },
  }
}

/** The registering plugin owns these editor choices. Releasing a Session also releases its choice. */
export class ProjectDefaults {
  private readonly choices = new WeakMap<SessionInput, DraftChoice>()
  private readonly providers: ContextHost['messageContext']
  private readonly disabled = createSnapshotStore<Choice>('discussion')

  constructor(private readonly ctx: Context) {
    this.providers = (ctx.uiConversation as ContextHost).messageContext
  }

  /** @returns false on clients that only support explicit references. */
  get available(): boolean { return !!this.providers }

  /** @returns the lifetime disposer for the optional native composer registration. */
  register(): () => void {
    return this.providers?.register({
      id: 'eidolon-project', serialize: request => this.serialize(request),
    }) ?? (() => {})
  }

  private single(sessionId: SessionId) {
    const directory = currentDirectory(this.ctx, sessionId)
    if (directory) return singleLinkedProject(directory.projects, sessionId)
  }

  /** @returns dock controls tied to the editor retained by this Session. */
  dock(sessionId: SessionId): { hooks: { projectChoice: ObservableSnapshot<Choice> }; discuss: () => void } {
    const binding = this.ctx.sessions.binding(sessionId)
    const editor = binding?.ctx.get('conversation')?.input.for(binding.ctx)
    if (!editor || !this.available) return { hooks: { projectChoice: this.disabled }, discuss: () => {} }
    let choice = this.choices.get(editor)
    if (!choice) {
      choice = choiceFor(editor, () => {
        const project = this.single(sessionId)
        return project && projectReference(project)
      })
      this.choices.set(editor, choice)
    }
    return { hooks: { projectChoice: choice }, discuss: choice.discuss }
  }

  /** @returns the implicit target for a correction, only while the same draft remains eligible. */
  target(sessionId: SessionId) {
    const binding = currentBinding(this.ctx, sessionId)
    const editor = binding?.ctx.get('conversation')?.input.for(binding.ctx)
    if (!editor || !ordinaryDraft(editor.state.getSnapshot())) return
    const choice = this.choices.get(editor)?.getSnapshot()
    if (!choice || choice === 'discussion' || choice === 'unbound') return
    const project = this.single(sessionId)
    if (project && (choice === 'empty' || choice.reference === projectReference(project))) return project
  }

  private serialize({ sessionId, signal, hasQuotes }: Submission): Promise<string> | undefined {
    if (hasQuotes) return
    const binding = currentBinding(this.ctx, sessionId)
    const editor = binding?.ctx.get('conversation')?.input.for(binding.ctx)
    if (!editor || !ordinaryDraft(editor.state.getSnapshot())) return
    const choice = this.choices.get(editor)?.getSnapshot()
    if (typeof choice !== 'object') return
    const t = this.ctx.locale.bind(NS)
    const expired = () => new Error(t('targetExpired'))
    const context = t('projectContext')
    if (!this.target(sessionId)) throw expired()
    return this.ctx.remote.eidolonTraining.projects({ sessionId }, signal).then(result => {
      if (signal.aborted || !result.ok || result.value.state !== 'ready'
        || binding !== currentBinding(this.ctx, sessionId) || !this.target(sessionId)) throw expired()
      const project = singleLinkedProject(result.value.projects, sessionId)
      if (!project || projectReference(project) !== choice.reference) throw expired()
      return context + '\n' + choice.reference
    })
  }
}
