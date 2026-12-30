/** A compact reading of the exact commit named by a Chat result. */
import { useState, type ReactNode } from 'react'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import { Button, FailureNotice, IconQuoteOutlineRegular, Tag, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { artifactReference } from '../shared/artifacts.ts'
import type { EidolonTrainingRunDetail, EidolonTrainingSnapshot } from '../shared/training.ts'
import type { ResultCard } from './canvas-layout.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { CheckSummary, Judgment, planItems, workState } from './Plan.tsx'
import { DraftReview } from './Playground.tsx'
import { IterationAction } from './Iteration.tsx'
import { TrainingLoss } from './TrainingLoss.tsx'
import { deliveryActions, deliveryStates, returnedPredictions, verifiedDelivery, type Delivery } from './delivery.ts'
import { completedRun } from './ErrorReference.ts'
import { historyAddress } from './training-state.ts'
import { trainingAddress } from './resource.ts'
import { matchesTarget } from './target.ts'
import css from './Canvas.module.css'

type Copy = PropsLocale<typeof NS>
type Content = Extract<EidolonTrainingSnapshot, { state: 'ready' | 'empty' }>

const outcomeNotes = {
  trial: 'trialRecord', deploy: 'deploymentRecord', invoke: 'invocationRecord', stop: 'stoppedRecord',
} as const

function DeliverySummary({ receipt, t }: Copy & { receipt: Delivery }) {
  const { action, state, rows, at } = receipt
  const result = returnedPredictions(receipt)
  const note = result ? outcomeNotes[action] : state === 'stopped' ? 'stoppedRecord' : undefined
  return <div className={css.receipt} data-state={state}>
    <div className={css.verdict}>
      <Tag tone={state === 'unknown' ? 'warning' : result ? 'success' : 'neutral'}>{t(deliveryStates[state])}</Tag>
      {result && <span>{t('deliveryRows', { count: rows })}</span>}
    </div>
    {note && <span>{t(note)}</span>}
    <time dateTime={at}>{t('receiptTime', { time: new Date(at).toLocaleString() })}</time>
  </div>
}

function Figures({ cells }: { cells: readonly [string, string | number][] }) {
  return <dl className={css.figures}>{cells.map(([name, value]) => <div key={name}>
    <dt>{name}</dt><dd>{value}</dd>
  </div>)}</dl>
}

function Trend({ t, label, baseline, candidate }: Copy & { label: string; baseline: number; candidate: number }) {
  const difference = candidate - baseline
  return <div>
    <dt>{label}</dt>
    <dd>{baseline} → {candidate}</dd>
    <span className={css.trend} data-direction={Math.sign(difference)}>
      {difference === 0 ? t('canvasSame') : t(difference > 0 ? 'canvasUp' : 'canvasDown', { count: Math.abs(difference) })}
    </span>
  </div>
}

type Reading = Copy & {
  card: ResultCard
  sessionId: SessionId
  directory: string
  useResource: UseResource
  render(source: { value: Content; address: string } | undefined, fallback?: ReactNode): ReactNode
}

type RunReading = { run: EidolonTrainingRunDetail; value: Extract<Content, { state: 'ready' }> }

function Progress({ t, run, value, review }: Copy & RunReading & { review?: (() => void) | undefined }) {
  const { status, stage, seconds, gpus, curve, acceptance } = run
  const { learning } = value
  const active = status === 'active'
  const verdict = acceptance && t(learning ? 'learningVerdict' : 'verdict', { verdict: t(acceptance.verdict) })
  const score = acceptance?.value != null ? t('trainingRunScore', {
    metric: t(acceptance.metric), value: acceptance.value,
  }) : undefined
  return <div className={css.progress}>
    <div className={css.verdict} role="status">
      <Tag tone={status === 'failed' ? 'danger' : active ? 'info' : status === 'pending' ? 'warning' : 'neutral'}>
        {active && stage ? t(stage === 'acceptance' ? 'evaluating' : stage) : t(status === 'failed' ? 'runFailed' : status)}
      </Tag>
      <span className={css.metadata}>{gpus ? t('gpu', { count: gpus }) : t('cpu')}
        {seconds !== undefined && <> · {t('canvasTime', { count: seconds })}</>}</span>
    </div>
    {status === 'done' && run.selfTest && review ? <div className={css.verdict}>
      <span className={css.summary} data-verdict={acceptance?.verdict}>{[verdict, score].filter(Boolean).join(' · ')}</span>
      <Button variant="outline" size="sm" className={css.inspect} onClick={review}>{t('reviewResults')}</Button>
    </div> : verdict && <span className={css.summary}>{verdict}</span>}
    {curve && <TrainingLoss t={t} curve={curve} compact />}
    {stage === 'unreachable' && <span className={css.summary}>{t('unreachable')}</span>}
    {active && !curve && (stage === 'queued' || stage === 'training') && <span className={css.context}>{t('trainingWait')}</span>}
    {status === 'pending' && stage !== 'unreachable' && <span className={css.summary}>{t('pendingHint')}</span>}
  </div>
}

function HistoricalProgress(props: Reading & RunReading) {
  const { card, sessionId, useResource } = props
  const history = useResource<'eidolon-history'>(historyAddress(sessionId, card.record))
  const end = history.status === 'live' && completedRun(card.occurrence, history.value)
  return <CurrentProgress {...props} completion={end || undefined} />
}

function CurrentProgress({ t, card, sessionId, directory, useResource, run, value: source, completion, render }: Reading & RunReading & { completion?: string | undefined }) {
  const target = card.occurrence.target
  const address = trainingAddress(sessionId, directory, target, completion ? { ...card.record, commitId: completion } : card.record)
  const { status, value } = useResource<'eidolon-training'>(address)
  if (status === 'live' && value?.state === 'ready' && matchesTarget(target, value) && value.selected) {
    return render({ address, value })
  }
  if (status === 'loading') return render(undefined, <span role="status">{t('loading')}</span>)
  if (completion || value?.state === 'forbidden' || value?.state === 'mismatch') {
    return render(undefined, <span role="status">{t('canvasMissing')}</span>)
  }
  return render(undefined, <><span className={css.context}>{t('canvasMessage')}</span><Progress t={t} run={run} value={source} /></>)
}

function Summary({ card, value, t, review, compactPlan }: Copy & { compactPlan: boolean; card: ResultCard; value: Content; review?: (() => void) | undefined }) {
  const { kind, itemId, version } = card.address
  if (kind === 'plan' && value.plan) {
    const { latest, describe } = planItems(value.plan, t)
    const changed = new Set(value.plan.changedIds)
    const added = latest.filter(item => changed.has(item.id))
    if (added.length && added.every(item => item.deliverable === 'proposal')) {
      const one = added.length === 1 ? added[0] : undefined
      if (compactPlan && one?.decision) return <>
        <div className={css.summary}>{one.title}</div>
        <div className={css.context}>{one.decision.conclusion}</div>
      </>
      return <>
        {one?.decision ? <Judgment t={t} decision={one.decision} /> : <div className={css.metadata}>{t('researchProposal')}</div>}
        <div className={css.summary}>{added.map(item => item.title).join(' · ')}</div>
        <div className={css.context}>{one?.question ?? value.plan.goal}</div>
        {one?.missing.length ? <div className={css.context}>{t('guideGap', { items: one.missing.join(' · ') })}</div> : null}
        {one?.sources?.length ? <div className={css.context}>{one.sources.map(ref => describe(ref)).join(' / ')}</div> : null}
      </>
    }
    return <>
      <div className={css.summary}>{value.plan.goal}</div>
      <div className={css.context}>{t('canvasTasks', { count: latest.length })} · {latest.map(item => item.title).join(' · ')}</div>
    </>
  }
  if (kind === 'report') {
    const check = value.plan?.observations?.find(row => row.id === itemId && row.version === version)
    if (check) return <CheckSummary t={t} check={check} compact />
    const item = value.plan?.items.find(row => row.id === itemId && row.version === version)
    if (!item) return <span>{t('noReport')}</span>
    const { report } = item
    if (item.deliverable === 'standard' && item.status === 'done') return <>
      <div className={css.inline}><Tag tone="success">{t('standardSaved')}</Tag>{item.title}</div>
      <div className={css.context}>{item.criteria}</div>
    </>
    if (!report) {
      const { result } = item
      return <>
        <div className={css.summary}>{item.title}</div>
        <span>{workState(t, item)}</span>
        {result && <>
          <div>{t('experimentFiles', { files: result.files.length, metrics: result.metrics.length })}</div>
          {result.missing.length > 0 && <div>{t('missingOutputs', { names: result.missing.join(', ') })}</div>}
          {result.metrics.length > 0 && <Figures cells={result.metrics.slice(0, 3).map(row => [row.name, row.value])} />}
        </>}
      </>
    }
    const { compared, wrong } = report
    let cells: [string, string | number][]
    if (compared !== undefined && wrong !== undefined) {
      const rate = new Intl.NumberFormat(t('numberLocale'), { style: 'percent', maximumSignificantDigits: 3 })
      cells = [[t('canvasCompare'), compared], [t('learningCompare'), wrong],
        [t('wrong'), compared ? rate.format(wrong / compared) : t('unmeasured')]]
    } else {
      cells = [[t('canvasRows'), report.rows], [t('canvasKept'), report.kept], [t('canvasConflicts'), report.conflicts]]
    }
    return <><div className={css.summary}>{item.title}</div><Figures cells={cells} /></>
  }
  if (value.state !== 'ready') return null
  const { record, selected: run, learning } = value
  const evaluation = learning?.evaluation
  if (card.independent && evaluation && evaluation.run === run?.id) {
    const { whole, critical, verdict, rows } = evaluation
    const gate = learning.gate
    return <>
      <div className={css.inline}>
        <Tag tone={verdict === 'passed' ? 'success' : verdict === 'blocked' ? 'danger' : 'warning'}>
          {t(verdict === 'passed' ? 'learningPassed' : verdict === 'blocked' ? 'learningBlocked' : 'learningInsufficient')}
        </Tag>
        <span className={css.metadata}>{t('comparedWith')}</span>
      </div>
      <dl className={css.figures}>
        <Trend t={t} label={t('totalErrors', { count: rows })} {...whole} />
        <Trend t={t} label={gate ? t('errorAsCount', { value: gate.falsePositive, count: critical.eligible }) : t('learningCritical', { count: critical.eligible })} {...critical} />
      </dl>
    </>
  }
  if (kind === 'review' && learning) {
    const { review, comparison } = learning
    return <>
      <div className={css.inline}>
        <Tag tone={!review ? 'warning' : review.decision === 'accept' ? 'info' : 'neutral'}>
          {t(!review ? 'learningReview' : review.decision === 'accept' ? 'learningAccepted' : 'learningRejected')}
        </Tag>
        {review && <span>{t('canvasSample')} · {review.sampleSize}</span>}
      </div>
      {comparison && <Figures cells={[[t('canvasCompare'), comparison.compared], [t('learningDifferent'), comparison.disagreements]]} />}
      <span className={css.summary}>{review?.reason ?? learning.model}</span>
    </>
  }
  if (kind === 'run' && run) return <Progress t={t} run={run} value={value} review={review} />
  if (card.independent) return <span>{t('learningPending')}</span>
  if (kind === 'baseline' || kind === 'evaluation') {
    const report = kind === 'baseline' ? run?.baseline : run?.acceptance
    if (report) return <>
      <div className={css.inline}>
        <Tag tone={report.verdict === 'met' ? 'success' : 'warning'}>{t(report.verdict)}</Tag>
        <span className={css.metadata}>{learning ? t('learningInternal') : t(report.metric)}</span>
      </div>
      <Figures cells={[[t('canvasRows'), report.rows], [t('learningCompare'), report.errors],
        [t(report.metric), report.value === null ? t('unmeasured') : report.value + '%']]} />
    </>
    return <span>{t('noReport')}</span>
  }
  if (kind === 'brief') {
    const gate = learning?.gate
    return <>
      {record.basedOn !== undefined && <span className={css.metadata}>{t('iterationReuse')}</span>}
      <div className={css.goal}>{record.goal}</div>
      <span className={css.cardContext}>{t('standard')}</span>
      {gate && <span>{t('learningGate', { field: gate.field, value: gate.falsePositive, limit: gate.maxErrors })}</span>}
      {record.method && <span className={css.context} title={record.method}>{record.method}</span>}
    </>
  }
  const { train, dev, test } = record
  return <>
    {kind === 'data' && record.sourceRun && record.basedOn !== undefined &&
      <span className={css.metadata}>{t('iterationLineage')}</span>}
    {kind === 'data' && learning
      ? <span className={css.context} title={learning.model}>{t('learningTeacher')} · {learning.model}</span>
      : <div className={css.cardContext}>{record.method ?? record.goal}</div>}
    {kind === 'data' && learning?.comparison && <div className={css.summary}>{t('archiveCompareLabels', learning.comparison)}</div>}
    {kind === 'data' && train + dev + test > 0 && <div className={css.bar} aria-hidden>
      <span style={{ flex: train }} /><span style={{ flex: dev }} /><span style={{ flex: test }} />
    </div>}
    <Figures cells={[[t('canvasTrain'), train], [t('canvasDev'), dev], [t('canvasTest'), test]]} />
  </>
}

/**
 * @param props - confirmed source, Session resource reader and local draft actions.
 * @returns a versioned summary and actions with no direct submission capability.
 */
export function CanvasResult({ card, completion, compactPlan = false, title, deliveryHeader, sessionId, directory, useResource, t, prepareDraft, detail, reveal, refresh }:
  Copy & {
    card: ResultCard; completion: string | undefined; compactPlan?: boolean; title: string; sessionId: SessionId; directory: string; useResource: UseResource
    deliveryHeader?: ((action?: Delivery['action']) => ReactNode) | undefined
    prepareDraft: PrepareDraft; detail(requested?: 'evaluation' | 'models'): void; reveal(part?: 'predictions'): void; refresh(address: string): void
  }) {
  const { record, occurrence, address: { commitId, ownerId, kind, version } } = card
  const { target } = occurrence
  const address = trainingAddress(sessionId, directory, target, { ...record, commitId: completion ?? commitId })
  const { status, value } = useResource<'eidolon-training'>(address)
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  if (status === 'loading') return <>{deliveryHeader?.()}<div className={css.content} role="status">{t('loading')}</div></>
  const receipt = status === 'live' && kind === 'delivery' && value?.state === 'ready' ? verifiedDelivery(target, value) : undefined
  if (status !== 'live' || (value?.state !== 'ready' && value?.state !== 'empty') ||
    (kind === 'delivery' ? !receipt : !matchesTarget(target, value))) {
    return <>{deliveryHeader?.()}<div className={css.content}>
      <FailureNotice message={t('canvasMissing')} retryLabel={t('retry')} onRetry={() => { refresh(address) }} />
      <Button size="sm" onClick={() => { reveal() }}>{t('canvasReveal')}</Button>
    </div></>
  }
  const goal = kind === 'plan' ? value.plan?.goal : value.state === 'ready' ? value.record.goal : undefined
  const learning = value.state === 'ready' ? value.learning : undefined
  const approved = learning?.canDeliver && learning.evaluation?.verdict === 'passed' && learning.evaluation.run === target.runId
  const predictions = receipt && !occurrence.citation && approved && returnedPredictions(receipt)
  const cite = () => {
    const body = t('canvasCitation', { name: receipt ? t(deliveryActions[receipt.action]) : title, version })
    const marker = artifactReference(occurrence, kind)
    const comparison = learning?.comparison
    const counts = (kind === 'data' || kind === 'review') && [
      kind === 'data' && value.state === 'ready' && t('splitCounts', { train: value.record.train, dev: value.record.dev, test: value.record.test }),
      comparison && t('archiveCompareLabels', comparison),
    ].filter(Boolean).join(' · ')
    const retest = card.independent && learning?.evaluation
    const errors = retest && t('independentCounts', {
      rows: retest.rows, errors: retest.whole.candidate, critical: retest.critical.candidate, eligible: retest.critical.eligible,
    })
    const quote = [marker, body, target.runId, target.itemId, counts, errors].filter(Boolean).join('\n')
    report(prepareDraft('', { ownerId, address, target, quote, quoteSummary: { body, detail: [goal ?? record.title, counts, errors].filter(Boolean).join(' · ') } }))
  }
  const render: Reading['render'] = (source, fallback) => {
    const release = source?.value.state === 'ready' && source.value.textRelease
    const accepted = release && release.canDeliver && release.run === target.runId
    return <>
      {deliveryHeader?.(receipt?.action)}
      <div className={css.content}>
        {kind !== 'brief' && kind !== 'plan' && kind !== 'data' && <span className={css.cardContext} title={goal ?? record.title}>{goal ?? record.title}</span>}
        {receipt ? <DeliverySummary t={t} receipt={receipt} />
          : source ? <Summary t={t} compactPlan={compactPlan} review={() => detail('evaluation')} card={card} value={source.value} /> : fallback}
        {<DraftReview t={t} draft={draft} report={report} />}
      </div>
      {<div className={css.footer}>
        {predictions && <Button className={css.lead} size="sm" variant="outline"
          onClick={() => { reveal('predictions') }}>{t('predictionsInChat')}</Button>}
        <Button size="sm" className={predictions ? undefined : css.lead} variant={predictions ? 'ghost' : 'outline'}
          onClick={() => detail()}>{t(receipt ? 'modelAndService' : 'canvasDetail')}</Button>
        {((card.independent && approved) || (kind === 'run' && accepted)) && <Button size="sm" onClick={() => detail('models')}>{t('modelAndService')}</Button>}
        {!predictions && <Button size="sm" onClick={() => { reveal() }}>{t('canvasReveal')}</Button>}
        <Tooltip portal side="top" label={t('canvasQuote')}>
          <Button size="sm" className={css.quote} aria-label={t('canvasQuote')} icon={<IconQuoteOutlineRegular />} onClick={cite} />
        </Tooltip>
        {kind !== 'delivery' && source && <IterationAction t={t} card={card} title={title} sessionId={sessionId}
          useResource={useResource} prepareDraft={prepareDraft} {...source} />}
      </div>}
    </>
  }
  if (kind === 'run' && value.state === 'ready' && value.selected) {
    const run = value.selected
    const props = { t, card, sessionId, directory, useResource, value, run, render }
    if (card.historical) return <HistoricalProgress {...props} />
    if (run.status === 'active' || run.status === 'pending') return <CurrentProgress {...props} />
  }
  return render({ address, value })
}
