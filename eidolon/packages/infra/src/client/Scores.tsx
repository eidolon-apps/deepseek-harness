/** Compare one acceptance set only when denominators, measures and limits agree. */
import type { CSSProperties, ReactNode } from 'react'
import { Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonTrainingReport, EidolonTrainingRunDetail } from '../shared/training.ts'
import type { NS } from './locales.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
const VERDICT: Record<EidolonTrainingReport['verdict'], TagTone> = {
  met: 'success', missed: 'danger', unclear: 'warning',
}

function singleLimit(report: EidolonTrainingReport) {
  const [limit] = report.limits
  return report.limits.length === 1 && limit?.isMain && limit.metric === report.metric
    && limit.value === report.value && limit.verdict === report.verdict ? limit.max : undefined
}

/**
 * @param report - the candidate's acceptance results.
 * @param base - the comparison from the same run.
 * @returns scores for display and quotation only when both use one matching measure, population and limit.
 */
export function pairedBaseline(report: EidolonTrainingReport, base?: EidolonTrainingReport) {
  const limit = singleLimit(report)
  if (base && limit !== undefined && limit === singleLimit(base) && report.metric === base.metric
    && report.rows === base.rows && report.of > 0 && report.of === base.of
    && report.value !== null && base.value !== null) {
    return { base, limit, student: report.value, baseline: base.value }
  }
}

type Pair = NonNullable<ReturnType<typeof pairedBaseline>>

function ScoreComparison({ report, pair, t }: Copy & { report: EidolonTrainingReport; pair: Pair }) {
  const { base, limit, student, baseline } = pair
  const delta = Math.round((student - baseline) * 10) / 10
  const span = Math.max(limit, student, baseline, 1)
  const bars = (value: number): CSSProperties & { '--share': string; '--limit': string } => ({
    '--share': String(value / span * 100) + '%', '--limit': String(limit / span * 100) + '%',
  })
  return <>
    <div className={css.row}>
      <strong className={css.measure} data-warning={delta > 0}>
        {t(delta === 0 ? 'rateSame' : delta > 0 ? 'rateHigher' : 'rateLower', { metric: t(report.metric), delta: Math.abs(delta) })}
      </strong>
      <span>{t('maximum', { max: limit })}</span>
    </div>
    <div className={css.rateGrid}>
      <span>{t('baseline')}</span>
      <div aria-hidden="true" className={css.track} data-score="baseline" style={bars(baseline)} />
      <span>{t('value', { value: baseline, errors: base.errors, of: base.of })}</span>
      <span>{t('learningCandidate')}</span>
      <div aria-hidden="true" className={css.track} data-score="student" style={bars(student)} />
      <span>{t('value', { value: student, errors: report.errors, of: report.of })}</span>
    </div>
    <div className={css.facts}>
      <span>{t('rows', { count: report.rows })}</span>
      <span>{t('baselineDecision', { verdict: t(base.verdict) })}</span>
    </div>
  </>
}

function Report({ label, report, t, synthetic, pair, secondary }: Copy & {
  label: string; report: EidolonTrainingReport; synthetic: boolean; pair?: Pair | undefined; secondary?: boolean
}) {
  const { rows, verdict, metric, value, errors, of, limits } = report
  const max = singleLimit(report)
  return <section className={secondary ? css.secondary : css.report}>
    <div className={css.row}>
      <h4 className={css.heading}>{label}</h4>
      <Tag tone={VERDICT[verdict]}>{t(synthetic ? 'learningVerdict' : 'verdict', { verdict: t(verdict) })}</Tag>
    </div>
    {pair ? <ScoreComparison t={t} report={report} pair={pair} /> : <>
      <div className={css.row}>
        <span className={css.label}>{t(metric)}</span>
        <span className={secondary ? undefined : css.measure}>{value === null ? t('unmeasured') : t('value', { value, errors, of })}</span>
      </div>
      <div className={css.facts}>
        <span>{t('rows', { count: rows })}</span>
        {max !== undefined && <span>{t('maximum', { max })}</span>}
      </div>
    </>}
    {max === undefined && limits.map((limit, index) => {
      const amount = limit.value === null ? t('unmeasured') : t('percent', { value: limit.value })
      return <div className={css.row} key={index}>
        <span>{t('bound', { metric: t(limit.metric), value: amount, max: limit.max })}</span>
        <Tag tone={VERDICT[limit.verdict]}>{t(limit.verdict)}</Tag>
      </div>
    })}
  </section>
}

/**
 * @param props - one run and its acceptance, baseline and self-test results.
 * @returns the primary comparison for overview, with secondary measures and actions on the evaluation page.
 */
export function Scores({ run, t, synthetic, actions, summary }: Copy & {
  run: EidolonTrainingRunDetail; synthetic: boolean; actions?: ReactNode; summary?: boolean
}) {
  const { acceptance, baseline, selfTest, acceptanceUse } = run
  const pair = acceptance && pairedBaseline(acceptance, baseline)
  const primary = acceptance && <Report label={t(synthetic ? 'learningInternal' : 'acceptance')} report={acceptance}
    t={t} synthetic={synthetic} pair={pair} />
  if (summary) return primary
  return <>
    {primary}
    {actions}
    {!acceptance && <div className={css.label}>{t('noReport')}</div>}
    {acceptanceUse !== undefined && <div className={css.label}>{t('acceptanceUse', { count: acceptanceUse })}</div>}
    {baseline && !pair && <Report secondary label={t('baseline')} report={baseline} t={t} synthetic={synthetic} />}
    {selfTest && <Report secondary label={t('selfTest')} report={selfTest} t={t} synthetic={synthetic} />}
  </>
}
