/** Workspace project directory and version reads owned by the DSH resource registry. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ResourceOpenContext, ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  LegacyPreview, LegacySelection, PlaygroundHistory, PlaygroundManagement, PlaygroundProject, PlaygroundProjects, ReviewExamples, ReviewExamplesInput,
} from '../shared/training.ts'
import { currentBinding } from './binding.ts'
import { isProjectId } from '../shared/project-target.ts'

type Remote = Context['remote']['eidolonTraining']
type Directory = PlaygroundProjects | { state: 'disconnected' }
const PREFIX = 'dsh-resource://eidolon-projects/session/'
const HISTORY = 'dsh-resource://eidolon-history/session/'
const REVIEW = 'dsh-resource://eidolon-review/session/'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-projects': Directory
    'eidolon-history': PlaygroundHistory
    'eidolon-review': ReviewExamples
  }
}

/** @returns the shared directory address for a Session, also used by its editor. */
export function directoryAddress(sessionId: SessionId): string {
  return PREFIX + encodeURIComponent(sessionId)
}

/** @returns the immutable cache key for a revision's version list. */
export function historyAddress(sessionId: SessionId, project: PlaygroundProject): string {
  return HISTORY + encodeURIComponent(sessionId) + '/' + project.projectId + '/' + project.revision
}

function decodeSession(encoded: string | undefined): SessionId | undefined {
  if (!encoded || /[/?#]/u.test(encoded)) return
  try { return decodeURIComponent(encoded) as SessionId } catch (_invalidEncoding) { return }
}

/** @param target - a published brief and the revision that authorizes reading it.
 * @returns identifiers only. No excerpts or file paths enter the address.
 */
export function reviewAddress(target: ReviewExamplesInput): string {
  return REVIEW + encodeURIComponent(target.sessionId) + '/' + target.projectId + '/' + target.revision + '/' + target.version
}

/** One transient sample. The registry releases it with the last visible owner. */
export class ReviewSamples implements ResourceProvider<'eidolon-review'> {
  readonly protocol = 'eidolon-review'

  constructor(private readonly remote: Pick<Remote, 'reviewExamples'>) {}

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<ReviewExamples>> {
    if (signal.aborted) return
    const [encoded, projectId, revision, version, extra] = address.slice(REVIEW.length).split('/')
    const sessionId = decodeSession(encoded)
    if (!address.startsWith(REVIEW) || !sessionId || !projectId || !isProjectId(projectId) || extra !== undefined
      || !revision || !version || ![revision, version].every(value => /^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value)))) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    try {
      const result = await this.remote.reviewExamples({ sessionId, projectId, revision: Number(revision), version: Number(version) }, signal)
      if (!signal.aborted) yield result
    } catch (_releasedRemote) {
      if (!signal.aborted) yield { ok: true, value: { state: 'unavailable' } }
    }
  }
}

/** A historical menu holds a single read until it closes or the revision changes. */
export class ProjectHistory implements ResourceProvider<'eidolon-history'> {
  readonly protocol = 'eidolon-history'

  constructor(private readonly remote: Pick<Remote, 'history'>) {}

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<PlaygroundHistory>> {
    if (signal.aborted) return
    const [encoded, projectId, revision, extra] = address.slice(HISTORY.length).split('/')
    const sessionId = decodeSession(encoded)
    if (!address.startsWith(HISTORY) || !sessionId || !projectId || !isProjectId(projectId)
      || !revision || !/^[1-9]\d*$/u.test(revision) || extra !== undefined) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    try {
      const frame = await this.remote.history({ sessionId, projectId }, signal)
      if (!signal.aborted) yield frame
    } catch (_releasedRemote) {
      if (!signal.aborted) yield { ok: true, value: { state: 'unavailable' } }
    }
  }
}

/** A generation change drops the old Session view before subscribing to the next Host. */
export class SessionFeed<T extends { state: string }> {
  private readonly retries = new EventTarget()

  constructor(
    private readonly prefix: string, private readonly connection: ConnectionGenerationState,
    private readonly follow: (sessionId: SessionId, signal: AbortSignal) => AsyncIterable<T>,
  ) {}

  /** @param sessionId - Session whose stream needs a fresh baseline. */
  refresh(sessionId: SessionId): void {
    this.retries.dispatchEvent(new Event(this.prefix + encodeURIComponent(sessionId)))
  }

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<T | { state: 'disconnected' } | { state: 'unavailable' }>> {
    if (signal.aborted) return
    const sessionId = address.startsWith(this.prefix) && decodeSession(address.slice(this.prefix.length))
    if (!sessionId) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    let request = new AbortController()
    const reset = () => { request.abort() }
    const unsubscribe = this.connection.subscribe(reset)
    this.retries.addEventListener(address, reset)
    try {
      let generation = this.connection.getSnapshot()?.id
      while (!signal.aborted) {
        request = new AbortController()
        const reading = AbortSignal.any([request.signal, signal])
        const wake = new Promise<void>(resolve => { reading.addEventListener('abort', () => { resolve() }, { once: true }) })
        const active = this.connection.getSnapshot()
        if (!active || (generation !== undefined && generation !== active.id)) {
          yield { ok: true, value: { state: 'disconnected' } }
        }
        generation = active?.id
        if (active && !reading.aborted) {
          let endedWithFailure = false
          try {
            for await (const frame of this.follow(sessionId, reading)) {
              if (reading.aborted) break
              endedWithFailure = frame.state !== 'ready'
              yield { ok: true, value: frame }
            }
            if (!endedWithFailure && !reading.aborted) yield { ok: true, value: { state: 'unavailable' } }
          } catch (_releasedRemote) {
            if (!reading.aborted) yield { ok: true, value: { state: 'unavailable' } }
          }
        }
        await wake
      }
    } finally {
      reset()
      unsubscribe()
      this.retries.removeEventListener(address, reset)
    }
  }
}

