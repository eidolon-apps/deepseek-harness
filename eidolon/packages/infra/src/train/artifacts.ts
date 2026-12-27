/** Host-only positions of committed root results and verified in-session references. */

import type { Context } from '@deepseek-ai/cordis'
import { brandNumber, brandString } from '@deepseek-ai/dsh-brand'
import { appendChunkedList, chunkedListSchema, type ChunkedList } from '@deepseek-ai/dsh-chunked-list'
import type { MessageId, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition, ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import { artifactReference, trainingTool, type ArtifactKind, type ArtifactOccurrence, type ArtifactPage } from '../shared/artifacts.ts'
import { destination, published, readPublication } from '../shared/artifact-metadata.ts'
import type { EidolonTrainingTarget, PlaygroundProjectId } from '../shared/training.ts'

const seq = z.int().nonnegative().transform(brandNumber<SessionSeq>)
const callId = z.string().min(1).transform(brandString<ToolCallId>)
const call = z.strictObject({ callSeq: seq, step: z.int().nonnegative(), callId, name: z.string().refine(trainingTool) })
const position = published.extend({
  turnSeq: seq, callSeq: seq, resultSeq: seq, callId, target: destination,
  citation: z.strictObject({
    turnSeq: seq, messageSeq: seq, messageId: z.string().min(1).transform(brandString<MessageId>),
  }).optional(),
}).refine(entry =>
  entry.turnSeq < entry.callSeq && entry.callSeq < entry.resultSeq &&
  (!entry.citation || (entry.resultSeq < entry.citation.turnSeq && entry.citation.turnSeq < entry.citation.messageSeq))
)

const stateSchema = z.strictObject({
  inherited: z.int().nonnegative(),
  active: z.strictObject({ turn: z.int().nonnegative(), turnSeq: seq, pending: z.array(call) }).optional(),
  head: chunkedListSchema(position).optional(),
})
type State = z.infer<typeof stateSchema>
type Entry = z.infer<typeof position>

/** The newest chunk already holds the next page. Older chunks can be skipped at a cursor. */
function* newest(head: ChunkedList<Entry> | undefined, beforeSeq = Infinity) {
  for (let chunk = head; chunk; chunk = chunk.previous) {
    const first = chunk.values[0]!
    if ((first.citation?.messageSeq ?? first.resultSeq) >= beforeSeq) continue
    for (let i = chunk.values.length - 1; i >= 0; i--) {
      const entry = chunk.values[i]!
      if ((entry.citation?.messageSeq ?? entry.resultSeq) < beforeSeq) yield entry
    }
  }
}

function reference(state: State, event: SessionEvent<'user/message'>): Entry | undefined {
  const { active, head } = state
  if (!active || !head || event.surfaceOp !== 'append' || event.data.source.kind !== 'user') return
  let wanted: RegExpExecArray | undefined
  for (const block of event.data.content) {
    if (block.type !== 'text' || !block.text.includes('eidolonArtifact=')) continue
    const matches = block.text.matchAll(/^eidolonArtifact=([0-9a-f-]{36})\/(\d{1,16})\/([a-z]+)$/gmu)
    for (const match of matches) {
      if (wanted) return
      wanted = match
    }
  }
  if (!wanted) return
  const sourceSeq = Number(wanted[2])
  for (const entry of newest(head, sourceSeq + 1)) {
    if (entry.resultSeq !== sourceSeq || entry.citation || entry.resultSeq >= active.turnSeq) return
    const kind = entry.kinds.find(value => artifactReference(entry, value) === wanted[0])
    if (!kind) return
    return { ...entry, kinds: [kind], citation: { turnSeq: active.turnSeq, messageSeq: event.seq, messageId: event.data.id } }
  }
}

/** Only logged destinations enter the index. Failed results consume their call without producing a position. */
function apply(state: State, event: SessionEvent): State {
  if (event.seq < state.inherited) return state
  if (event.type === 'turn/start') {
    return { ...state, active: { turn: event.data.turn, turnSeq: event.seq, pending: [] } }
  }
  const { active } = state
  if (!active) return state
  switch (event.type) {
    case 'turn/end': {
      if (event.data.turn !== active.turn) return state
      const { active: _ended, ...rest } = state
      return rest
    }
    case 'user/message': {
      const entry = reference(state, event)
      if (!entry) return state
      return { ...state, head: appendChunkedList(state.head, entry) }
    }
    case 'tool/call': {
      const { turn, name, step, callId } = event.data
      if (active.turn !== turn || !trainingTool(name)) return state
      const pending = [...active.pending, { step, name, callId, callSeq: event.seq }]
      return { ...state, active: { ...active, pending } }
    }
    case 'tool/result': {
      const { turn, step, meta, message } = event.data
      if (active.turn !== turn) return state
      const matching = active.pending.filter(item => item.callId === message.source.callId && item.step === step)
      if (!matching.length) return state
      const pending = active.pending.filter(item => item.callId !== message.source.callId || item.step !== step)
      const next = { ...state, active: { ...active, pending } }
      const pair = matching[0]!
      if (matching.length !== 1 || message.toolCallId !== pair.callId || event.surfaceOp !== 'append' || message.isError) return next
      const publication = readPublication(pair.name, meta)
      if (!publication) return next
      const entry = {
        turnSeq: active.turnSeq, callSeq: pair.callSeq, resultSeq: event.seq,
        callId: pair.callId, ...publication,
      }
      return { ...next, head: appendChunkedList(state.head, entry) }
    }
    // Other plugins and the generic model conversation have no artifact positions.
    default: return state
  }
}

const definition: ProjectionDefinition<'eidolon/artifacts', State> = {
  key: 'eidolon/artifacts', stateVersion: 1, stateSchema,
  init: (_header, inherited) => ({ inherited }), apply,
}

/** At most one native chunk of occurrences per page. Never return projection-owned references. */
const PAGE_SIZE = 64

/** Synchronous reader for callers that have checked the Session and current project membership. */
export class ArtifactLocations {
  private constructor(private readonly handle: ProjectionHandle<State>) {}

  /** @param ctx - owner of the Session projection effect. @returns a reader after registration. */
  static async register(ctx: Context): Promise<ArtifactLocations> {
    return new ArtifactLocations(await ctx.sessionProjections.register(definition))
  }

  /**
   * @param session - prepared Session whose layout is changing.
   * @param projectId - project independently authorized by the caller.
   * @param commitId - exact published commit to place.
   * @param kind - part of the result to place.
   * @param target - one version, run or report within that commit.
   * @returns whether that part appeared in a successful root result of this Session.
   */
  hasCard(
    session: Session, projectId: PlaygroundProjectId, commitId: ArtifactOccurrence['commitId'], kind: ArtifactKind,
    target: Pick<EidolonTrainingTarget, 'version' | 'runId' | 'itemId'>,
  ): boolean {
    for (const entry of newest(this.handle.stateOf(session).head)) {
      if (entry.target.projectId === projectId && entry.commitId === commitId && entry.kinds.includes(kind)
        && entry.target.version === target.version && entry.target.runId === target.runId && entry.target.itemId === target.itemId) return true
    }
    return false
  }

  /**
   * @param session - active, prepared Session.
   * @param projectId - linked project selected by the authorized caller.
   * @param beforeSeq - exclusive cursor from a previous page, omitted for the newest positions.
   * @returns committed positions only, with no excerpts or model payloads.
   */
  page(session: Session, projectId: PlaygroundProjectId, beforeSeq?: number): ArtifactPage {
    const entries: ArtifactOccurrence[] = []
    for (const entry of newest(this.handle.stateOf(session).head, beforeSeq)) {
      if (entry.target.projectId !== projectId) continue
      if (entries.length === PAGE_SIZE) {
        const last = entries.at(-1)!
        return { entries, beforeSeq: last.citation?.messageSeq ?? last.resultSeq }
      }
      entries.push(structuredClone(entry))
    }
    return { entries }
  }
}
