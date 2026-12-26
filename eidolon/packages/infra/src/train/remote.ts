/** Owner-only project management, published history and legacy Session directory reads. */

import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {
  EidolonTrainingErrors, EidolonTrainingErrorsInput, EidolonTrainingSnapshot, EidolonTrainingSnapshotInput,
  LegacyPreview, LegacySelection, PlaygroundHistory, PlaygroundManagement, PlaygroundProjects, PlaygroundSelection, PlaygroundSession,
  ReviewExamples, ReviewExamplesInput,
} from '../shared/training.ts'
import { isProjectId } from '../shared/project-target.ts'
import { localDirectory } from './session-directory.ts'
import { directoryFor, legacyProject, preview, projectHistory, reviewExamples } from './project-access.ts'
import { Project } from './record.ts'
import type { Reports } from './reports.ts'
import type { Runs } from './runs.ts'
import { readSelfTestErrors, readTrainingView } from './view.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Training workspace for the Session owner. */
    eidolonTraining: EidolonTraining
  }
}

/** Reads the committed Session directory without opening a Session or creating an Agent. */
export class EidolonTraining extends TypertRemoteService {
  /**
   * @param ctx - Session projections and Remote access for this Host.
   * @param runs - the training plugin's live progress reader.
   * @param maxViewBytes - maximum bytes to read from a single project record.
   * @param reports - plan and aggregate reports from this Host.
   */
  constructor(
    ctx: Context, private readonly runs: Pick<Runs, 'progress' | 'selfTest'>, private readonly maxViewBytes: number,
    private readonly reports?: Pick<Reports, 'summary'>,
  ) {
    super(ctx, 'eidolonTraining')
    ctx.effect(() => () => this.lifetime.abort())
  }

  private readonly lifetime = new AbortController()

  /** List the owning Workspace's projects without selecting or linking any. */
  @Remote({ resources: { session: input => input.sessionId } })
  async projects(input: PlaygroundSession, signal: AbortSignal): Promise<PlaygroundProjects> {
    return directoryFor(this.ctx, input.sessionId, signal)
  }

  /** Create, link or unlink one project after verifying the acting Session. */
  @Remote({ resources: { session: input => input.sessionId } })
  async manageProject(input: PlaygroundManagement, signal: AbortSignal): Promise<PlaygroundProjects> {
    return directoryFor(this.ctx, input.sessionId, signal, { command: input, maxViewBytes: this.maxViewBytes })
  }

  /** Inspect the current Session's C1 record without changing its owner or submitting work. */
  @Remote({ resources: { session: input => input.sessionId } })
  async legacyProject(input: LegacySelection, signal: AbortSignal): Promise<LegacyPreview> {
    return legacyProject(this.ctx, input, signal, this.maxViewBytes)
  }

  /** List immutable decisions reachable from the published head. */
  @Remote({ resources: { session: input => input.sessionId } })
  async history(input: PlaygroundSelection, signal: AbortSignal): Promise<PlaygroundHistory> {
    return projectHistory(this.ctx, input, signal)
  }

  /** Show a transient training sample only for the linked Session's current project and local material. */
  @Remote({ resources: { session: input => input.sessionId } })
  async reviewExamples(input: ReviewExamplesInput, signal: AbortSignal): Promise<ReviewExamples> {
    return reviewExamples(this.ctx, input, signal, this.maxViewBytes)
  }

  /** Coalesce invalidations and emit only changes visible to the current owner. */
  @Remote({ mode: 'stream', resources: { session: input => input.sessionId } })
  async *followProjects(input: PlaygroundSession, signal: AbortSignal): AsyncIterable<PlaygroundProjects> {
    const peer = this.ctx.invocation?.peer
    if (peer?.principal.kind !== 'owner') { yield { state: 'forbidden' }; return }
    const lifetime = AbortSignal.any([signal, peer.signal, this.lifetime.signal])
    let wake = Promise.withResolvers<void>()
    const changed = () => { wake.resolve() }
    const projects = this.ctx.on('eidolon/projects-changed', changed)
    const workspace = this.ctx.on('domain/changed', event => {
      if (event.domain === 'workspace' && (event.table === 'workspaces' || event.table === '')) changed()
    })
    lifetime.addEventListener('abort', changed, { once: true })
    try {
      let previous: PlaygroundProjects | undefined
      while (!lifetime.aborted) {
        const next = await directoryFor(this.ctx, input.sessionId, lifetime)
        if (lifetime.aborted) return
        if (!isDeepStrictEqual(next, previous)) yield next
        if (next.state === 'forbidden') return
        previous = next
        await wake.promise
        wake = Promise.withResolvers<void>()
      }
    } finally {
      lifetime.removeEventListener('abort', changed)
      projects()
      workspace()
    }
  }

