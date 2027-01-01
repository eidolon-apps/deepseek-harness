/** Every trial that ran, against the starting point and the target. A check has its own mark and stays off the best line. Trials without a value keep their place below the plot. */
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TrialObjective } from '../shared/trials.ts'
import type { NS } from './locales.ts'
import { TrialMark } from './TrialMark.tsx'
import { changeText, crossingText, stateText } from './trial-text.ts'
import { figureOf, type Figures, passedOver, scaleFor, startOf, type TrialOutcome, type TrialRow } from './trial-view.ts'
import css from './Trials.module.css'

type Copy = PropsLocale<typeof NS>
type Offset = CSSProperties & { '--x'?: string; '--y'?: string; '--step'?: string }

const HEIGHT = 168
const LANE = 30
/** Lines of chart text need this much room between them. */
const LINE = 16

/** Keeps each label beside its line, moving close neighbors apart. */
function apart(rows: readonly { key: string; text: string; y: number }[]) {
  const sorted = rows.toSorted((a, b) => a.y - b.y)
  let floor = LINE / 2
  const placed = sorted.map(row => {
    const y = Math.max(row.y, floor)
    floor = y + LINE
    return { ...row, y }
  })
  const overflow = Math.max(0, (placed.at(-1)?.y ?? 0) - (HEIGHT - LINE / 2))
  return placed.map(row => ({ ...row, y: row.y - overflow }))
}

/**
 * @param props - trials oldest first, the main measure and the row to open when a point is selected.
 * @returns the chart, or nothing until two trials have a value to compare.
 */
