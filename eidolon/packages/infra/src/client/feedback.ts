/** Recheck selected records before appending a self-test question to a Session draft. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ResourceOpenContext, ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@eidolon-apps/dsh-infra/remote'
import { artifactMention, type ArtifactOccurrence } from '../shared/artifacts.ts'
import type { EidolonTrainingErrorRow, EidolonTrainingErrors, EidolonTrainingErrorsInput, EidolonTrainingTarget, PlaygroundProject } from '../shared/training.ts'
import { isProjectId, parseProjectTarget } from '../shared/project-target.ts'
import { errorChip, excerptDraft, PAGE_SIZE, verifySelection } from './ErrorReference.ts'
import { NS } from './locales.ts'
import { currentBinding, showConversation } from './binding.ts'
import { writable } from './projects.ts'
import { readTarget, targetKey } from './target.ts'

export type RunTarget = EidolonTrainingTarget & { readonly runId: string; readonly commitId?: string }
/** The panel has already checked the version against the owner-visible board. */
export interface ErrorOrigin { occurrence: ArtifactOccurrence; project: PlaygroundProject; kind: 'evaluation' | 'run'; runEnd?: string; row?: MarkedRow }
export type DraftResult = 'added' | 'duplicate' | 'blocked' | 'mismatch' | 'forbidden' | 'failed' | 'errorsFailed'
  | 'errorDuplicate' | 'excerptUnavailable' | 'quoteOnly' | 'feedbackNeedsProject' | 'feedbackOtherProject' | 'targetExpired'
/** Stable page position carried in a reference without copying any source material. */
export interface MarkedRow { readonly row: number; readonly offset: number }
export interface FeedbackDraft {
  readonly target: RunTarget
  readonly recordAddress: string
  readonly offset: number
  readonly selected: readonly MarkedRow[]
  readonly prompt: string
  readonly origin?: ErrorOrigin
  readonly examples?: readonly EidolonTrainingErrorRow[]
}
export type AppendFeedback = (draft: FeedbackDraft) => Promise<DraftResult>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-training-errors': EidolonTrainingErrors
  }
}

const PREFIX = 'dsh-resource://eidolon-training-errors/session/'

/** @returns the address of an explicitly opened page, without row text, labels or user feedback. */
export function errorsAddress(sessionId: SessionId, target: RunTarget, offset: number): string {
  return PREFIX + encodeURIComponent(sessionId) + '/' + targetKey(target) + '/' + offset + (target.commitId ? '/' + target.commitId : '')
}

function parsePage(address: string): EidolonTrainingErrorsInput | undefined {
  if (!address.startsWith(PREFIX)) return
  const [session, projectId, version, runId, position, commitId, extra] = address.slice(PREFIX.length).split('/')
  if (!session || !position || extra !== undefined || !/^(?:0|[1-9]\d*)$/u.test(position)) return
  const offset = Number(position)
  const target = readTarget({ projectId, version: Number(version), runId })
  if (commitId !== undefined && (!isProjectId(commitId) || !projectId || !isProjectId(projectId))) return
  if (!target?.runId || !Number.isSafeInteger(offset)) return
  try {
    const sessionId = decodeURIComponent(session) as SessionId
    return { sessionId, ...target, runId: target.runId, offset, ...commitId && { commitId } }
  } catch (_invalidEncoding) {
    return
  }
}

/** One temporary self-test page, discarded by the registry when the last visible reader releases it. */
export class ErrorPages implements ResourceProvider<'eidolon-training-errors'> {
  readonly protocol = 'eidolon-training-errors'
  private readonly updates = new EventTarget()

  constructor(private readonly remote: Pick<Context['remote']['eidolonTraining'], 'selfTestErrors'>) {}

  /** Retry a failed read only at the user's request. */
  retry(address: string): void {
    this.updates.dispatchEvent(new Event(address))
  }

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<EidolonTrainingErrors>> {
    const input = parsePage(address)
    if (!input) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    while (!signal.aborted) {
      const wake = Promise.withResolvers<void>()
      const retry = () => { wake.resolve() }
      this.updates.addEventListener(address, retry)
      signal.addEventListener('abort', retry)
      try {
        const result = await this.read(input, signal)
        if (signal.aborted) return
        yield result
        if (result.ok && result.value.state === 'ready') return
        await wake.promise
      } finally {
        this.updates.removeEventListener(address, retry)
        signal.removeEventListener('abort', retry)
      }
    }
  }

  private async read(input: EidolonTrainingErrorsInput, signal: AbortSignal): Promise<RemoteResult<EidolonTrainingErrors>> {
    try {
      const result = await this.remote.selfTestErrors(input, signal)
      if (!result.ok && result.error.code === 'remote-access/denied') return { ok: true, value: { state: 'forbidden' } }
      return result
    } catch (_unmountedRemote) {
      return { ok: true, value: { state: 'unavailable' } }
    }
  }
}

