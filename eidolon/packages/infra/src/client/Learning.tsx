/** Teacher labels, use decision and independent student evidence for one selected version. */
import { useState } from 'react'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import { Button, FailureNotice, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LearningSummary } from '../shared/learning.ts'
import type { TrainingBriefView } from '../shared/training.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
type Evaluation = NonNullable<LearningSummary['evaluation']>
const results = {
  blocked: ['danger', 'learningBlocked'], inconclusive: ['warning', 'learningInsufficient'], passed: ['success', 'learningPassed'],
} as const satisfies Record<Evaluation['verdict'], [TagTone, string]>

/** @returns The decision and comparison counts without inferring deployment readiness. */
export function EvaluationSummary({ t, evaluation, gate }: Copy & { evaluation: Evaluation; gate?: LearningSummary['gate'] }) {
  const { verdict, whole, critical, rows } = evaluation
  const [tone, label] = results[verdict]
  const increase = critical.candidate > critical.baseline
  return <>
    <div className={css.row}>
      <h3 className={css.heading}>{t('independentAssessment')}</h3>
      <Tag tone={tone}>{t(label)}</Tag>
    </div>
    <span className={css.label}>{t('comparedWith')}</span>
    <div className={css.scores}>
      <div className={css.field}>
        <span>{t('totalErrors', { count: rows })}</span>
        <span className={css.measure}>{whole.baseline} → {whole.candidate}</span>
      </div>
      <div className={css.field}>
        <span>{gate ? t('errorAsCount', { value: gate.falsePositive, count: critical.eligible }) : t('learningCritical', { count: critical.eligible })}</span>
        <span className={css.measure} data-warning={increase}>{critical.baseline} → {critical.candidate}</span>
      </div>
    </div>
    <span>{t(increase ? 'regression' : 'compareAdvice')}</span>
  </>
}

/** @returns A read-only account of the weights named in the reload report. */
export function ModelRecord({ t, evaluation, record }: Copy & { evaluation: Evaluation; record: TrainingBriefView }) {
  const [tone, label] = results[evaluation.verdict]
  return <section className={css.group}>
    <div className={css.row}>
      <h3 className={css.heading}>{t('verifiedModel')}</h3>
      <Tag tone={tone}>{t(label)}</Tag>
    </div>
    {record.method && <div>{record.method}</div>}
    <div>{t('learningReloaded', { matched: evaluation.matched, rows: evaluation.rows })}</div>
    <div className={css.label}>{t('verifiedModelHint')}</div>
    <details className={css.details}>
      <summary>{t('learningOrigin')}</summary>
      <dl className={css.properties}>
        <dt>{t('learningWeights')}</dt><dd>{evaluation.weights}</dd>
        <dt>{t('learningReload')}</dt><dd>{evaluation.inference}</dd>
        <dt>{t('learningScore')}</dt><dd>{evaluation.scoring}</dd>
      </dl>
    </details>
  </section>
}

function ReviewCoverage({ t, data, total }: Copy & { data: LearningSummary; total: number }) {
  const { current, comparison, review } = data
  if (!current) return <span className={css.label}>{t('learningNoColumn')}</span>
  if (!comparison) return <span className={css.label}>{t('learningNoCounts')}</span>
  const { compared, disagreements } = comparison
  const missing = total - compared
  const selected = review?.sampledDisagreements
  return <div className={css.report}>
    <div className={css.row}>
      <h4 className={css.heading}>{t('learningDisagreement')}</h4>
      {compared > 0 && <Tag tone={disagreements ? 'warning' : 'neutral'}>
        {t('learningDifferenceCount', { count: disagreements })}
      </Tag>}
    </div>
    <div>{t('learningCompared', { column: current, count: compared })}</div>
    {missing > 0 && <span>{t('learningMissing', { count: missing })}</span>}
    {selected !== undefined && review && <span>{t('learningSelected', { count: review.sampleSize, selected })}</span>}
    <span className={css.label}>{t(disagreements ? 'learningPriority' : 'learningQuality')}</span>
  </div>
}

type SampleProps = Copy & { address: string; useResource: UseResource }

function SampleRows({ t, address, useResource }: SampleProps) {
  const { status, value } = useResource<'eidolon-review'>(address)
  if (status === 'loading') return <div role="status">{t('learningLoading')}</div>
  if (status !== 'live' || value?.state !== 'ready') {
    const message = value?.state === 'forbidden' || value?.state === 'mismatch' ? t(value.state) : t('learningUnavailable')
    return <FailureNotice message={message} />
  }
  return <div className={css.examples}>
    {value.rows.map(({ id, input, reference, answer, status }) => <section className={css.example} key={id}>
      <div className={css.row}>
        <span className={css.label}>{t('record', { number: id })}</span>
        {status === 'disagree' && <Tag tone="warning">{t('learningDifferent')}</Tag>}
        {status === 'agree' && <Tag tone="neutral">{t('learningSame')}</Tag>}
        {status === 'missing' && <Tag tone="neutral">{t('learningAbsent')}</Tag>}
      </div>
      <div className={css.goal} dir="auto">{input}</div>
      <div className={css.facts}>
        {reference && <span>{t('learningReference')} <bdi>{reference}</bdi></span>}
        <span>{t('teacherPrediction')} <bdi>{answer}</bdi></span>
      </div>
    </section>)}
  </div>
}

