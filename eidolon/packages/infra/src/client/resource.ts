/** One read-only stream per held Session and run, refreshed by user actions and training job changes. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type { IJobs } from '@deepseek-ai/dsh-api-job-controller/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ResourceOpenContext, ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@eidolon-apps/dsh-infra/remote'
import type { EidolonTrainingSnapshot, EidolonTrainingSnapshotInput, EidolonTrainingTarget, PlaygroundProjectId } from '../shared/training.ts'
import { isProjectId } from '../shared/project-target.ts'
import { readTarget, targetKey } from './target.ts'

type TrainingValue = EidolonTrainingSnapshot | { readonly state: 'disconnected' }
type Roster = Pick<IJobs, 'state' | 'watchRows'>
const PREFIX = 'dsh-resource://eidolon-training/session/'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-training': TrainingValue
  }
}

/**
 * Item history shares the project's read. Runs request an exact brief and run.
 * @param sessionId - Session from the Sidebar slot.
 * @param directory - local cache partition only. The Host resolves the actual directory.
 * @param target - requested plan, item, brief or run, absent for the current workspace.
 * @param project - explicit project head or pinned version, independent of chat navigation.
 * @returns the resource address.
 */
export function trainingAddress(
  sessionId: SessionId, directory: string, target?: EidolonTrainingTarget,
  project?: { projectId: PlaygroundProjectId; revision: number; commitId?: string | undefined },
): string {
  // A pinned commit is immutable. Publishing a later receipt must not remount its open review.
  if (project && !project.commitId) directory = JSON.stringify([directory, project.revision])
  const base = PREFIX + encodeURIComponent(sessionId) + '/' + encodeURIComponent(directory)
  if (project?.commitId) {
    const pinned = base + '/' + project.projectId + '/commit/' + project.commitId
    if (!target || target.plan || target.itemId) return pinned
    return pinned + '/' + target.version + (target.runId ? '/' + target.runId : '')
  }
  if (project && !target) return base + '/' + project.projectId
  if (target?.plan || target?.itemId) return base + '/' + target.projectId
  return target ? base + '/' + targetKey(target) : base
}

