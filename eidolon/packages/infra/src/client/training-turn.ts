/** A turn-local action leaves every generic tool disclosure and approval in place. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import { firstPublication, trainingTool, type ArtifactOccurrence } from '../shared/artifacts.ts'
import { readSuggestion, REVISION_TOOL, type RevisionSuggestion } from '../shared/revision.ts'
import { archivedPublication } from '../shared/archive.ts'
import { readPublication } from '../shared/artifact-metadata.ts'

const TURN_KEY = 'eidolonTraining'

interface Links {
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
  readonly pending: ReadonlyMap<string, { name: string; step: number; callSeq: SessionSeq }>
  readonly links?: Links
}

/** Pair successful root calls by id. Only tool-private metadata can identify a record. */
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
      return { ...state, pending: new Map(state.pending).set(callId, { name, step, callSeq: event.seq }) }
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
    if (start?.event.type !== 'turn/start' || event.surfaceOp !== 'append' || message.isError) return next
    const { links } = state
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