function ReviewSample(props: SampleProps) {
  const [open, show] = useState(false)
  return <>
    <div>
      <Button size="sm" variant="outline" aria-expanded={open} onClick={() => { show(!open) }}>
        {props.t(open ? 'learningHide' : 'learningShow')}
      </Button>
    </div>
    {open && <SampleRows {...props} />}
  </>
}

/** @returns Independent results for the selected run, restricted to aggregate counts. */
export function Comparison({ t, evaluation, gate }: Copy & { evaluation: Evaluation; gate: LearningSummary['gate'] }) {
  const { verdict, rows, matched, critical, fields, whole } = evaluation
  const [tone, label] = results[verdict]
  return <div className={css.report}>
    <div className={css.row}>
      <h4 className={css.heading}>{t('independentAssessment')}</h4>
      <Tag tone={tone}>{t(label)}</Tag>
    </div>
    <span>{t('learningReloaded', { matched, rows })}</span>
    <table className={css.comparison} aria-label={t('independentAssessment')}>
      <thead><tr>
        <th scope="col">{t('learningCompare')}</th>
        <th scope="col">{t('baseline')}</th>
        <th scope="col">{t('learningCandidate')}</th>
      </tr></thead>
      <tbody>
        <tr><th scope="row">{t('learningWhole')}</th><td>{whole.baseline}</td><td>{whole.candidate}</td></tr>
        {fields.map(({ field, baseline, candidate }) =>
          <tr key={field}><th scope="row">{field}</th><td>{baseline}</td><td>{candidate}</td></tr>)}
        <tr><th scope="row">{gate ? t('errorAsCount', { value: gate.falsePositive, count: critical.eligible }) : t('learningCritical', { count: critical.eligible })}</th>
          <td>{critical.baseline}</td><td><strong>{critical.candidate}</strong></td></tr>
      </tbody>
    </table>
    {critical.candidate > critical.baseline && <span className={css.warning}>{t('regression')}</span>}
    {gate && <span>{t('errorAsHint', { value: gate.falsePositive })}</span>}
    {gate && <span>{t('learningGate', { field: gate.field, value: gate.falsePositive, limit: gate.maxErrors })}</span>}
    <span className={css.label}>{t('learningEvidence')}</span>
  </div>
}

/** @returns the teacher decision and evidence for this version. Actions prepare editable text only. */
export function Learning({ t, record, data, prepareDraft, completed, sample, useResource }: Copy & {
  record: TrainingBriefView
  data: LearningSummary
  completed: boolean
  prepareDraft: PrepareDraft | undefined
  sample: string | undefined
  useResource: UseResource
}) {
  const [draft, show] = useState<ReturnType<PrepareDraft>>()
  const { evaluation, gate, review } = data
  const { version } = record
  const allowed = review?.decision === 'accept'
  return <section className={css.group}>
    <div className={css.row}>
      <h3 className={css.heading}>{t('learningTitle')}</h3>
      {!review && <Tag tone="warning">{t('learningReview')}</Tag>}
      {review && <Tag tone={allowed ? 'info' : 'neutral'}>{t(allowed ? 'learningAccepted' : 'learningRejected')}</Tag>}
    </div>
    <div className={css.label}>{t('learningExamples', { version, count: record.train })}</div>
    <ReviewCoverage t={t} data={data} total={record.train} />
    {sample && <ReviewSample key={sample} t={t} address={sample} useResource={useResource} />}
    {review && <div>{review.sampledDisagreements === undefined
      ? t('learningReviewed', { count: review.sampleSize, reason: review.reason })
      : t('learningReason', { reason: review.reason })}</div>}
    {gate && <div>{t('learningGate', { field: gate.field, value: gate.falsePositive, limit: gate.maxErrors })}</div>}
    {completed && !evaluation && <div className={css.label}>{t(gate ? 'learningPending' : 'learningUnregistered')}</div>}
    {prepareDraft && !completed && <div className={css.label}>{t(allowed ? 'learningReady' : 'learningScope')}</div>}
    {prepareDraft && !completed && <div className={css.actions}>
      {!allowed && <Button size="sm" variant="outline" onClick={() => { show(prepareDraft(t('learningAllowPrompt', { version }))) }}>
        {t('learningAllow')}
      </Button>}
      {review?.decision !== 'reject' && <Button size="sm" onClick={() => { show(prepareDraft(t('learningRefusePrompt', { version }))) }}>
        {t('learningRefuse')}
      </Button>}
    </div>}
    {prepareDraft && <DraftReview draft={draft} report={show} t={t} />}
    <div className={css.roles}>
      {data.inputSource && <><span className={css.label}>{t('learningInput')}</span><bdi>{data.inputSource}</bdi></>}
      <span className={css.label}>{t('learningTeacher')}</span><bdi>{data.model}</bdi>
      {record.method && <><span className={css.label}>{t('learningMethod')}</span><bdi>{record.method}</bdi></>}
    </div>
    <details className={css.details}>
      <summary>{t('learningOrigin')}</summary>
      <div>{t('learningSource')} · {data.sourceDigest}</div>
      <div>{t('learningCall')} · {data.callDigest}</div>
    </details>
  </section>
}