function parseAddress(address: string): EidolonTrainingSnapshotInput | undefined {
  if (!address.startsWith(PREFIX)) return undefined
  const [session, directory, projectId, ...path] = address.slice(PREFIX.length).split('/')
  if (!session || !directory || /[?#]/u.test(address)) return undefined
  try {
    const sessionId = decodeURIComponent(session) as SessionId
    if (projectId === undefined) return { sessionId }
    let commitId: string | undefined
    if (path[0] === 'commit') {
      const id = path[1]
      if (!isProjectId(projectId) || !id || !isProjectId(id)) return
      commitId = id
      path.splice(0, 2)
    }
    const [version, runId, extra] = path
    if (extra !== undefined) return
    const owner = { sessionId, ...commitId ? { commitId } : {} }
    if (version === undefined && (isProjectId(projectId) || /^[0-9a-f]{64}$/u.test(projectId))) {
      return { ...owner, projectId: projectId as EidolonTrainingTarget['projectId'] }
    }
    if (!version || !/^[1-9]\d*$/u.test(version)) return
    const target = readTarget({ projectId, version: Number(version), ...runId === undefined ? {} : { runId } })
    return target && { ...owner, ...target }
  } catch (_invalidEncoding) {
    return undefined
  }
}

function chatEvent({ sessionId, projectId, version, runId }: EidolonTrainingSnapshotInput): string {
  return 'chat:' + JSON.stringify([sessionId, projectId, version, runId])
}

/** The shared Jobs roster signals changes. Its output and progress strings never supply the tab's data. */
function observeTraining(jobs: Roster, sessionId: SessionId, refresh: () => void): () => void {
  const release = jobs.watchRows(sessionId)
  const read = () => jobs.state.getSnapshot().rows[sessionId]
  let roster = read()
  const training = () => roster?.filter(job => job.kind === 'training' || job.kind === 'report') ?? []
  let last = training()
  const unsubscribe = jobs.state.subscribe(() => {
    const next = read()
    if (roster === next) return
    roster = next
    const rows = training()
    const unchanged = rows.length === last.length && rows.every((job, i) =>
      job.id === last[i]?.id && job.status === last[i]?.status && job.progress === last[i]?.progress)
    last = rows
    if (!unchanged) refresh()
  })
  return () => { unsubscribe(); release() }
}

/** Held only by the plugin instance. The shared DSH resource registry owns the snapshots. */
export class TrainingResources implements ResourceProvider<'eidolon-training'> {
  readonly protocol = 'eidolon-training'
  private readonly updates = new EventTarget()
  private roster?: Roster

  constructor(
    private readonly remote: Pick<Context['remote']['eidolonTraining'], 'snapshot'>,
    private readonly connection: ConnectionGenerationState,
  ) {}

  /**
   * Observe the optional Jobs service for every currently held and future resource.
   * @param jobs - shared Session rosters.
   * @returns release all Jobs references while keeping manual refresh available.
   */
  watch(jobs: Roster): () => void {
    this.roster = jobs
    this.updates.dispatchEvent(new Event('jobs'))
    return () => {
      delete this.roster
      this.updates.dispatchEvent(new Event('jobs'))
    }
  }

  /** @param address - the subscribed Session and run to read again. */
  refresh(address: string): void {
    this.updates.dispatchEvent(new Event(address))
  }

  /** Refresh an already-open record when chat navigates to it again. */
  refreshFromChat(sessionId: SessionId, target?: EidolonTrainingTarget): void {
    const input = target?.plan || target?.itemId ? { sessionId, projectId: target.projectId } : { sessionId, ...target }
    this.updates.dispatchEvent(new Event(chatEvent(input)))
  }

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<TrainingValue>> {
    if (signal.aborted) return
    const input = parseAddress(address)
    if (input === undefined) {
      yield { ok: true, value: { state: 'unavailable' } }
      return
    }
    let wake = Promise.withResolvers<void>()
    const refresh = () => { wake.resolve() }
    let authorized = false
    let release: (() => void) | undefined
    const bind = () => {
      release?.()
      release = undefined
      if (authorized && this.roster) release = observeTraining(this.roster, input.sessionId, refresh)
    }
    const observe = (allowed: boolean) => {
      if (authorized === allowed) return
      authorized = allowed
      bind()
    }
    let generation = new AbortController()
    const unsubscribe = this.connection.subscribe(() => {
      observe(false)
      generation.abort()
      generation = new AbortController()
      refresh()
    })
    signal.addEventListener('abort', refresh, { once: true })
    this.updates.addEventListener(address, refresh, { signal })
    const chat = chatEvent(input)
    this.updates.addEventListener(chat, refresh, { signal })
    this.updates.addEventListener('jobs', bind, { signal })
    try {
      while (!signal.aborted) {
        wake = Promise.withResolvers<void>()
        if (this.connection.getSnapshot() === undefined) {
          yield { ok: true, value: { state: 'disconnected' } }
        } else {
          const reading = AbortSignal.any([signal, generation.signal])
          const result = await this.read(input, reading)
          if (reading.aborted) continue
          if (result.ok) {
            const { value } = result
            // Pinned records are immutable. Only the current run reads progress from the Job owner.
            observe(!input.commitId && (value.state === 'ready' || (value.state === 'empty' && !!value.plan)))
          }
          yield result
        }
        await wake.promise
      }
    } finally {
      unsubscribe()
      release?.()
      signal.removeEventListener('abort', refresh)
      this.updates.removeEventListener(address, refresh)
      this.updates.removeEventListener(chat, refresh)
      this.updates.removeEventListener('jobs', bind)
    }
  }

  private async read(input: EidolonTrainingSnapshotInput, signal: AbortSignal): Promise<RemoteResult<TrainingValue>> {
    try {
      const frame = await this.remote.snapshot(input, signal)
      if (!frame.ok && frame.error.code === 'remote-access/denied') {
        return { ok: true, value: { state: 'forbidden' } }
      }
      return frame
    } catch (_unmountedRemote) {
      return { ok: true, value: { state: 'unavailable' } }
    }
  }
}
