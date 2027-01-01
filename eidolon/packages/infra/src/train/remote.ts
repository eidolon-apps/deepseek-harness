/** What the page of the owner reads about the trials of a conversation. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { PlaygroundSession, TrainingSnapshot, TrainingState } from '../shared/training.ts'
import type { TrialEvidence, TrialEvidenceInput, TrialMediaContent, TrialMediaInput } from '../shared/trials.ts'
import { failure, readRecord, trainingState } from './access.ts'
import { watchRecord } from './playgrounds/watch.ts'
import type { Runs } from './runs.ts'
import { trialsOf, type TrialSource } from './trials.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Trials of a conversation for its owner. */
    eidolonTraining: EidolonTraining
  }
}

/** Sample rows of one page. */
const PAGE_ROWS = 10

/** Reads published records without opening a Session or creating an Agent. */
export class EidolonTraining extends TypertRemoteService {
  private readonly lifetime = new AbortController()

  /**
   * @param ctx - context with Remote access to this Host.
   * @param runs - live calls of this Host.
   * @param results - output, samples and media of ended runs on this Host.
   */
  constructor(ctx: Context, private readonly runs: Pick<Runs, 'observer'>, private readonly results: TrialSource) {
    super(ctx, 'eidolonTraining')
    ctx.effect(() => () => { this.lifetime.abort() })
  }

  /** Coalesce invalidations and emit only changes visible to the current owner. */
  @Remote({ mode: 'stream', resources: { session: input => input.sessionId } })
  async *followTraining(input: PlaygroundSession, signal: AbortSignal): AsyncIterable<TrainingState> {
    const peer = this.ctx.invocation?.peer
    if (peer?.principal.kind !== 'owner') { yield { state: 'forbidden' }; return }
    const lifetime = AbortSignal.any([signal, peer.signal, this.lifetime.signal])
    yield* watchRecord(this.ctx, lifetime, () => trainingState(this.ctx, input.sessionId, lifetime), input.sessionId)
  }

  /**
   * Read everything recorded in one conversation.
   * @param input - main Session.
   * @param signal - cancelled when the client releases this request.
   * @returns its goal, measure, trials and looks at data, or a state without record data.
   */
  @Remote({ resources: { session: input => input.sessionId } })
  async snapshot(input: PlaygroundSession, signal: AbortSignal): Promise<TrainingSnapshot> {
    try {
      const { record } = await readRecord(this.ctx, input.sessionId, signal)
      const { work, revision } = record
      const { goal, objective, looks } = work
      return {
        state: 'ready', revision, ...goal && { goal }, ...objective && { objective },
        trials: trialsOf(work, this.runs.observer(record)), looks: looks.toReversed(),
      }
    } catch (error) { return failure(error) }
  }

  /**
   * Read the program output and one page of samples of an exact attempt after an explicit request.
   * @param input - Session, trial version, attempt and first sample row.
   * @param signal - cancelled when the client releases this request.
   * @returns the output stored on this Host, or a state without record data. Never another attempt's output.
   */
  @Remote({ resources: { session: input => brandString<SessionId>(input.sessionId) } })
  async trialEvidence(input: TrialEvidenceInput, signal: AbortSignal): Promise<TrialEvidence> {
    const { run, offset = 0 } = input
    try {
      const attempt = await this.attempt(input, signal)
      if (!attempt || !Number.isSafeInteger(offset) || offset < 0) return { state: 'mismatch' }
      const evidence = await this.results.evidence(attempt.record, attempt.value, run, { offset, limit: PAGE_ROWS })
      attempt.checkAccess()
      return evidence ? { state: 'ready', ...evidence } : { state: 'unavailable' }
    } catch (error) { return failure(error) }
  }

  /**
   * Read one picture, sound or video that a sample of an exact attempt shows.
   * @param input - Session, trial version, attempt and saved file.
   * @param signal - cancelled when the client releases this request.
   * @returns the copy kept on this Host, or a state without content. Never a file of another attempt.
   */
  @Remote({ resources: { session: input => brandString<SessionId>(input.sessionId) } })
  async trialMedia(input: TrialMediaInput, signal: AbortSignal): Promise<TrialMediaContent> {
    try {
      const attempt = await this.attempt(input, signal)
      if (!attempt) return { state: 'mismatch' }
      const media = this.results.media(attempt.record, attempt.value, input.run, input.path)
      attempt.checkAccess()
      return media ? { state: 'ready', ...media } : { state: 'unavailable' }
    } catch (error) { return failure(error) }
  }

  /** The record and version that hold the named attempt, for an owner with current access. */
  private async attempt({ sessionId, id, version, run }: Omit<TrialEvidenceInput, 'offset'>, signal: AbortSignal) {
    const { record, checkAccess } = await readRecord(this.ctx, brandString<SessionId>(sessionId), signal)
    const value = record.work.versions.find(({ trial }) => trial.id === id && trial.version === version)
    if (!value || (value.start?.run !== run && !value.previous?.some(prior => prior.start.run === run))) return
    return { record, value, checkAccess }
  }
}
