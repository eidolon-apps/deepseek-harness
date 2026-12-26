/** Synthetic examples, user decision and independent student evidence for one selected version. */
import { useState } from 'react'
import { Button, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LearningSummary } from '../shared/learning.ts'
import type { EidolonTrainingProject } from '../shared/training.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
type Evaluation = NonNullable<LearningSummary['evaluation']>
const results = {
  blocked: ['danger', 'learningBlocked'], inconclusive: ['warning', 'learningInsufficient'], passed: ['success', 'learningPassed'],
} as const satisfies Record<Evaluation['verdict'], [TagTone, string]>

function Comparison({ t, evaluation }: Copy & { evaluation: Evaluation }) {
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
        <tr><th scope="row">{t('learningCritical', { count: critical.eligible })}</th>
          <td>{critical.baseline}</td><td><strong>{critical.candidate}</strong></td></tr>
      </tbody>
    </table>
    <span className={css.label}>{t('learningEvidence')}</span>
  </div>
}

/** @returns the teacher decision and evidence for this version. Actions prepare editable text only. */
export function Learning({ t, project, data, prepareDraft, completed }: Copy & {
  project: EidolonTrainingProject
  data: LearningSummary
  completed: boolean
  prepareDraft: PrepareDraft | undefined
}) {
  const [draft, show] = useState<ReturnType<PrepareDraft>>()
  const { evaluation, gate, review } = data
  const { version } = project
  const allowed = review?.decision === 'accept'
  return <section className={css.group}>
    <div className={css.row}>
      <h3 className={css.heading}>{t('learningTitle')}</h3>
      {!review && <Tag tone="warning">{t('learningReview')}</Tag>}
      {review && <Tag tone={allowed ? 'info' : 'neutral'}>{t(allowed ? 'learningAccepted' : 'learningRejected')}</Tag>}
    </div>
    <div className={css.actions}><Tag tone="neutral">{t('learningSynthetic')}</Tag><bdi>{data.model}</bdi></div>
    <div className={css.label}>{t('learningExamples', { version, count: project.train })}</div>
    {review && <div>{t('learningReviewed', { count: review.sampleSize, reason: review.reason })}</div>}
    {gate && <div>{t('learningGate', { field: gate.field, value: gate.falsePositive, limit: gate.maxErrors })}</div>}
    {evaluation && <Comparison t={t} evaluation={evaluation} />}
    {completed && !evaluation && <div className={css.label}>{t(gate ? 'learningPending' : 'learningUnregistered')}</div>}
    {!completed && <div className={css.label}>{t(allowed ? 'learningReady' : 'learningScope')}</div>}
    {prepareDraft && !completed && <div className={css.actions}>
      {!allowed && <Button size="sm" variant="outline" onClick={() => { show(prepareDraft(t('learningAllowPrompt', { version }))) }}>
        {t('learningAllow')}
      </Button>}
      {review?.decision !== 'reject' && <Button size="sm" onClick={() => { show(prepareDraft(t('learningRefusePrompt', { version }))) }}>
        {t('learningRefuse')}
      </Button>}
    </div>}
    {prepareDraft && <DraftReview draft={draft} report={show} t={t} />}
    <details className={css.label}>
      <summary>{t('learningOrigin')}</summary>
      <div>{t('learningSource')} · {data.sourceDigest}</div>
      <div>{t('learningCall')} · {data.callDigest}</div>
      {evaluation && <>
        <div>{t('learningWeights')} · {evaluation.weights}</div>
        <div>{t('learningReload')} · {evaluation.inference}</div>
        <div>{t('learningScore')} · {evaluation.scoring}</div>
      </>}
    </details>
  </section>
}
