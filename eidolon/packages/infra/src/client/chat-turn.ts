/** Finds the results and refused requests of the training tools in a conversation. The generic tool cards stay as they are. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationContextReader, ConversationMatchHandler, ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { z } from 'zod'
import { type PlaygroundLink, readLink } from '../shared/links.ts'

const TURN_KEY = 'eidolonTraining'
const TRIAL_TOOL = 'train_trial'
const INSPECT_TOOL = 'train_inspect'

/** Requests that need an approval. The Host derives the id from free text, so the request alone cannot name the trial. */
const requested = z.object({ action: z.enum(['start', 'retry']) })
type Action = z.infer<typeof requested>['action']

function requestedAction(name: string, input: string): Action | undefined {
  if (name !== TRIAL_TOOL) return
  let args: unknown
  try { args = JSON.parse(input) } catch (_invalidArguments) { return }
  return requested.safeParse(args).data?.action
}

const approvalId = z.object({ id: z.string().min(1) })
const asked = z.object({ type: z.literal('approval/asked'), data: approvalId.extend({ toolName: z.string(), callId: z.string().min(1) }) })
const decided = z.object({ type: z.literal('approval/decided'), data: approvalId.extend({ outcome: z.enum(['rejected', 'cancelled', 'unavailable', 'allowed-once']) }) })
const auditMatch: ConversationMatchHandler = event => {
  const data = approvalId.safeParse(event.data).data
  return data ? { id: data.id, role: 'start' } : null
}

/** The approval audit has no turn field. Groups its two events by the service-issued id. */
export const approvalAudit: ConversationNodeDefinitionInput<null> = {
  kind: 'eidolonApprovalAudit',
  match: { 'approval/asked': auditMatch, 'approval/decided': auditMatch },
  start: () => null,
  update: () => null,
}

/** What happened to a request to run a trial. It never identifies a saved trial. */
export interface ApprovalNotice {
  readonly action: Action
  readonly outcome: 'rejected' | 'cancelled' | 'unavailable' | 'interrupted' | 'outdated' | 'unknown'
}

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

interface FailedRequest { readonly action: Action; readonly callSeq: SessionSeq }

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
  event: SessionEvent<'tool/result'>, { action, callSeq }: FailedRequest, audit: ReturnType<typeof precedingApproval>,
): ApprovalNotice | undefined {
  const { error, message } = event.data
  const denial = error?.name === 'ApprovalError' ? refusal(error.code) : undefined
  if (!audit || audit.asked <= callSeq) return denial && { action, outcome: denial }
  if (audit.toolName !== TRIAL_TOOL || audit.callId !== message.toolCallId || audit.decided >= event.seq) return
  const interrupted = error?.name === 'AbortError' && error.code === 'ABORTED_BEFORE_DISPATCH'
  if (audit.outcome !== 'allowed-once') {
    if (error && denial !== audit.outcome && !(interrupted && audit.outcome === 'cancelled')) return
    return { action, outcome: audit.outcome }
  }
  if (error?.name === 'ApprovalError') return
  if (interrupted) return { action, outcome: 'interrupted' }
  return { action, outcome: error?.name === 'TrainingError' && error.code === 'TRIAL_OUTDATED' ? 'outdated' : 'unknown' }
}

interface TurnRecords {
  readonly failed?: ReadonlyMap<SessionSeq, FailedRequest>
  /** Destination by the first result that had it. */
  readonly links?: ReadonlyMap<SessionSeq, PlaygroundLink>
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationTurnDataMap {
    [TURN_KEY]: TurnRecords
  }
}

interface Turn {
  readonly turn: number
  readonly pending: ReadonlyMap<string, { name: string; step: number; callSeq: SessionSeq; input: string }>
  readonly records?: TurnRecords
}

/** One destination per trial, and one for all files that were read. */
function subject(link: PlaygroundLink): string {
  return 'trial' in link ? link.trial.id : ''
}

/** Pairs root calls with their results. Only the presentation metadata of the tool can name a trial. */
export const trainingTurn: ConversationNodeDefinitionInput<Turn> = {
  kind: TURN_KEY,
  match: {
    'turn/start': event => event.type === 'turn/start' ? { id: String(event.data.turn), role: 'start' } : null,
    'tool/call': event => event.type === 'tool/call' && (event.data.name === TRIAL_TOOL || event.data.name === INSPECT_TOOL)
      ? { id: String(event.data.turn), role: 'update' } : null,
    'tool/result': event => event.type === 'tool/result' ? { id: String(event.data.turn), role: 'update' } : null,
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
    if (start?.event.type !== 'turn/start' || event.surfaceOp !== 'append' || message.toolCallId !== callId) return next
    const { records } = state
    if (message.isError) {
      const action = requestedAction(name, call.input)
      if (!action || event.sourceEventSeqs?.length !== 1 || event.sourceEventSeqs[0] !== callSeq) return next
      return { ...next, records: { ...records, failed: new Map(records?.failed).set(event.seq, { action, callSeq }) } }
    }
    const link = readLink(meta)
    if (!link) return next
    // The button keeps its first place, and the newest version of the trial becomes its destination.
    const [first = event.seq] = [...records?.links ?? []].find(([, other]) => subject(other) === subject(link)) ?? []
    return { ...next, records: { ...records, links: new Map(records?.links).set(first, link) } }
  },
  buildLocationData: ({ state }, scope, previous) => {
    if (scope !== 'turn' || !state?.records) return null
    if (previous?.value === state.records) return previous
    return { kind: 'turn', turn: state.turn, key: TURN_KEY, value: state.records }
  },
}
