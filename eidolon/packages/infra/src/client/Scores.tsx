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

function Report({ label, report, t, synthetic, pair, secondary, children }: Copy & {
  label: string; report: EidolonTrainingReport; synthetic: boolean; pair?: Pair | undefined; secondary?: boolean; children?: ReactNode
}) {
  const { rows, verdict, metric, value, errors, of, limits } = report
  const max = singleLimit(report)
  const count = metric === 'wrong' && value !== null && of > 0
  return <section className={css.report} aria-label={label}>
    <div className={css.reportTitle}>
      <h4 className={css.heading}>{label}</h4>
      <Tag tone={VERDICT[verdict]}>{secondary ? t(verdict) : t(synthetic ? 'learningVerdict' : 'verdict', { verdict: t(verdict) })}</Tag>
    </div>
    {pair ? <ScoreComparison t={t} report={report} pair={pair} /> : <div className={css.metricLine}>
      <span>{t(metric)}</span>
      <strong className={css.measure}>{value === null ? t('unmeasured')
        : count ? t('percent', { value }) : t('value', { value, errors, of })}</strong>
      {count && <span>{t('scoreCount', { errors, of })}</span>}
      {(!count || of !== rows) && <span>{t('rows', { count: rows })}</span>}
      {max !== undefined && <span>{t('maximum', { max })}</span>}
    </div>}
    {max === undefined && limits.map((limit, index) => {
      const amount = limit.value === null ? t('unmeasured')
        : limit.of && limit.errors !== undefined ? t('value', { value: limit.value, errors: limit.errors, of: limit.of })
        : t('percent', { value: limit.value })
      return <div className={css.row} key={index}>
        <span>{t('bound', { metric: t(limit.metric), value: amount, max: limit.max })}</span>
        <Tag tone={VERDICT[limit.verdict]}>{t(limit.verdict)}</Tag>
      </div>
    })}
    {children}
  </section>
}

type Classes = NonNullable<EidolonTrainingRunDetail['byClass']>

/**
 * @param props - measured classes, optionally with a comparable earlier result.
 * @returns per-class counts for one run or changes for matching populations only.
 */
export function CategoryResults({ t, rows, earlier }: Copy & { rows: Classes; earlier?: Classes }) {
  const body = rows.flatMap(item => {
    const before = earlier?.find(row => row.label === item.label && row.name === item.name && row.actual === item.actual)
    if (earlier && !before) return []
    const display = (count: (row: Classes[number]) => number) => before
      ? t('categoryChange', { from: count(before), to: count(item) }) : count(item)
    return [<tr key={item.label}>
      <th scope="row"><bdi>{item.name}</bdi></th>
      {!earlier && <td>{item.actual}</td>}
      <td>{display(row => row.actual - row.missed + row.extra)}</td>
      <td>{display(row => row.missed)}</td>
      <td>{display(row => row.extra)}</td>
    </tr>]
  })
  if (!body.length) return null
  return <table className={css.categories} aria-label={t(earlier ? 'categoryCompare' : 'scoreBreakdown')}>
    <thead><tr>
      <th scope="col">{t('scoreCategory')}</th>
      {!earlier && <th scope="col">{t('scoreActual')}</th>}
      <th scope="col">{t('scoreSelected')}</th>
      <th scope="col">{t('scoreMissed')}</th>
      <th scope="col">{t('scoreExtra')}</th>
    </tr></thead>
    <tbody>{body}</tbody>
  </table>
}

function ClassRates({ t, rows }: Copy & { rows: Classes }) {
  const percent = new Intl.NumberFormat(t('numberLocale'), { style: 'percent', maximumFractionDigits: 1 })
  const rate = (hits: number, total: number) => !total ? t('noDenominator')
    : <>{percent.format(hits / total)}<div className={css.label}>{hits} / {total}</div></>
  return <details className={css.details}>
    <summary>{t('precisionRecall')}</summary>
    <table className={css.categories} aria-label={t('precisionRecall')}>
      <thead><tr>
        <th scope="col">{t('scoreCategory')}</th>
        <th scope="col">{t('precision')}</th>
        <th scope="col">{t('recall')}</th>
      </tr></thead>
      <tbody>{rows.map(({ label, name, actual, missed, extra }) => {
        const hits = actual - missed
        return <tr key={label}>
          <th scope="row"><bdi>{name}</bdi></th>
          <td>{rate(hits, hits + extra)}</td>
          <td>{rate(hits, actual)}</td>
        </tr>
      })}</tbody>
    </table>
    <span className={css.label}>{t('classCountingHint')}</span>
  </details>
}

/**
 * @param props - one run and its acceptance, baseline and self-test results.
 * @returns the primary comparison for overview, with secondary measures and actions on the evaluation page.
 */
export function Scores({ run, t, synthetic, actions, review, summary }: Copy & {
  run: EidolonTrainingRunDetail; synthetic: boolean; actions?: ReactNode; review?: ReactNode; summary?: boolean
}) {
  const { acceptance, baseline, selfTest, acceptanceUse } = run
  const pair = acceptance && pairedBaseline(acceptance, baseline)
  const details = !summary && <>
    {run.byClass && <CategoryResults t={t} rows={run.byClass} />}
    {!!run.byClass?.length && <ClassRates t={t} rows={run.byClass} />}
    {acceptanceUse !== undefined && acceptanceUse > 1 && <span className={css.label}>{t('repeatedAcceptance')}</span>}
    {acceptanceUse !== undefined && <span className={css.label}>{t('acceptanceUse', { count: acceptanceUse })}</span>}
  </>
  const primary = acceptance && <Report label={t(synthetic ? 'learningInternal' : 'acceptance')} report={acceptance}
    t={t} synthetic={synthetic} pair={pair}>{details}</Report>
  if (summary) return primary
  return <>
    {primary}
    {actions}
    {!acceptance && <><div className={css.label}>{t('noReport')}</div>{details}</>}
    {baseline && !pair && <Report secondary label={t('baseline')} report={baseline} t={t} synthetic={synthetic} />}
    {selfTest && <Report secondary label={t('selfTest')} report={selfTest} t={t} synthetic={synthetic}>{review}</Report>}
  </>
}
