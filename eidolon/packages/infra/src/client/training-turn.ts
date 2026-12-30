/** A turn-local action leaves every generic tool disclosure and approval in place. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationContextReader, ConversationMatchHandler, ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { z } from 'zod'
import { firstPublication, trainingTool, type ArtifactOccurrence } from '../shared/artifacts.ts'
import { readSuggestion, REVISION_TOOL, type RevisionSuggestion } from '../shared/revision.ts'
import { archivedPublication } from '../shared/archive.ts'
import { readPublication } from '../shared/artifact-metadata.ts'

const TURN_KEY = 'eidolonTraining'

const requestVersion = z.int().positive()
const report = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u), version: requestVersion,
  action: z.enum(['start', 'retry']), retryOf: z.string().regex(/^report-[a-f0-9-]{36}$/u).optional(),
}).refine(args => (args.action === 'retry') === Boolean(args.retryOf))
const run = z.string().regex(/^run-[1-9]\d*$/u)
const requests = z.discriminatedUnion('name', [
  z.object({ name: z.literal('train_report'), args: report }),
  z.object({ name: z.literal('train_run'), args: z.strictObject({ version: requestVersion }) }),
  z.object({ name: z.literal('train_review'), args: z.object({ version: requestVersion, decision: z.enum(['accept', 'reject']) }) }),
  z.object({ name: z.literal('train_verify'), args: z.strictObject({ run, action: z.literal('evaluate') }) }),
  z.object({ name: z.literal('train_deliver'), args: z.object({ run, action: z.enum(['trial', 'deploy', 'invoke', 'stop']) }) }),
])
type Request = z.infer<typeof requests>

function request(name: string, input: string) {
  let args: unknown
  try { args = JSON.parse(input) } catch (_invalidArguments) { return }
  return requests.safeParse({ name, args }).data
}

const approvalId = z.object({ id: z.string().min(1) })
const asked = z.object({ type: z.literal('approval/asked'), data: approvalId.extend({ toolName: z.string(), callId: z.string().min(1) }) })
const decided = z.object({ type: z.literal('approval/decided'), data: approvalId.extend({ outcome: z.enum(['rejected', 'cancelled', 'unavailable', 'allowed-once']) }) })
const auditMatch: ConversationMatchHandler = event => {
  const data = approvalId.safeParse(event.data).data
  return data ? { id: data.id, role: 'start' } : null
}

/** The approval audit has no turn field. Group its two events by the service-issued id. */
export const approvalAudit: ConversationNodeDefinitionInput<null> = {
  kind: 'eidolonApprovalAudit',
  match: { 'approval/asked': auditMatch, 'approval/decided': auditMatch },
  start: () => null,
  update: () => null,
}

/** A failed request is local to its original message. It never identifies a saved record. */
export type ApprovalNotice = Request & { outcome: 'rejected' | 'cancelled' | 'unavailable' | 'interrupted' | 'outdated' | 'unknown' }

/** @param reader - precedents of the failed result. @returns the preceding approval pair, if complete. */
export function precedingApproval(reader: ConversationContextReader) {
  const matches = reader.previous(approvalAudit.kind)?.matches
  if (matches?.length !== 2) return null
  const first = matches[0]!.event
  const last = matches[1]!.event
  const ask = asked.safeParse(first).data?.data
  const decision = decided.safeParse(last).data?.data
  if (!ask || !decision || ask.id !== decision.id) return null
  return { ...ask, asked: first.seq, decided: last.seq, outcome: decision.outcome }
}

type Failed = { request: Request; callSeq: SessionSeq }

function refusal(code: string) {
  switch (code) {
    case 'APPROVAL_REJECTED': return 'rejected'
    case 'APPROVAL_CANCELLED': return 'cancelled'
    case 'APPROVAL_UNAVAILABLE': return 'unavailable'
  }
}

/**
 * @param event - original tool result.
 * @param failed - matching root request in this turn and step.
 * @param audit - nearest approval audit in the loaded history.
 * @returns only the consequence supported by the request, decision and structured error.
 */
