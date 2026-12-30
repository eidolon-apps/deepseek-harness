/** Owner-only training history and local material previews. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {
  EidolonTrainingErrors, EidolonTrainingErrorsInput, EidolonTrainingSnapshot, EidolonTrainingSnapshotInput,
  PlaygroundHistory, TrainingState, PlaygroundSession,
  ReviewExamples, ReviewExamplesInput,
} from '../shared/training.ts'
import { listAssets } from './assets.ts'
import type { ArtifactLocations } from './artifacts.ts'
import type { AssetRequest, AssetList } from '../shared/assets.ts'
import { localDirectory } from './session-directory.ts'
import { boardAccess, failure, preview, trainingState, reviewExamples } from './access.ts'
import { watchWorkspace } from './playgrounds/watch.ts'
import type { Reports } from './reports.ts'
import type { Runs } from './runs.ts'
import { readSelfTestErrors, readTrainingView } from './view.ts'
import { visiblePlan } from './fact-view.ts'

export { EidolonBoard } from './playgrounds/board-remote.ts'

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
   * @param maxViewBytes - maximum bytes to read from a single training record.
   * @param locations - published result reader for an optional historical search.
   * @param reports - plan and aggregate reports from this Host.
   */
  constructor(
    ctx: Context, private readonly runs: Pick<Runs, 'progress' | 'selfTest'>, private readonly maxViewBytes: number,
    private readonly reports: Pick<Reports, 'summary'>, private readonly locations?: ArtifactLocations,
  ) {
    super(ctx, 'eidolonTraining')
    ctx.effect(() => () => this.lifetime.abort())
  }

  private readonly lifetime = new AbortController()

  /** List authorized read-only inputs from other main Sessions in this Workspace. */
  @Remote({ resources: { session: input => input.sessionId } })
  async assets(input: AssetRequest, signal: AbortSignal): Promise<AssetList> {
    return listAssets(this.ctx, input.sessionId, signal, this.locations,
      input.history === 'all' ? 'all' : input.history ? new Set([input.history]) : undefined)
  }

  /** List the reachable decisions of this Session. */
  @Remote({ resources: { session: input => input.sessionId } })
  async history(input: PlaygroundSession, signal: AbortSignal): Promise<PlaygroundHistory> {
    const { sessionId } = input
    try {
      const { store, workspaceId } = await boardAccess(this.ctx, sessionId, signal)
      const snapshot = store.get(sessionId)
      if (snapshot && snapshot.workspaceId !== workspaceId) return { state: 'mismatch' }
      return { state: 'ready', versions: store.history(sessionId) }
    } catch (error) { return failure(error) }
  }

  /** Show a transient training sample only for the original Session's current record and local material. */
  @Remote({ resources: { session: input => input.sessionId } })
  async reviewExamples(input: ReviewExamplesInput, signal: AbortSignal): Promise<ReviewExamples> {
    return reviewExamples(this.ctx, input, signal, this.maxViewBytes)
  }

  /** Coalesce invalidations and emit only changes visible to the current owner. */
  @Remote({ mode: 'stream', resources: { session: input => input.sessionId } })
  async *followTraining(input: PlaygroundSession, signal: AbortSignal): AsyncIterable<TrainingState> {
    const peer = this.ctx.invocation?.peer
    if (peer?.principal.kind !== 'owner') { yield { state: 'forbidden' }; return }
    const lifetime = AbortSignal.any([signal, peer.signal, this.lifetime.signal])
    yield* watchWorkspace(this.ctx, lifetime, () => trainingState(this.ctx, input.sessionId, lifetime), input.sessionId)
  }

  /**
   * Read a brief and its run. Unqualified requests open the latest record view.
   * @param input - Session and optional record-bound selection.
   * @param signal - cancelled when the client releases this request.
   * @returns a read-only summary, or a state with no record data on denial, absence or read failure.
   */
  @Remote({ resources: { session: input => input.sessionId } })
  async snapshot(input: EidolonTrainingSnapshotInput, signal: AbortSignal): Promise<EidolonTrainingSnapshot> {
    try {
      const record = await preview(this.ctx, input.sessionId, signal, input.commitId)
      const view = readTrainingView(record, this.runs, input)
      if (!record || (view.state !== 'ready' && (input.version !== undefined || input.runId !== undefined))) return view
      const plan = visiblePlan(this.reports.summary(record), this.ctx.sessions.get(input.sessionId), this.locations)
      if (!plan) return view
      if (view.state === 'ready') return { ...view, plan }
      return { state: 'empty', plan }
    } catch (error) { return readFailure(error) }
  }

  /**
   * Read one page of wrong predictions after an explicit request for a completed local run.
   * @param input - Session, exact record, version, run and page offset.
   * @param signal - cancelled when the client releases this request.
   * @returns self-test mistakes only, or a state without record data.
   */
  @Remote({ resources: { session: input => input.sessionId } })
  async selfTestErrors(input: EidolonTrainingErrorsInput, signal: AbortSignal): Promise<EidolonTrainingErrors> {
    const { sessionId, commitId } = input
    try {
      await boardAccess(this.ctx, sessionId, signal, true)
      const local = await localDirectory(this.ctx, sessionId, signal)
      if (!local) return { state: 'unavailable' }
      const record = await preview(this.ctx, sessionId, signal, commitId, local.folder)
      if (!local.current()) return { state: 'unavailable' }
      return readSelfTestErrors(record, this.runs, input, this.maxViewBytes)
    } catch (error) { return readFailure(error) }
  }
}

function readFailure(error: unknown): { state: 'forbidden' | 'unavailable' | 'mismatch' } {
  const { state } = failure(error)
  return { state: state === 'forbidden' || state === 'mismatch' ? state : 'unavailable' }
}
