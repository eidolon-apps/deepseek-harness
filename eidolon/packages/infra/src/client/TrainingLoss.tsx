/** Loss samples are observations from the program. The horizontal scale uses optimizer steps. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TrainingCurve } from '../shared/training.ts'
import type { NS } from './locales.ts'
import css from './Canvas.module.css'

function number(value: number) {
  if (value === 0) return '0'
  return String(Number(value.toPrecision(4)))
}

/**
 * Show measured points at their actual step. Future steps stay blank until the program reports them.
 * @param props - numeric samples and translations for the active training view.
 * @returns the latest observation and a bounded trend with a textual equivalent.
 */
export function TrainingLoss({ t, curve, compact }: PropsLocale<typeof NS> & { curve: TrainingCurve; compact?: boolean }) {
  const { total, points } = curve
  const first = points[0]!
  const last = points.at(-1)!
  const peak = Math.max(...points.map(point => point.loss))
  const x = (step: number) => 5 + (step - 1) / Math.max(1, total - 1) * 270
  const y = (loss: number) => peak ? 41 - (loss / peak) * 36 : 41
  const line = points.map(({ step, loss }) => [x(step), y(loss)].join(',')).join(' ')
  const summary = t('trainingTrend', {
    first: first.step, start: number(first.loss), last: last.step, end: number(last.loss), peak: number(peak), count: points.length,
  })
  return <div className={css.curve} data-compact={compact}>
    <div className={css.coordinates}>
      <span>{t('trainingSteps', { step: last.step, total })}</span>
      <strong>{t('trainingBatch', { value: number(last.loss) })}</strong>
    </div>
    <svg className={css.plot} role="img" aria-label={summary} viewBox="0 0 280 46" preserveAspectRatio="none">
      <title>{summary}</title>
      <path d="M5 5H275 M5 23H275 M5 41H275" className={css.gridLine} />
      {points.length > 1 && <polyline points={line} className={css.series} />}
      <circle cx={x(last.step)} cy={y(last.loss)} r="2.5" fill="currentColor" />
    </svg>
    {!compact && <div className={css.coordinates}>
      <span>{t('trainingRange', { total })}</span>
      <span>{t('trainingPeak', { count: points.length, peak: number(peak) })}</span>
    </div>}
  </div>
}
