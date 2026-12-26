/** A turn-local action leaves every generic tool disclosure and approval in place. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button, IconGaugeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'

const TURN_KEY = 'eidolonTraining'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationTurnDataMap {
    [TURN_KEY]: { readonly available: true }
  }
}

const TOOLS = new Set(['train_brief', 'train_run', 'train_status', 'train_errors', 'train_stop', 'train_baseline'])
interface Turn {
  readonly turn: number
  readonly pending: ReadonlySet<string>
  readonly available: boolean
}

/** Pair successful root calls by id within one turn, without reading arguments, results or the event window. */
export const trainingTurn: ConversationNodeDefinitionInput<Turn> = {
  kind: TURN_KEY,
  match: {
    'turn/start': event => event.type === 'turn/start' ? { id: String(event.data.turn), role: 'start' } : null,
    'tool/call': event => {
      if (event.type !== 'tool/call' || !TOOLS.has(event.data.name)) return null
      return { id: String(event.data.turn), role: 'update' }
    },
    'tool/result': event => {
      if (event.type !== 'tool/result' || event.surfaceOp !== 'append' || event.data.message.isError === true) return null
      return { id: String(event.data.turn), role: 'update' }
    },
  },
  start: context => ({ turn: Number(context.id), pending: new Set(), available: false }),
  update: ({ state }, { event }) => {
    if (state.available) return state
    if (event.type === 'tool/call') return { ...state, pending: new Set(state.pending).add(event.data.callId) }
    if (event.type === 'tool/result' && state.pending.has(event.data.message.source.callId)) {
      return { ...state, pending: new Set(), available: true }
    }
    return state
  },
  buildLocationData: ({ state }, scope, previous) => {
    if (scope !== 'turn' || !state?.available) return null
    return previous ?? { kind: 'turn', turn: state.turn, key: TURN_KEY, value: { available: true } }
  },
}

/** Session-bound navigation supplied by the right Sidebar. */
export interface TrainingActionInjected {
  openTraining(): void
}

type ActionProps = PropsRuntime<'conversation.chat.turnTail'> & PropsLocale<typeof NS> & InjectFace<TrainingActionInjected>

/**
 * Open the current workspace after a successful training tool result.
 * @param props - the chat turn and its Session-bound navigation action.
 * @returns one action per matching turn.
 */
export function TrainingAction({ turn, openTraining, t }: ActionProps) {
  if (!turn.data.get(TURN_KEY)?.available) return null
  return <Button size="sm" variant="outline" icon={<IconGaugeOutlineRegular size={14} />} onClick={openTraining}>
    {t('open')}
  </Button>
}