/**
 * Recheck the same Host, Session generation, project and displayed page immediately before a local append.
 * The draft command works without a mounted editor, imports any saved draft and preserves references.
 * @param ctx - client registration scope.
 * @param sessionId - Session that owns the draft.
 * @param connection - active Host generation.
 * @param defaultTarget - live selection for an unmarked draft, when the composer supports automatic selection.
 * @returns an action specific to this tab's Session, with no sending capability.
 */
export function feedbackFor(ctx: Context, sessionId: SessionId, connection: ConnectionGenerationState,
  defaultTarget?: () => PlaygroundProject | undefined): AppendFeedback {
  return async ({ target, offset, recordAddress, selected, prompt, origin, examples }) => {
    try {
      const generation = connection.getSnapshot()
      const binding = currentBinding(ctx, sessionId)
      const input = binding?.ctx.get('conversation')?.input
      if (!generation || !binding || !input || !prompt.trim() || !selected.length) return 'blocked'
      const editor = input.for(binding.ctx)
      const { draft, draftRev } = editor.state.getSnapshot()
      const marker = parseProjectTarget(draft)
      if (marker === null || parseProjectTarget(prompt) !== undefined) return 'feedbackOtherProject'
      const project = marker ? { projectId: marker.id, revision: marker.revision } : defaultTarget?.()
      if (!origin && !project && isProjectId(target.projectId)) return 'feedbackNeedsProject'
      if (!origin && project && project.projectId !== target.projectId) return 'feedbackOtherProject'
      if (project && !writable(ctx, sessionId, project)) return 'targetExpired'
      if (origin) {
        const { occurrence, kind } = origin
        if ((origin.runEnd ?? occurrence.commitId) !== target.commitId || (kind === 'evaluation' ? !!occurrence.assessment : !origin.runEnd)
          || !occurrence.kinds.includes(kind)
          || origin.project.projectId !== target.projectId || targetKey(occurrence.target) !== targetKey(target)
          || selected.length > PAGE_SIZE || new Set(selected.map(item => item.row)).size !== selected.length) return 'mismatch'
        if (artifactMention(draft) || artifactMention(prompt)) return 'errorDuplicate'
      }
      const page = ctx.resources.source(errorsAddress(sessionId, target, offset))
      const held = page.getSnapshot()
      const record = ctx.resources.source(recordAddress)
      const cwd = binding.session.projections.faceOf('workingDirectory')
      const directory = cwd.getSnapshot()
      const host = binding.session.projections.faceOf('workingDirectoryHost')
      const machine = host.getSnapshot()
      const current = () => connection.getSnapshot()?.id === generation.id && currentBinding(ctx, sessionId) === binding
        && page.getSnapshot() === held && held.status === 'live' && record.getSnapshot().status === 'live'
        && cwd.getSnapshot() === directory && host.getSnapshot() === machine && (!origin || writable(ctx, sessionId, origin.project))
        && binding.ctx.get('conversation')?.input === input
        && editor.state.getSnapshot().draftRev === draftRev && editor.state.getSnapshot().phase === 'plain'
        && (!!marker || defaultTarget?.()?.projectId === project?.projectId)
        && editor.canInsertReferences() && (!project || writable(ctx, sessionId, project))
      const verified = await verifySelection(ctx, sessionId, target, selected, current)
      if (typeof verified === 'string') return verified
      if (!current()) return 'blocked'
      if (origin) {
        const t = ctx.locale.bind(NS)
        const { kind } = origin
        const preview = errorChip(t, origin.occurrence, selected, examples && verified, kind)
        if (parseProjectTarget(preview.ref) !== undefined || !artifactMention(preview.ref)
          || preview.ref !== errorChip(t, origin.occurrence, selected, examples, kind).ref) return 'mismatch'
        const source = kind === 'evaluation' ? origin.occurrence.commitId : origin.runEnd!
        const chip = examples ? await excerptDraft(sessionId, source, preview,
          errorChip(t, origin.occurrence, selected, undefined, kind), t) : preview
        if (!chip) return 'excerptUnavailable'
        if (!current() || !editor.addReferences([chip])) return 'blocked'
        if (input.requestDraftInitialization(binding, { prompt, whenDraftExists: 'append' }) !== 'applied') return 'quoteOnly'
        if (!showConversation(ctx, sessionId)) editor.focus()
        return 'added'
      }
      if (draft.includes(prompt)) return 'duplicate'
      const outcome = input.requestDraftInitialization(binding, { prompt, whenDraftExists: 'append' })
      if (outcome === 'applied') showConversation(ctx, sessionId)
      return outcome === 'applied' ? 'added' : 'blocked'
    } catch (_unavailable) {
      return 'failed'
    }
  }
}