  /**
   * Read a brief and its run. Unqualified requests open the latest project view.
   * @param input - Session and optional project-bound selection.
   * @param signal - cancelled when the client releases this request.
   * @returns a read-only summary, or a state with no project data on denial, absence or read failure.
   */
  @Remote({ resources: { session: input => input.sessionId } })
  async snapshot(input: EidolonTrainingSnapshotInput, signal: AbortSignal): Promise<EidolonTrainingSnapshot> {
    return this.readProject(input, signal, (project): EidolonTrainingSnapshot => {
      const view = readTrainingView(project, this.runs, input)
      if (!project || (view.state !== 'ready' && (input.version !== undefined || input.runId !== undefined))) return view
      const plan = this.reports?.summary(project)
      if (!plan) return project.projectRevision !== undefined && !project.brief ? { state: 'empty' } : view
      if (view.state === 'ready') return { ...view, plan }
      return { state: 'empty', plan }
    })
  }

  /**
   * Read one page of wrong predictions after an explicit request for a completed local run.
   * @param input - Session, exact project, version, run and page offset.
   * @param signal - cancelled when the client releases this request.
   * @returns self-test mistakes only, or a state without project data.
   */
  @Remote({ resources: { session: input => input.sessionId } })
  async selfTestErrors(input: EidolonTrainingErrorsInput, signal: AbortSignal): Promise<EidolonTrainingErrors> {
    return this.readProject(input, signal, project => readSelfTestErrors(project, this.runs, input, this.maxViewBytes))
  }

  private async readProject<T>(
    input: EidolonTrainingSnapshotInput, signal: AbortSignal, read: (project: Project | undefined) => T,
  ): Promise<T | { state: 'forbidden' | 'unavailable' | 'mismatch' }> {
    const { sessionId, projectId, version, runId } = input
    const invocation = this.ctx.invocation
    if (invocation?.peer.principal.kind !== 'owner' || sessionId.trim() === ''
      || !this.ctx.remoteAccess.allows({ kind: 'session', id: sessionId })) return { state: 'forbidden' }

    try {
      if (signal.aborted || invocation.peer.signal.aborted) return { state: 'unavailable' }
      const projectRequest = projectId !== undefined && isProjectId(projectId)
      if (input.commitId !== undefined && !projectRequest) return { state: 'mismatch' }
      if (projectId === undefined && this.ctx.get('workspaceRegistry')?.resolveBySession(sessionId)) {
        return version !== undefined || runId !== undefined ? { state: 'mismatch' } : read(undefined)
      }
      const load = async (folder?: string) => {
        if (!projectRequest) return { state: 'mismatch' as const }
        const value = await preview(this.ctx, sessionId, projectId, signal, input.commitId, folder)
        if (value instanceof Project) return read(value)
        if (value.state === 'forbidden' || value.state === 'mismatch') return { state: value.state }
        return { state: 'unavailable' as const }
      }
      if (projectRequest && !('offset' in input)) return await load()
      if (!projectRequest && projectId !== undefined && !/^[a-f0-9]{64}$/u.test(projectId)) return { state: 'mismatch' }
      const source = await localDirectory(this.ctx, sessionId, signal)
      if (!source || !source.current() || invocation.peer.signal.aborted) return { state: 'unavailable' }
      const { folder } = source
      if (projectId === undefined && (version !== undefined || runId !== undefined)) return { state: 'mismatch' }
      if (projectRequest) return await load(folder)
      const project = Project.read(folder, { localOnly: true, maxViewBytes: this.maxViewBytes })
      if (projectId !== undefined && project?.viewId !== projectId) return { state: 'mismatch' }
      return read(project)
    } catch (_readFailure) {
      // Session, filesystem and record diagnostics can contain local paths and private training data.
      return { state: 'unavailable' }
    }
  }
}
