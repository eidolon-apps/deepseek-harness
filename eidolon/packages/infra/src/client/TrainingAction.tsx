/** A turn-local action leaves every generic tool disclosure and approval in place. */
import { useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button, IconChevronDownOutlineRegular, IconGaugeOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonTrainingTarget } from '../shared/training.ts'
import { readTarget, targetKey } from './target.ts'
import type { NS } from './locales.ts'

const TURN_KEY = 'eidolonTraining'

interface Actions { readonly targets: readonly EidolonTrainingTarget[] }

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationTurnDataMap {
    [TURN_KEY]: Actions
  }
}

const TOOLS = new Set([
  'train_inspect', 'train_brief', 'train_run', 'train_status', 'train_errors', 'train_stop',
  'train_baseline', 'train_plan', 'train_report', 'train_review', 'train_verify',
])
interface Turn {
  readonly turn: number
  readonly pending: ReadonlyMap<string, string>
  readonly actions?: Actions
}

/** Pair successful root calls by id. Only tool-private metadata can identify a record. */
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
  start: context => ({ turn: Number(context.id), pending: new Map() }),
  update: ({ state }, { event }) => {
    if (event.type === 'tool/call') {
      return { ...state, pending: new Map(state.pending).set(event.data.callId, event.data.name) }
    }
    if (event.type !== 'tool/result') return state
    const { meta, message } = event.data
    const name = state.pending.get(message.source.callId)
    if (name === undefined) return state
    const pending = new Map(state.pending)
    pending.delete(message.source.callId)
    // A standalone table inspection need not belong to a training project, even in older Sessions.
    if (meta === undefined && name !== 'train_inspect' && name !== 'train_plan' && name !== 'train_report') {
      return { ...state, pending, actions: state.actions ?? { targets: [] } }
    }
    const target = meta && typeof meta === 'object' && 'eidolonTraining' in meta ? readTarget(meta.eidolonTraining) : undefined
    const targets = state.actions?.targets ?? []
    if (!target || targets.some(item => targetKey(item) === targetKey(target))) return { ...state, pending }
    return { ...state, pending, actions: { targets: [...targets, target] } }
  },
  buildLocationData: ({ state }, scope, previous) => {
    if (scope !== 'turn' || !state?.actions) return null
    if (previous?.value === state.actions) return previous
    return { kind: 'turn', turn: state.turn, key: TURN_KEY, value: state.actions }
  },
}

/** Session-bound navigation supplied by the right Sidebar. */
export interface TrainingActionInjected {
  openTraining(target?: EidolonTrainingTarget): void
}

type ActionProps = PropsRuntime<'conversation.chat.turnTail'> & PropsLocale<typeof NS> & InjectFace<TrainingActionInjected>

/**
 * Open a specific record when the tool recorded it, or the current workspace for older turns.
 * @param props - the chat turn and its Session-bound navigation action.
 * @returns one action per matching turn.
 */
export function TrainingAction({ turn, openTraining, t }: ActionProps) {
  const [open, setOpen] = useState(false)
  const actions = turn.data.get(TURN_KEY)
  if (!actions) return null
  const { targets } = actions
  const label = ({ version, runId, plan, itemId }: EidolonTrainingTarget) => {
    if (plan) return t('openPlan', { version })
    if (itemId) return t('openItem', { id: itemId, version })
    if (runId) return t('openRun', { id: runId, version })
    return t('openBrief', { version })
  }
  const icon = <IconGaugeOutlineRegular size={14} />
  const [first] = targets
  if (targets.length < 2) return <Button size="sm" variant="outline" icon={icon}
    onClick={() => { openTraining(first) }}>{first ? label(first) : t('open')}</Button>
  return <Menu portal autoFocus compact open={open} onClose={() => { setOpen(false) }}
    items={targets.map((target, index) => ({ id: String(index), label: label(target) }))}
    onSelect={id => {
      setOpen(false)
      const selected = targets[Number(id)]
      if (selected) openTraining(selected)
    }}
    anchor={<Button size="sm" variant="outline" icon={icon} onClick={() => { setOpen(value => !value) }}
      aria-haspopup="menu" aria-expanded={open}>
      {t('openMany', { count: targets.length })}<IconChevronDownOutlineRegular size={14} />
    </Button>} />
}
