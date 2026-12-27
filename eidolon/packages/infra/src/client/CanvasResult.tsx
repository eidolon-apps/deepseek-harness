/** A compact reading of the exact commit named by a Chat result. */
import { useState } from 'react'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import { Button, FailureNotice, IconQuoteOutlineRegular, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { artifactReference } from '../shared/artifacts.ts'
import type { EidolonTrainingRunDetail, EidolonTrainingSnapshot } from '../shared/training.ts'
import type { ResultCard } from './canvas-layout.ts'
import type { PrepareDraft } from './draft.ts'
import type { ExplorationAction } from './exploration-draft.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'
import { ProposalFromSource } from './Proposal.tsx'
import { TrainingLoss } from './TrainingLoss.tsx'
import { Receipt, returnedPredictions } from './ModelDelivery.tsx'
import { completedRun } from './ErrorReference.ts'
import { historyAddress } from './projects.ts'
import { trainingAddress } from './resource.ts'
import { matchesTarget } from './target.ts'
import css from './Canvas.module.css'

type Copy = PropsLocale<typeof NS>
type Content = Extract<EidolonTrainingSnapshot, { state: 'ready' | 'empty' }>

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

type Reading = Copy & { card: ResultCard; sessionId: SessionId; directory: string; useResource: UseResource; review?: (() => void) | undefined }

type RunReading = { run: EidolonTrainingRunDetail; value: Extract<Content, { state: 'ready' }> }

function Progress({ t, run, value, review }: Copy & RunReading & { review?: (() => void) | undefined }) {
  const { status, stage, seconds, gpus, curve, acceptance } = run
  const { project, learning } = value
  const active = status === 'active'
  const verdict = acceptance && t(learning ? 'learningVerdict' : 'verdict', { verdict: t(acceptance.verdict) })
  return <div className={css.progress}>
    <div className={css.inline} role="status">
      <Tag tone={status === 'done' ? 'success' : status === 'failed' ? 'danger' : 'info'}>
        {active && stage ? t(stage === 'acceptance' ? 'evaluating' : stage) : t(status === 'failed' ? 'runFailed' : status)}
      </Tag>
      <span>{gpus ? t('gpu', { count: gpus }) : t('cpu')}</span>
      {seconds !== undefined && <span>{t('canvasTime', { count: seconds })}</span>}
    </div>
    {status === 'done' && run.selfTest && review ? <div className={css.verdict}>
      <span className={css.summary}>{verdict}</span>
      <Button size="sm" onClick={review}>{t('reviewResults')}</Button>
    </div> : verdict && <span className={css.summary}>{verdict}</span>}
    {curve ? <TrainingLoss t={t} curve={curve} compact /> : <Figures cells={[
      [t('canvasTrain'), project.train], [t('canvasDev'), project.dev], [t('canvasTest'), project.test],
    ]} />}
    {stage === 'unreachable' && <span className={css.summary}>{t('unreachable')}</span>}
    {active && !curve && (stage === 'queued' || stage === 'training') && <span className={css.context}>{t('trainingWait')}</span>}
    {status === 'pending' && stage !== 'unreachable' && <span className={css.summary}>{t('pendingHint')}</span>}
  </div>
}

function HistoricalProgress({ t, card, sessionId, useResource, run, review, value }: Reading & RunReading) {
  const history = useResource<'eidolon-history'>(historyAddress(sessionId, card.project))
  const end = history.status === 'live' && completedRun(card.occurrence, history.value)
  return <>
    {end && review && <div className={css.verdict}>
      <span className={css.context}>{t('canvasMessage')}</span>
      <Button size="sm" variant="outline" onClick={review}>{t('canvasFinished')}</Button>
    </div>}
    <Progress t={t} run={run} value={value} />
  </>
}

function CurrentProgress({ t, card, sessionId, directory, useResource, run, review, value: source }: Reading & RunReading) {
  const target = card.occurrence.target
  const { status, value } = useResource<'eidolon-training'>(trainingAddress(sessionId, directory, target, card.project))
  if (status === 'live' && value?.state === 'ready' && matchesTarget(target, value) && value.selected) {
    return <Progress t={t} run={value.selected} value={value} review={review} />
  }
  if (value?.state === 'forbidden' || value?.state === 'mismatch') return <span>{t('canvasMissing')}</span>
  return <><span className={css.context}>{t('canvasMessage')}</span><Progress t={t} run={run} value={source} /></>
}

function Summary({ card, value, t, ...read }: Reading & { value: Content }) {
  const { kind, itemId, version } = card.address
  if (kind === 'plan' && value.plan) {
    const items = value.plan.items.filter(item => item.selected)
    return <>
      <div className={css.summary}>{value.plan.goal}</div>
      <span className={css.emphasis}>{t('canvasTasks', { count: value.plan.items.length })}</span>
      <div className={css.summary}>{(items.length ? items : value.plan.items).map(item => item.title).join(' · ')}</div>
    </>
  }
  if (kind === 'report') {
    const item = value.plan?.items.find(row => row.id === itemId && row.version === version)
    if (!item) return <span>{t('noReport')}</span>
    const { report } = item
    if (!report) {
      let state = t('pendingWork')
      if (item.status === 'failed') state = t('runFailed')
      else if (item.status !== 'pending') state = t(item.status)
      return <><div className={css.summary}>{item.title}</div><span>{state}</span></>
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
  const { project, selected: run, learning } = value
  const evaluation = learning?.evaluation
  if (kind === 'delivery') {
    const receipt = learning?.delivery
    if (!receipt || receipt.run !== run?.id) return <span>{t('canvasMissing')}</span>
    return <Receipt receipt={receipt} t={t} compact />
  }
  if (card.independent && evaluation && evaluation.run === run?.id) {
    const { whole, critical, verdict, rows } = evaluation
    return <>
      <div className={css.inline}>
        <Tag tone={verdict === 'passed' ? 'success' : verdict === 'blocked' ? 'danger' : 'warning'}>
          {t(verdict === 'passed' ? 'learningPassed' : verdict === 'blocked' ? 'learningBlocked' : 'learningInsufficient')}
        </Tag>
        <span>{t('comparedWith')}</span>
      </div>
      <dl className={css.figures}>
        <Trend t={t} label={t('totalErrors', { count: rows })} {...whole} />
        <Trend t={t} label={t('learningCritical', { count: critical.eligible })} {...critical} />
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
  if (kind === 'run' && run) {
    if (card.historical) return <HistoricalProgress {...read} card={card} t={t} run={run} value={value} />
    if (run.status === 'active' || run.status === 'pending') {
      return <CurrentProgress {...read} card={card} t={t} run={run} value={value} />
    }
    return <Progress t={t} run={run} value={value} review={read.review} />
  }
  if (card.independent) return <span>{t('learningPending')}</span>
  if (kind === 'baseline' || kind === 'evaluation') {
    const report = kind === 'baseline' ? run?.baseline : run?.acceptance
    if (report) return <>
      <div className={css.inline}>
        <Tag tone={report.verdict === 'met' ? 'success' : 'warning'}>{t(report.verdict)}</Tag>
        <span>{learning ? t('learningInternal') : t(report.metric)}</span>
      </div>
      <Figures cells={[[t('canvasRows'), report.rows], [t('learningCompare'), report.errors],
        [t(report.metric), report.value === null ? t('unmeasured') : report.value + '%']]} />
    </>
    return <span>{t('noReport')}</span>
  }
  const { train, dev, test } = project
  return <>
    <div className={css.summary}>{kind === 'brief' ? project.goal : project.method ?? project.goal}</div>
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
export function CanvasResult({ card, completion, overview, title, sessionId, directory, useResource, t, prepareDraft, beginExploration, detail, reveal, refresh }:
  Copy & ExplorationAction & {
    card: ResultCard; completion: string | undefined; overview: boolean; title: string; sessionId: SessionId; directory: string; useResource: UseResource
    prepareDraft: PrepareDraft; detail(requested?: 'evaluation' | 'models'): void; reveal(): void; refresh(address: string): void
  }) {
  const { project, occurrence, address: { commitId, projectId, kind, version } } = card
  const { target } = occurrence
  const address = trainingAddress(sessionId, directory, target, { ...project, commitId: completion ?? commitId })
  const { status, value } = useResource<'eidolon-training'>(address)
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  if (status === 'loading') return <div className={css.content} role="status">{t('loading')}</div>
  if (status !== 'live' || (value?.state !== 'ready' && value?.state !== 'empty') || !matchesTarget(target, value)) {
    if (overview) return <span className={css.content}>{t('canvasMissing')}</span>
    return <div className={css.content}>
      <FailureNotice message={t('canvasMissing')} retryLabel={t('retry')} onRetry={() => { refresh(address) }} />
      <Button size="sm" onClick={reveal}>{t('canvasReveal')}</Button>
    </div>
  }
  const goal = kind === 'plan' ? value.plan?.goal : value.state === 'ready' ? value.project.goal : undefined
  const learning = value.state === 'ready' ? value.learning : undefined
  const approved = learning?.canDeliver && learning.evaluation?.verdict === 'passed' && learning.evaluation.run === target.runId
  const predictions = kind === 'delivery' && !occurrence.citation && approved && learning.delivery
    && learning.delivery.run === target.runId && returnedPredictions(learning.delivery)
  const cite = () => {
    const body = t('canvasCitation', { name: title, version })
    const marker = artifactReference(occurrence, kind)
    const quote = [marker, body, target.runId, target.itemId].filter(Boolean).join('\n')
    report(prepareDraft('', { projectId, address, target, quote, quoteSummary: { body, detail: project.title } }, project))
  }
  return <>
    <div className={css.content}>
      <span className={css.context}>{project.title}{target.runId && ' · ' + target.runId}</span>
      <Summary t={t} review={overview ? undefined : () => detail('evaluation')} card={card} value={value}
        sessionId={sessionId} directory={directory} useResource={useResource} />
      {!overview && <DraftReview t={t} draft={draft} report={report} />}
    </div>
    {!overview && <div className={css.footer}>
      <Button size="sm" variant="outline" onClick={() => detail()}>{t(kind === 'delivery' ? 'modelAndService' : 'canvasDetail')}</Button>
      {card.independent && approved && <Button size="sm" onClick={() => detail('models')}>{t('modelAndService')}</Button>}
      <Button size="sm" onClick={reveal}>{t(predictions ? 'predictionsInChat' : 'canvasReveal')}</Button>
      <Button size="sm" icon={<IconQuoteOutlineRegular size={14} />} onClick={cite}>{t('canvasQuote')}</Button>
      {(kind === 'plan' || kind === 'run' || kind === 'evaluation' || kind === 'brief') && <ProposalFromSource t={t} source={{ projectId, commitId, target }}
        goal={goal} prepareDraft={prepareDraft} beginExploration={beginExploration} />}
    </div>}
  </>
}
