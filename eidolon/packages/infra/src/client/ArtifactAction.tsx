/** Confirmed root results appear next to their explanations, outside process disclosures. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  Button, IconCompareSplitOutlineRegular, IconGaugeOutlineRegular, IconLayersOutlineRegular, IconListPenOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import { RESULT_NODE } from './artifact-navigation.ts'
import type { MarkedRow } from './feedback.ts'
import type { NS } from './locales.ts'
import css from './Chat.module.css'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    [RESULT_NODE]: ArtifactOccurrence
  }
}

/** Use the Turn's verified positions after both halves of a pair have loaded, including on prepend. */
export const artifactAction: ConversationNodeDefinitionInput<null> = {
  kind: RESULT_NODE, target: 'chat',
  match: {
    'tool/result': event => {
      if (event.type !== 'tool/result') return null
      const { message, meta } = event.data
      if (!meta || typeof meta !== 'object' || !('eidolonArtifacts' in meta)) return null
      return { id: message.source.callId, role: 'start' }
    },
  },
  start: () => null,
  update: () => null,
  buildViewNode({ key, id, start }) {
    if (start?.event.type !== 'tool/result') return null
    const { location, event } = start
    if (location.kind !== 'turn' && location.kind !== 'step') return null
    const data = location.turn.data.get('eidolonTraining')?.published?.get(event.seq)
    if (!data || data.callId !== id) return null
    return {
      key, id, kind: RESULT_NODE, target: 'chat', location, anchorSeq: data.resultSeq,
      groupTree: 'turn', visibility: 'visible', data,
    }
  },
}

/** The board rechecks Session and project membership before revealing a record. */
export interface ArtifactActionInjected {
  openArtifact(occurrence: ArtifactOccurrence, kind: ArtifactKind, error?: MarkedRow): void
}

const entries = {
  brief: [IconListPenOutlineRegular, 'artifactBrief'],
  data: [IconLayersOutlineRegular, 'artifactData'],
  plan: [IconListPenOutlineRegular, 'artifactPlan'],
  baseline: [IconCompareSplitOutlineRegular, 'artifactBaseline'],
  review: [IconListPenOutlineRegular, 'artifactReview'],
  report: [IconLayersOutlineRegular, 'artifactReport'],
  run: [IconGaugeOutlineRegular, 'artifactRun'],
  evaluation: [IconCompareSplitOutlineRegular, 'artifactEvaluation'],
} as const

type Props = PropsRuntime<'conversation.chat.node', typeof RESULT_NODE> & PropsLocale<typeof NS> & InjectFace<ArtifactActionInjected>

function label(kind: ArtifactKind, occurrence: ArtifactOccurrence) {
  if (kind === 'evaluation' && occurrence.assessment) return 'artifactIndependent'
  if (kind === 'run') {
    if (occurrence.assessment) return 'artifactRunRetested'
    if (occurrence.kinds.includes('evaluation')) return 'artifactRunScored'
  }
  return entries[kind][1]
}

/** @param props - one durable root result. @returns keyboard-accessible links in publication order. */
export function ArtifactAction({ node, t, openArtifact }: Props) {
  const occurrence = node.data
  const { target } = occurrence
  const detail = [target.runId ?? target.itemId, t('actionVersion', { version: target.version })].filter(Boolean).join(' · ')
  return <div className={css.actions} role="group" aria-label={t('artifactOpen')}>
    {occurrence.kinds.map(kind => {
      const [Icon] = entries[kind]
      return <Button key={kind} size="sm" variant="outline" icon={<Icon size={14} />}
        data-chat-focus-key={kind} onClick={() => { openArtifact(occurrence, kind) }}>
        <span className={css.name}>{t(label(kind, occurrence))}</span>
        <span className={css.version}> {detail}</span>
      </Button>
    })}
  </div>
}
