/** Confirmed root results appear next to their explanations, outside process disclosures. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import { z } from 'zod'
import type { ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  Button, IconCompareSplitOutlineRegular, IconGaugeOutlineRegular, IconLayersOutlineRegular, IconListPenOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import { MAX_TRIAL_INPUTS } from '../shared/learning.ts'
import { directoryAddress } from './projects.ts'
import { trainingAddress } from './resource.ts'
import { matchesTarget } from './target.ts'
import { RESULT_NODE } from './artifact-navigation.ts'
import type { MarkedRow } from './feedback.ts'
import type { NS } from './locales.ts'
import css from './Chat.module.css'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    [RESULT_NODE]: ArtifactOccurrence | { occurrence: ArtifactOccurrence; body: string }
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
    const content = event.data.message.content
    const part = data.kinds.includes('delivery') && content.length === 1 ? content[0] : undefined
    return {
      key, id, kind: RESULT_NODE, target: 'chat', location, anchorSeq: data.resultSeq,
      groupTree: 'turn', visibility: 'visible', data: part?.type === 'text' ? { occurrence: data, body: part.text } : data,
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
  delivery: [IconLayersOutlineRegular, 'artifactDelivery'],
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
export function ArtifactAction({ node, t, openArtifact, useResource, sessionId }: Props) {
  const occurrence = 'occurrence' in node.data ? node.data.occurrence : node.data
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
    {'occurrence' in node.data && <Predictions {...node.data} t={t} useResource={useResource} sessionId={sessionId} />}
  </div>
}

const prediction = z.object({
  action: z.enum(['trial', 'deploy', 'invoke']), state: z.enum(['ready', 'released']),
  run: z.string(), version: z.int(), name: z.string(), weights: z.string(), call: z.string().regex(/^[a-f0-9]{64}$/u),
  rows: z.int().positive(), outputs: z.array(z.string().min(1)).max(MAX_TRIAL_INPUTS),
})

function Predictions({ occurrence, body, sessionId, useResource, t }: Pick<Props, 'sessionId' | 'useResource' | 't'> & {
  occurrence: ArtifactOccurrence; body: string
}) {
  const { target, commitId } = occurrence
  const links = useResource<'eidolon-projects'>(directoryAddress(sessionId))
  const project = links.status === 'live' && links.value?.state === 'ready' && links.value.projects.find(row =>
    row.projectId === target.projectId && !row.archived && row.linkedSessionIds.includes(sessionId))
  if (!project) return null
  const address = trainingAddress(sessionId, project.projectId, target, { ...project, commitId })
  return <VerifiedOutputs body={body} address={address} occurrence={occurrence} useResource={useResource} t={t} />
}

function VerifiedOutputs({ body, address, occurrence: { target }, useResource, t }: Pick<Props, 'useResource' | 't'> & {
  body: string; address: string; occurrence: ArtifactOccurrence
}) {
  const { status, value } = useResource<'eidolon-training'>(address)
  if (status !== 'live' || value?.state !== 'ready' || !matchesTarget(target, value) || !value.learning?.canDeliver) return null
  const { evaluation, delivery } = value.learning
  if (!delivery || delivery.run !== target.runId || evaluation?.run !== delivery.run || evaluation.verdict !== 'passed') return null
  let parsed: unknown
  try { parsed = JSON.parse(body) } catch (_invalid) { return null } // A truncated result cannot identify predictions.
  const row = prediction.safeParse(parsed).data
  if (!row || row.action !== delivery.action || row.state !== delivery.state || row.name !== delivery.name
    || row.run !== delivery.run || row.version !== target.version || row.weights !== evaluation.weights
    || row.rows !== delivery.rows || row.outputs.length !== delivery.rows) return null
  return <details className={css.predictions}>
    <summary>{t('predictions')}</summary>
    <ol>{row.outputs.map((output, index) => <li key={index}><bdi>{output}</bdi></li>)}</ol>
  </details>
}