export function approvalNotice(
  event: SessionEvent<'tool/result'>, failed: Failed, audit: ReturnType<typeof precedingApproval>,
): ApprovalNotice | undefined {
  const { request, callSeq } = failed
  const { error, message } = event.data
  const denial = error?.name === 'ApprovalError' ? refusal(error.code) : undefined
  if (!audit || audit.asked <= callSeq) return denial && { ...request, outcome: denial }
  if (audit.toolName !== request.name || audit.callId !== message.toolCallId || audit.decided >= event.seq) return
  const interrupted = error?.name === 'AbortError' && error.code === 'ABORTED_BEFORE_DISPATCH'
  if (audit.outcome !== 'allowed-once') {
    if (error && denial !== audit.outcome && !(interrupted && audit.outcome === 'cancelled')) return
    return { ...request, outcome: audit.outcome }
  }
  if (error?.name === 'ApprovalError') return
  if (interrupted) return { ...request, outcome: 'interrupted' }
  // Only these launchers report an outdated order before dispatch. Other tools can recheck after running.
  const outdated = (request.name === 'train_report' || request.name === 'train_run')
    && error?.name === 'TrainingError' && error.code === 'BRIEF_OUTDATED'
  return { ...request, outcome: outdated ? 'outdated' : 'unknown' }
}

interface Links {
  readonly failed?: ReadonlyMap<SessionSeq, Failed>
  readonly suggestions?: ReadonlyMap<SessionSeq, RevisionSuggestion>
  readonly archived?: ReadonlyMap<SessionSeq, NonNullable<ReturnType<typeof archivedPublication>> & { turnSeq: SessionSeq }>
  readonly published?: ReadonlyMap<SessionSeq, ArtifactOccurrence>
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationTurnDataMap {
    [TURN_KEY]: Links
  }
}

interface Turn {
  readonly turn: number
  readonly pending: ReadonlyMap<string, { name: string; step: number; callSeq: SessionSeq; input: string }>
  readonly links?: Links
}

/** Pair root calls by id. Only tool-private metadata can identify a record. */
export const trainingTurn: ConversationNodeDefinitionInput<Turn> = {
  kind: TURN_KEY,
  match: {
    'turn/start': event => event.type === 'turn/start' ? { id: String(event.data.turn), role: 'start' } : null,
    'tool/call': event => {
      if (event.type !== 'tool/call' || (!trainingTool(event.data.name) && event.data.name !== REVISION_TOOL)) return null
      return { id: String(event.data.turn), role: 'update' }
    },
    'tool/result': event => {
      if (event.type !== 'tool/result') return null
      return { id: String(event.data.turn), role: 'update' }
    },
  },
  start: context => ({ turn: Number(context.id), pending: new Map() }),
  update: ({ state, start }, { event }) => {
    if (event.type === 'tool/call') {
      const { name, step, callId } = event.data
      return { ...state, pending: new Map(state.pending).set(callId, { name, step, callSeq: event.seq, input: event.data.arguments }) }
    }
    if (event.type !== 'tool/result') return state
    const { meta, message } = event.data
    const callId = message.source.callId
    const call = state.pending.get(callId)
    if (!call || event.data.step !== call.step) return state
    const { name, callSeq } = call
    const pending = new Map(state.pending)
    pending.delete(callId)
    const next = { ...state, pending }
    if (start?.event.type !== 'turn/start' || event.surfaceOp !== 'append') return next
    const { links } = state
    if (message.isError) {
      if (message.toolCallId !== callId || event.sourceEventSeqs?.length !== 1 || event.sourceEventSeqs[0] !== callSeq) return next
      const selected = request(name, call.input)
      if (!selected) return next
      const failed = new Map(links?.failed).set(event.seq, { request: selected, callSeq })
      return { ...next, links: { ...links, failed } }
    }
    if (name === REVISION_TOOL) {
      const suggestion = readSuggestion(meta)
      if (!suggestion || message.toolCallId !== callId || suggestion.citation.turnSeq !== start.event.seq
        || suggestion.citation.messageSeq >= callSeq) return next
      const suggestions = new Map(links?.suggestions).set(event.seq, suggestion)
      return { ...next, links: { ...links, suggestions } }
    }
    const publication = readPublication(name, meta)
    if (publication) {
      if (message.toolCallId !== callId) return next
      const entry = firstPublication({
        ...publication, callId, callSeq, resultSeq: event.seq, turnSeq: start.event.seq,
      }, links?.published?.values() ?? [])
      if (!entry) return next
      return { ...next, links: { ...links, published: new Map(links?.published).set(event.seq, entry) } }
    }
    const archive = archivedPublication(name, meta)
    if (archive && message.toolCallId === callId) {
      return { ...next, links: { ...links, archived: new Map(links?.archived).set(event.seq, { ...archive, turnSeq: start.event.seq }) } }
    }
    return next
  },
  buildLocationData: ({ state }, scope, previous) => {
    if (scope !== 'turn' || !state?.links) return null
    if (previous?.value === state.links) return previous
    return { kind: 'turn', turn: state.turn, key: TURN_KEY, value: state.links }
  },
}
