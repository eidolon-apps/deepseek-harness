/** A turn-local action leaves every generic tool disclosure and approval in place. */
import { useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import {
  Button, IconChevronDownOutlineRegular, IconCompareSplitOutlineRegular, IconGaugeOutlineRegular,
  IconLayersOutlineRegular, IconListPenOutlineRegular, Menu,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonTrainingTarget } from '../shared/training.ts'
import { firstPublication, trainingTool, type ArtifactOccurrence } from '../shared/artifacts.ts'
import { readSuggestion, REVISION_TOOL, type RevisionSuggestion } from '../shared/revision.ts'
import { readPublication } from '../shared/artifact-metadata.ts'
import { directoryAddress } from './projects.ts'
import { readTarget, targetKey } from './target.ts'
import type { NS } from './locales.ts'
import css from './Chat.module.css'

const TURN_KEY = 'eidolonTraining'

interface Actions { readonly targets: readonly EidolonTrainingTarget[] }

interface Links {
  readonly suggestions?: ReadonlyMap<SessionSeq, RevisionSuggestion>
  readonly legacy?: Actions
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

function destination(tool: string, target: EidolonTrainingTarget): EidolonTrainingTarget {
  if (target.itemId) return { ...target, focus: 'data' }
  if (target.plan) return { ...target, focus: 'overview' }
  if (tool === 'train_review') return { ...target, focus: 'data' }
  if (!target.runId) return { ...target, focus: 'overview' }
  if (tool === 'train_verify' || tool === 'train_errors') return { ...target, focus: 'evaluation' }
  return { ...target, focus: 'experiments' }
}

function actionKey(target: EidolonTrainingTarget) {
  return targetKey(target) + '/' + target.focus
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
    // A standalone table inspection need not belong to a training project, even in older Sessions.
    if (meta === undefined && name !== 'train_inspect' && name !== 'train_plan' && name !== 'train_report') {
      return links?.legacy ? next : { ...next, links: { ...links, legacy: { targets: [] } } }
    }
    const record = meta && typeof meta === 'object' && 'eidolonTraining' in meta ? readTarget(meta.eidolonTraining) : undefined
    if (!record) return next
    const target = destination(name, record)
    const targets = links?.legacy?.targets ?? []
    const key = actionKey(target)
    if (targets[0] && actionKey(targets[0]) === key) return next
    const legacy = { targets: [target, ...targets.filter(item => actionKey(item) !== key)] }
    return { ...next, links: { ...links, legacy } }
  },
  buildLocationData: ({ state }, scope, previous) => {
    if (scope !== 'turn' || !state?.links) return null
    if (previous?.value === state.links) return previous
    return { kind: 'turn', turn: state.turn, key: TURN_KEY, value: state.links }
  },
}

/** Session-bound navigation supplied by the right Sidebar. */
export interface TrainingActionInjected {
  openTraining(target?: EidolonTrainingTarget): void
}

type ActionProps = PropsRuntime<'conversation.chat.turnTail'> & PropsLocale<typeof NS> & InjectFace<TrainingActionInjected>

function presentation(target: EidolonTrainingTarget, t: ActionProps['t']) {
  const { version, itemId, focus } = target
  if (target.plan) return [IconListPenOutlineRegular, t('openPlan', { version })] as const
  if (itemId) return [IconLayersOutlineRegular, t('openReport')] as const
  if (focus === 'data') return [IconLayersOutlineRegular, t('openReview')] as const
  if (focus === 'evaluation') return [IconCompareSplitOutlineRegular, t('openEvaluation')] as const
  if (target.runId) return [IconGaugeOutlineRegular, t('openTraining')] as const
  return [IconListPenOutlineRegular, t('openBrief', { version })] as const
}

/**
 * Open a specific record when the tool recorded it, or the current workspace for older turns.
 * @param props - the chat turn and its Session-bound navigation action.
 * @returns the latest result and any paired training or evaluation, with previous results in a menu.
 */
export function TrainingAction({ turn, openTraining, t, sessionId, useResource }: ActionProps) {
  const actions = turn.data.get(TURN_KEY)?.legacy
  if (!actions) return null
  const { targets } = actions
  if (!targets.length) return <Button size="sm" variant="outline" icon={<IconGaugeOutlineRegular size={14} />}
    onClick={() => { openTraining() }}>{t('open')}</Button>
  if (targets.some(target => target.projectId !== targets[0]?.projectId)) {
    return <ProjectResults {...{ sessionId, useResource, openTraining, t, targets }} />
  }
  return <Results {...{ openTraining, t, targets }} />
}

type ResultsProps = Pick<ActionProps, 'openTraining' | 't'> & Actions

function ProjectResults({ sessionId, useResource, ...props }: ResultsProps & Pick<ActionProps, 'sessionId' | 'useResource'>) {
  const { status, value } = useResource<'eidolon-projects'>(directoryAddress(sessionId))
  const linked = status === 'live' && value?.state === 'ready'
    ? value.projects.filter(row => row.linkedSessionIds.includes(sessionId)) : []
  const project = ({ projectId }: EidolonTrainingTarget) => {
    const entry = linked.find(row => row.projectId === projectId)
    if (!entry) return props.t('projectCode', { code: projectId.slice(0, 8) })
    return linked.some(other => other !== entry && other.title === entry.title)
      ? entry.title + ' · ' + projectId.slice(0, 8) : entry.title
  }
  return <Results {...props} project={project} />
}

function Results({ targets, openTraining, t, project }: ResultsProps & { project?(target: EidolonTrainingTarget): string }) {
  const [open, show] = useState(false)
  const first = targets[0]
  if (!first) return null
  const run = targets.find(target => target.runId)
  const paired = run && targets.filter(target => targetKey(target) === targetKey(run))
  const direct = paired && paired.length > 1 ? paired : [first]
  const more = targets.filter(target => !direct.includes(target))
  const describe = (target: EidolonTrainingTarget) => {
    const [Icon, label] = presentation(target, t)
    const ambiguous = targets.some(other => other !== target && other.projectId === target.projectId
      && other.version === target.version && other.focus === target.focus
      && ((target.itemId && other.itemId) || (target.runId && other.runId)))
    const detail = [project?.(target), ambiguous && (target.itemId ?? target.runId),
      target.focus !== 'overview' && t('actionVersion', { version: target.version })].filter(Boolean).join(' · ')
    return { id: actionKey(target), icon: <Icon size={14} />, label, detail }
  }
  return <div className={css.actions}>
    {direct.map(target => {
      const { id, icon, label, detail } = describe(target)
      return <Button key={id} size="sm" variant="outline" icon={icon} onClick={() => { openTraining(target) }}>
        <span className={css.name}>{label}</span>
        {detail && <span className={css.version}> {detail}</span>}
      </Button>
    })}
    {more.length > 0 && <Menu portal autoFocus compact open={open} onClose={() => { show(false) }}
      items={more.map(target => {
        const { id, icon, label, detail } = describe(target)
        return { id, icon, label: detail ? label + ' · ' + detail : label }
      })}
      onSelect={id => {
        show(false)
        const target = more.find(item => actionKey(item) === id)
        if (target) openTraining(target)
      }}
      anchor={<Button size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => { show(!open) }}>
        {t('moreResults', { count: more.length })}<IconChevronDownOutlineRegular size={14} />
      </Button>} />}
  </div>
}