/** A single subscription serves the project browser and the composer. */
export class ProjectDirectory extends SessionFeed<PlaygroundProjects> implements ResourceProvider<'eidolon-projects'> {
  readonly protocol = 'eidolon-projects'

  constructor(remote: Pick<Remote, 'followProjects'>, connection: ConnectionGenerationState) {
    super(PREFIX, connection, (sessionId, signal) => remote.followProjects({ sessionId }, signal))
  }
}

/** A directory always comes from the Session-bound resource, never a user-supplied path. */
export type WorkspaceDirectory = Extract<PlaygroundProjects, { state: 'ready' }>

/** @returns the live, authorized directory, or nothing after release or a failed read. */
export function currentDirectory(ctx: Context, sessionId: SessionId): WorkspaceDirectory | undefined {
  const { status, value } = ctx.resources.source(directoryAddress(sessionId)).getSnapshot()
  if (status === 'live' && value && typeof value === 'object' && 'projects' in value) return value as WorkspaceDirectory
}

/** @param ctx - active directory scope. @param sessionId - editor owning this request.
 * @param projectId - referenced project. @returns a live, non-archived link in this Session.
 */
export function currentLink(ctx: Context, sessionId: SessionId, projectId: PlaygroundProject['projectId']) {
  return currentDirectory(ctx, sessionId)?.projects.find(row => row.projectId === projectId
    && !row.archived && row.linkedSessionIds.includes(sessionId))
}

/** @returns whether the chat may still use this exact project revision for the current message. */
export function writable(ctx: Context, sessionId: SessionId, project: Pick<PlaygroundProject, 'projectId' | 'revision'>): boolean {
  return currentLink(ctx, sessionId, project.projectId)?.revision === project.revision
}

/** Only confirmed changes and explicit Session navigation leave the project browser. */
export interface ProjectActions {
  legacyProject(input: LegacySelection, signal: AbortSignal): Promise<LegacyPreview>
  manageProject(input: PlaygroundManagement, signal: AbortSignal): Promise<PlaygroundProjects>
  openSession(session: SessionId, project: PlaygroundProject): void
  startSession(project: PlaygroundProject, signal: AbortSignal): Promise<'opened' | 'sessionFailed' | 'linkFailed'>
  refreshProjects(): void
}

/**
 * @param ctx - registered client services.
 * @param sessionId - retained Session for the current sidebar.
 * @param directory - shared project subscription.
 * @returns Session-scoped actions that cannot submit prompts or replace a draft.
 */
export function projectsFor(ctx: Context, sessionId: SessionId, directory: ProjectDirectory): ProjectActions {
  const current = () => currentBinding(ctx, sessionId) && currentDirectory(ctx, sessionId)
  const refreshProjects = () => { directory.refresh(sessionId) }
  return {
    refreshProjects,
    async legacyProject(input, signal) {
      if (input.sessionId !== sessionId || current()?.workspaceId !== input.workspaceId || signal.aborted) return { state: 'mismatch' }
      try {
        const frame = await ctx.remote.eidolonTraining.legacyProject(input, signal)
        if (signal.aborted || current()?.workspaceId !== input.workspaceId) return { state: 'mismatch' }
        if (frame.ok) return frame.value
        if (frame.error.code === 'remote-access/denied') return { state: 'forbidden' }
      } catch (_releasedRemote) {
        // The user can reopen this read-only inventory on the active connection.
      }
      return { state: 'unavailable' }
    },
    async manageProject(input, signal) {
      const workspace = input.workspaceId
      const before = current()
      if (input.sessionId !== sessionId || !before || before.workspaceId !== workspace || signal.aborted) return { state: 'mismatch' }
      if (input.action !== 'create' && input.action !== 'import' && !before.projects.some(entry => entry.projectId === input.projectId
        && entry.revision === input.revision && !entry.archived)) return { state: 'conflict' }
      try {
        const frame = await ctx.remote.eidolonTraining.manageProject(input, signal)
        if (signal.aborted || current()?.workspaceId !== workspace) return { state: 'mismatch' }
        if (frame.ok) {
          if (frame.value.state === 'conflict') refreshProjects()
          return frame.value
        }
        if (frame.error.code === 'remote-access/denied') return { state: 'forbidden' }
      } catch (_releasedRemote) {
        // A lost acknowledgement leaves the outcome unknown. A create retry keeps its operation id.
      }
      if (!signal.aborted) refreshProjects()
      return { state: 'unavailable' }
    },
    openSession(session, project) {
      if (current()?.projects.some(entry => entry.projectId === project.projectId && entry.linkedSessionIds.includes(session))) {
        ctx.uiWorkspace.openSession(session)
      }
    },
    async startSession({ projectId, revision }, signal) {
      const workspace = current()
      if (signal.aborted || !workspace?.projects.some(entry => entry.projectId === projectId
        && entry.revision === revision && !entry.archived)) return 'sessionFailed'
      const { workspaceId } = workspace
      let created: SessionId | undefined
      try {
        created = await ctx.sessions.create({ workspaceId })
        if (signal.aborted || current()?.workspaceId !== workspaceId) return 'linkFailed'
        const result = await ctx.remote.eidolonTraining.manageProject({
          sessionId: created, workspaceId, projectId, revision, action: 'link',
        }, signal)
        if (signal.aborted || current()?.workspaceId !== workspaceId || !result.ok || result.value.state !== 'ready') return 'linkFailed'
        ctx.uiWorkspace.openSession(created)
        return 'opened'
      } catch (_creationOrLinkFailed) {
        return created ? 'linkFailed' : 'sessionFailed'
      }
    },
  }
}
