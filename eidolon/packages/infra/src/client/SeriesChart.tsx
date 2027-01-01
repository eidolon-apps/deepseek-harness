/** Measurements reported while a trial ran. Each one has its own scale, so only one is drawn at a time. */
import { useState, type CSSProperties, type PointerEvent } from 'react'
import { Pill } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TrialSeries } from '../shared/trials.ts'
import type { NS } from './locales.ts'
import { type Figures, scaleFor } from './trial-view.ts'
import css from './Trials.module.css'

const HEIGHT = 132
type Offset = CSSProperties & { '--x'?: string; '--y'?: string }

function Curve({ t, series: { name, points }, figures }: PropsLocale<typeof NS> & { series: TrialSeries; figures: Figures }) {
  const [inspected, inspect] = useState<number>()
  const first = points[0]!
  const last = points.at(-1)!
  const index = inspected === undefined || inspected >= points.length ? points.length - 1 : inspected
  const reading = points[index]!
  const scale = scaleFor(points.map(point => point.value))
  const x = (step: number) => last.step === first.step ? 50 : (step - first.step) / (last.step - first.step) * 100
  const y = (value: number) => scale.at(value) * HEIGHT
  const text = t('detailCurveReading', { step: figures.value(reading.step), value: figures.value(reading.value) })
  const move = (event: PointerEvent<HTMLInputElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const step = first.step + (event.clientX - left) / width * (last.step - first.step)
    let nearest = 0
    points.forEach((point, position) => {
      if (Math.abs(point.step - step) < Math.abs(points[nearest]!.step - step)) nearest = position
    })
    inspect(nearest)
  }
  return <div className={css.curve}>
    <div className={css.reading}><span>{name}</span><strong>{text}</strong></div>
    <div className={css.chartGrid} style={{ '--height': HEIGHT + 'px' } as CSSProperties}>
      <div className={css.axis} aria-hidden="true">
        {scale.ticks.map(value => <span key={value} style={{ '--y': y(value) + 'px' } as Offset}>{figures.value(value)}</span>)}
      </div>
      <div className={css.plot}>
        <svg viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
          {scale.ticks.map(value => <path key={value} className={css.grid} d={`M0 ${y(value)}H100`} />)}
          {inspected !== undefined && <path className={css.cursor} d={`M${x(reading.step)} 0V${HEIGHT}`} />}
          <polyline className={css.best} points={points.map(point => x(point.step) + ',' + y(point.value)).join(' ')} />
        </svg>
        <span className={css.dot} style={{ '--x': x(reading.step) + '%', '--y': y(reading.value) + 'px' } as Offset} />
        <input type="range" className={css.scrub} min={0} max={points.length - 1} step={1} value={index}
          aria-label={name} aria-valuetext={text} onPointerMove={move} onPointerLeave={() => { inspect(undefined) }}
          onBlur={() => { inspect(undefined) }} onChange={event => { inspect(event.currentTarget.valueAsNumber) }} />
      </div>
      <div className={css.span} aria-hidden="true">
        <span>{t('detailCurveSteps', { step: figures.value(first.step) })}</span>
        {last !== first && <span>{t('detailCurveSteps', { step: figures.value(last.step) })}</span>}
      </div>
    </div>
  </div>
}

/** @param props - measurements over training steps. @returns one curve and a switch between the others. */
export function SeriesChart({ t, series, figures }: PropsLocale<typeof NS> & { series: readonly TrialSeries[]; figures: Figures }) {
  const [name, choose] = useState<string>()
  const selected = series.find(row => row.name === name) ?? series[0]
  if (!selected?.points.length) return null
  return <>
    {series.length > 1 && <div className={css.choices} role="group" aria-label={t('detailCurves')}>
      {series.map(row => <Pill key={row.name} active={row === selected} aria-pressed={row === selected}
        onClick={() => { choose(row.name) }}>{row.name}</Pill>)}
    </div>}
    <Curve key={selected.name} t={t} series={selected} figures={figures} />
  </>
}
