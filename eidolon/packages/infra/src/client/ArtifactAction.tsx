/** Root results and approval notices appear outside process disclosures. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ReactNode } from 'react'
import { z } from 'zod'
import type { ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  Button, IconChevronRightOutlineRegular, IconCompareSplitOutlineRegular, IconGaugeOutlineRegular, IconLayersOutlineRegular, IconListPenOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EvidenceTarget } from './target.ts'
import type { ArchiveEntry } from '../shared/archive.ts'
import type { ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import { researchIndex, researchKey } from '../shared/research.ts'
import type { EidolonPlan, EidolonTrainingSnapshot, TrainingHead } from '../shared/training.ts'
import { MAX_TRIAL_INPUTS, modelPage } from '../shared/learning.ts'
import { stateAddress } from './training-state.ts'
import { trainingAddress } from './resource.ts'
import { deliveryIcons, returnedPredictions, verifiedDelivery } from './delivery.ts'
import { RESULT_NODE } from './artifact-navigation.ts'
import { approvalNotice, precedingApproval, type ApprovalNotice } from './training-turn.ts'
import type { MarkedRow } from './feedback.ts'
import type { NS } from './locales.ts'
import css from './Chat.module.css'

/** Chat identity for requests that ended without a successful tool result. */
export const APPROVAL_NODE = 'eidolon-approval-result'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    [APPROVAL_NODE]: ApprovalNotice
    [RESULT_NODE]: ArchiveEntry | ArtifactOccurrence | { occurrence: ArtifactOccurrence; body: string }
  }
}

/** Anchor the decision at the failed call, independent of any later execution or receipt. */
export const approvalAction: ConversationNodeDefinitionInput<ReturnType<typeof precedingApproval>> = {
  kind: APPROVAL_NODE, target: 'chat',
  match: {
    'tool/result': event => event.type === 'tool/result' && event.data.message.isError
      ? { id: String(event.seq), role: 'start' } : null,
  },
  start: (_context, _match, reader) => precedingApproval(reader),
  update: ({ state }) => state,
  buildViewNode({ key, id, start, state }) {
    if (start?.event.type !== 'tool/result' || state === undefined) return null
    const { location, event } = start
    if (location.kind !== 'turn' && location.kind !== 'step') return null
    const failed = location.turn.data.get('eidolonTraining')?.failed?.get(event.seq)
    const data = failed && approvalNotice(event, failed, state)
    if (!data) return null
    return {
      key, id, kind: APPROVAL_NODE, target: 'chat', location, anchorSeq: event.seq,
      groupTree: 'turn', visibility: 'visible', data,
    }
  },
}

const serviceAction = {
  trial: 'approvalTrial', deploy: 'approvalDeploy', invoke: 'approvalInvoke', stop: 'approvalStop',
} as const
const decision = {
  rejected: 'approvalRejected', cancelled: 'approvalCancelled', unavailable: 'approvalUnavailable',
  interrupted: 'approvalInterrupted', outdated: 'approvalOutdated', unknown: 'approvalFailed',
} as const

/** @param props - one historical request. @returns its decision and the known effect of this call only. */
export function ApprovalResult({ node: { data }, t }: PropsRuntime<'conversation.chat.node', typeof APPROVAL_NODE> & PropsLocale<typeof NS>) {
  const service = data.name === 'train_deliver'
  const label = service ? serviceAction[data.args.action]
    : data.name === 'train_review' ? 'artifactReview'
    : data.name === 'train_verify' ? 'artifactIndependent'
    : data.name === 'train_run' ? 'artifactRun'
    : data.args.action === 'retry' ? 'approvalRetry' : 'approvalReport'
  const unknown = data.outcome === 'unknown'
  const effect = service ? (unknown ? 'approvalOperationUnknown' : 'approvalNoOperation')
    : data.name === 'train_review' ? (unknown ? 'approvalReviewUnknown' : 'approvalNoReview')
    : unknown ? 'approvalSubmissionUnknown' : 'approvalNoSubmission'
  return <div className={css.warning}>
    <strong>{t(label)}</strong>{' · '}{t(decision[data.outcome])}{' '}{t(effect)}
  </div>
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
    const links = location.turn.data.get('eidolonTraining')
    const archive = links?.archived?.get(event.seq)
    if (archive) return {
      key, id, kind: RESULT_NODE, target: 'chat', location, anchorSeq: event.seq,
      groupTree: 'turn', visibility: 'visible',
      data: { ...archive, at: event.time, resultSeq: event.seq, callId: event.data.message.source.callId },
    }
    const data = links?.published?.get(event.seq)
    if (!data || data.callId !== id) return null
    const content = event.data.message.content
    const part = data.kinds.includes('delivery') && content.length === 1 ? content[0] : undefined
    return {
      key, id, kind: RESULT_NODE, target: 'chat', location, anchorSeq: data.resultSeq,
      groupTree: 'turn', visibility: 'visible', data: part?.type === 'text' ? { occurrence: data, body: part.text } : data,
    }
  },
}