export function TrialChart({ t, rows, objective, figures, open }: Copy & {
  rows: readonly TrialRow[]; objective: TrialObjective; figures: Figures; open(key: string): void
}) {
  const id = useId()
  const group = useRef<HTMLDivElement>(null)
  // A final check repeats the trial it tested on other data, so its place in the sequence would mislead. A try measures nothing.
  const plotted = rows.filter(({ outcome, trial }) => trial.purpose !== 'final' && trial.purpose !== 'try' && outcome !== 'approval' && outcome !== 'declined' && outcome !== 'ready' && outcome !== 'blocked')
  const [current, focus] = useState<string>()
  const figure = ({ trial }: TrialRow) => figureOf(trial, objective)
  const drawn = plotted.map(figure).filter(value => value !== undefined)
  if (drawn.length < 2) return null
  // A check can measure a few rows only, so its figure never sets the scale of the others.
  const ranked = plotted.flatMap(({ trial }) => trial.value ?? [])
  const { baseline, target, unit, label = objective.metric, direction } = objective
  const start = startOf(objective)
  const anchors = [baseline, target].filter(value => value !== undefined)
  const scale = scaleFor(ranked.length ? ranked : drawn, anchors, unit === '%' ? 100 : undefined)
  const x = (index: number) => (index + 0.5) / plotted.length * 100
  const y = (value: number) => scale.at(value) * HEIGHT
  let best = ''
  plotted.forEach((row, index) => {
    if (row.best === undefined) return
    best += best ? `H${x(index)}V${y(row.best)}` : `M${x(index)} ${y(row.best)}`
  })
  if (best) best += 'H100'
  const level = (row: TrialRow) => {
    const value = figure(row)
    return value === undefined ? HEIGHT + LANE / 2 : y(value)
  }
  const lines = apart([
    ...target === undefined ? [] : [{ key: 'target', text: t('trialsTarget') + ' ' + figures.value(target, unit), y: y(target) }],
    ...start === undefined ? [] : [{ key: 'start', text: t('trialsStart') + ' ' + figures.value(start, unit), y: y(start) }],
  ])
  const every = Math.ceil(plotted.length / 12)
  const crowded = plotted.length / every > 6
  const tabStop = plotted.some(row => row.key === current) ? current : plotted.at(-1)!.key
  const describe = (row: TrialRow) => {
    const { trial, outcome } = row
    const value = figure(row)
    return [
      t('trialsNamed', { number: trial.number, title: trial.title }),
      value === undefined ? undefined : figures.value(value, unit),
      stateText(t, row), outcome === 'check' && value !== undefined ? t('trialsApart') : undefined, ...row.crossed.map(crossing => crossingText(t, crossing, figures)), changeText(t, row, objective, figures),
    ].filter(text => text !== undefined).join(' · ')
  }
  const walk = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: plotted.length - 1 }[event.key]
    const row = next === undefined ? undefined : plotted[next]
    if (!row) return
    event.preventDefault()
    focus(row.key)
    group.current?.querySelectorAll('button')[next!]?.focus()
  }
  const crossed = plotted.some(row => row.crossed.length)
  const above = passedOver(rows, objective)
  const shown = plotted.filter(row => !row.crossed.length)
  const states = (['keep', 'discard', 'inconclusive', 'done', 'check', 'failed', 'stopped', 'running', 'pending'] as const satisfies TrialOutcome[])
    .map(outcome => ({ outcome, names: new Set(shown.filter(row => row.outcome === outcome).map(row => stateText(t, row))) })).filter(({ names }) => names.size)
  const empty = drawn.length < plotted.length
  const height = HEIGHT + (empty ? LANE : 0)
  return <figure className={css.chart} aria-labelledby={id}>
    <figcaption className={css.chartHead}>
      <span id={id} className={css.chartTitle} title={t('chartTitle', { name: label })}>{t('chartTitle', { name: label })}</span>
      <span className={css.quiet}>{t(direction === 'max' ? 'chartHigher' : 'chartLower')}</span>
    </figcaption>
    <div className={css.chartGrid} style={{ '--height': height + 'px' } as CSSProperties}>
      <div className={css.axis} aria-hidden="true">
        {scale.ticks.map(value => <span key={value} style={{ '--y': y(value) + 'px' } as Offset}>{figures.value(value, unit)}</span>)}
        {empty && <span style={{ '--y': HEIGHT + LANE / 2 + 'px' } as Offset}>{t('chartNoValue')}</span>}
      </div>
      <div className={css.plot} role="group" aria-label={t('chartKeys')} ref={group} data-dense={plotted.length > 14}
        style={{ '--step': 100 / plotted.length + '%' } as Offset}>
        <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
          {scale.ticks.map(value => <path key={value} className={css.grid} d={`M0 ${y(value)}H100`} />)}
          {start !== undefined && <path className={css.reference} d={`M0 ${y(start)}H100`} />}
          {target !== undefined && <path className={css.reference} data-kind="target" d={`M0 ${y(target)}H100`} />}
          {best && <path className={css.best} d={best} />}
        </svg>
        {plotted.map((row, index) => {
          const { trial, key, outcome } = row
          const refused = row === above
          const value = figure(row)
          const clipped = value !== undefined && scale.clipped(value)
          const text = describe(row)
          const position: Offset = { '--x': x(index) + '%', '--y': level(row) + 'px' }
          const below = direction === 'min' || refused || (clipped && scale.at(value) === 0)
          return <Tooltip key={key} portal side="top" maxWidth={260} label={text}>
            <button type="button" className={css.point} style={position} aria-label={text}
              tabIndex={key === tabStop ? 0 : -1} data-best={trial.best} onKeyDown={event => { walk(event, index) }}
              onClick={() => { focus(key); open(key) }}>
              <TrialMark outcome={outcome} crossed={row.crossed.length > 0} />
              {value !== undefined && (trial.best || clipped || refused) && <span className={css.pointValue} data-below={below}
                data-edge={x(index) < 12 ? 'start' : x(index) > 88 ? 'end' : undefined}>
                {figures.value(value, unit)}{refused && <span className={css.pointCrossed}>{t('trialCrossed')}</span>}
              </span>}
            </button>
          </Tooltip>
        })}
      </div>
      <div className={css.anchors} aria-hidden="true">
        {lines.map(line => <span key={line.key} style={{ '--y': line.y + 'px' } as Offset}>{line.text}</span>)}
      </div>
      <div className={css.numbers} aria-hidden="true">
        {plotted.map((row, index) => index % every === 0 &&
          <span key={row.key} style={{ '--x': x(index) + '%' } as Offset} data-minor={crowded && index / every % 2 === 1}>{row.trial.number}</span>)}
      </div>
    </div>
    <div className={css.key}>
      {best && <span className={css.keyLine}>{t('chartBest')}</span>}
      {states.map(({ outcome, names }) => <span key={outcome}><TrialMark outcome={outcome} />{[...names].join(' / ')}</span>)}
      {crossed && <span><TrialMark outcome="done" crossed />{t('chartCrossed')}</span>}
      <span className={css.keyAxis}>{t('chartAxis')}</span>
    </div>
  </figure>
}