/** The board rechecks Session access before revealing a record. */
export interface ArtifactActionInjected {
  openEvidence(evidence: EvidenceTarget): void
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

/** @param entry - an aggregate result. @returns the corresponding semantic label. */
export function archiveLabel(entry: Pick<ArchiveEntry, 'independent' | 'kinds'>) {
  return entry.independent ? 'artifactIndependent' : entries[entry.kinds.at(-1)!][1]
}

function label(kind: ArtifactKind, occurrence: ArtifactOccurrence) {
  if (kind === 'evaluation' && occurrence.assessment) return 'artifactIndependent'
  if (kind === 'run') {
    if (occurrence.assessment) return 'artifactRunRetested'
    if (occurrence.kinds.includes('evaluation')) return 'artifactRunScored'
  }
  return entries[kind][1]
}

type Links = Pick<Props, 't' | 'openArtifact'> & { occurrence: ArtifactOccurrence }
type DeliveryLinks = Links & Pick<Props, 'useResource'> & { body: string }

type NameProps = Pick<Props, 'useResource' | 'sessionId'> & {
  children(plan?: EidolonPlan): ReactNode
}

/** @param props - the current chat and a fallback renderer for unavailable records.
 * @returns names from one shared live read, including exact historical sources.
 */
export function WorkNames({ sessionId, useResource, children }: NameProps) {
  const state = useResource<'eidolon-playgrounds'>(stateAddress(sessionId))
  const head = state.status === 'live' && state.value?.state === 'ready' ? state.value.head : undefined
  if (!head?.revision || head.ownerId !== sessionId) return children()
  return <NamedWork head={head} useResource={useResource}>{children}</NamedWork>
}

function NamedWork({ head, useResource, children }: Omit<NameProps, 'sessionId'> & { head: TrainingHead }) {
  const { status, value } = useResource<'eidolon-training'>(trainingAddress(head.ownerId, head.ownerId, undefined, head))
  const plan = status === 'live' && (value?.state === 'empty' || value?.state === 'ready') ? value.plan : undefined
  return children(plan?.ownerId === head.ownerId ? plan : undefined)
}

function workName(plan: EidolonPlan | undefined, { target }: ArtifactOccurrence) {
  if (!plan || plan.ownerId !== target.ownerId) return
  const { records } = researchIndex(plan)
  if (target.itemId) return records.get(researchKey({ id: target.itemId, version: target.version }))?.title
  const changed = plan.origins?.filter(row => row.revision === target.version)
  return changed?.map(row => records.get(researchKey(row))?.title).filter(Boolean).join(' · ') || undefined
}

/** @param props - one durable root result. @returns keyboard-accessible links in publication order. */
export function ArtifactAction({ node, t, openArtifact, openEvidence, useResource, sessionId }: Props) {
  if ('independent' in node.data) {
    const row = node.data
    return <div className={css.actions}>
      <Button size="sm" variant="outline" data-chat-focus-key={row.kinds[0]} onClick={() => { openEvidence({ resultSeq: row.resultSeq }) }}>
        {t('archiveLabel')} · {t(archiveLabel(row))}
        <IconChevronRightOutlineRegular size={14} />
      </Button>
    </div>
  }
  const data = node.data
  if (!('occurrence' in data) && (data.target.itemId || data.target.plan)) {
    return <WorkNames sessionId={sessionId} useResource={useResource}>{plan =>
      <ResultLinks occurrence={data} t={t} openArtifact={openArtifact} name={workName(plan, data)} />}
    </WorkNames>
  }
  return 'occurrence' in node.data
    ? <DeliveryResult {...node.data} t={t} openArtifact={openArtifact} useResource={useResource} sessionId={sessionId} />
    : <ResultLinks occurrence={node.data} t={t} openArtifact={openArtifact} />
}

const outcomeLabels = {
  trial: 'trialResult', deploy: 'deliveryDeploy', invoke: 'invocationResult', stop: 'stoppedResult',
} as const

function ResultLinks({ t, openArtifact, occurrence, outcome, page, name }: Links & {
  name?: string | undefined
  outcome?: ReturnType<typeof verifiedObservation>; page?: string | undefined
}) {
  const { target } = occurrence
  const detail = target.runId
  return <div className={css.actions} role="group" aria-label={t('artifactOpen')}>
    {occurrence.kinds.map(kind => {
      const action = kind === 'delivery' ? outcome?.action : undefined
      const Icon = action ? deliveryIcons[action] : entries[kind][0]
      return <Button key={kind} className={css.result} size="sm" variant="outline" icon={<Icon size={14} />}
        title={[t('artifactOpen'), name, target.runId].filter(Boolean).join(' · ')} data-chat-focus-key={kind} onClick={() => { openArtifact(occurrence, kind) }}>
        <span className={css.name}>{name ?? t(action ? outcomeLabels[action] : label(kind, occurrence))}</span>
        {detail && <span className={css.run}> {detail}</span>}
        <span className={css.destination}>{kind === 'delivery' && <> {t('recordLink')}</>}<IconChevronRightOutlineRegular size={14} /></span>
      </Button>
    })}
    {page && <a className={css.openTrial} href={page} target="_blank" rel="noopener noreferrer">{t('directTrial')}</a>}
    {outcome?.outputs && <details key={occurrence.commitId} className={css.predictions} data-chat-focus-key="predictions" tabIndex={-1}
      onFocus={event => { if (event.target === event.currentTarget) event.currentTarget.open = true }}>
      <summary>{t('predictions')}</summary>
      <ol>{outcome.outputs.map((output, index) => <li key={index}><bdi>{output}</bdi></li>)}</ol>
    </details>}
  </div>
}

const identity = z.object({ run: z.string(), version: z.int(), name: z.string(), weights: z.string() })
const observation = z.union([
  identity.extend({
    action: z.enum(['trial', 'deploy', 'invoke']), state: z.enum(['ready', 'released']),
    rows: z.int().positive(), call: z.string().regex(/^[a-f0-9]{64}$/u),
    outputs: z.array(z.string().min(1)).max(MAX_TRIAL_INPUTS),
  }),
  identity.extend({
    action: z.literal('stop'), state: z.literal('stopped'), rows: z.literal(0),
    call: z.never().optional(), outputs: z.never().optional(),
  }),
])

function DeliveryResult({ sessionId, useResource, body, ...props }: DeliveryLinks & Pick<Props, 'sessionId'>) {
  const { target, commitId } = props.occurrence
  const links = useResource<'eidolon-playgrounds'>(stateAddress(sessionId))
  const record = links.status === 'live' && links.value?.state === 'ready' && links.value.head.ownerId === target.ownerId
    ? links.value.head : undefined
  if (!record) return <ResultLinks {...props} />
  const address = trainingAddress(sessionId, record.ownerId, target, { ...record, commitId })
  const current = trainingAddress(sessionId, record.ownerId, target, { ownerId: record.ownerId, revision: record.revision })
  return <RecordedDelivery {...props} address={address} current={current} useResource={useResource} body={body} />
}

function RecordedDelivery({ address, current, body, useResource, ...props }: DeliveryLinks & { address: string; current: string }) {
  const { status, value } = useResource<'eidolon-training'>(address)
  const outcome = status === 'live' && value?.state === 'ready' && (value.learning?.canDeliver || value.textRelease?.canDeliver)
    ? verifiedObservation(body, props.occurrence.target, value) : undefined
  return outcome?.published
    ? <CurrentPage {...props} address={current} useResource={useResource} outcome={outcome} />
    : <ResultLinks {...props} outcome={outcome} />
}

function CurrentPage({ address, useResource, outcome, ...props }: Links & Pick<Props, 'useResource'> & {
  address: string; outcome: NonNullable<ReturnType<typeof verifiedObservation>>
}) {
  const { target } = props.occurrence
  const { status, value } = useResource<'eidolon-training'>(address)
  const live = status === 'live' && value?.state === 'ready' && (value.learning?.canDeliver || value.textRelease?.canDeliver)
    ? verifiedDelivery(target, value) : undefined
  const page = live?.state === 'ready' && live.name === outcome.published
    ? modelPage(target.ownerId, live.run, live.name) : undefined
  return <ResultLinks {...props} outcome={outcome} page={page} />
}

function verifiedObservation(body: string, target: ArtifactOccurrence['target'], value: Extract<EidolonTrainingSnapshot, { state: 'ready' }>) {
  const delivery = verifiedDelivery(target, value)
  const evaluation = value.learning?.evaluation
  if (!delivery) return
  const weights = evaluation?.run === delivery.run && evaluation.verdict === 'passed' ? evaluation.weights
    : value.textRelease?.run === delivery.run && value.textRelease.canDeliver ? value.textRelease.weights : undefined
  if (!weights) return
  let parsed: unknown
  try { parsed = JSON.parse(body) } catch (_invalid) { return } // A truncated result cannot identify an operation.
  const row = observation.safeParse(parsed).data
  if (!row || row.action !== delivery.action || row.state !== delivery.state || row.name !== delivery.name
    || row.run !== delivery.run || row.version !== target.version || row.weights !== weights
    || row.rows !== delivery.rows) return
  if (row.action !== 'stop' && (!returnedPredictions(delivery) || row.outputs.length !== delivery.rows)) return
  const published = row.state === 'ready' && /^eidolon-student-[a-f0-9]{32}$/u.test(row.name) ? row.name : undefined
  return { action: row.action, outputs: row.outputs, published }
}
