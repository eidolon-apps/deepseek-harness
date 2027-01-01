/** The first screen answers three questions: what the goal is, how close the best result is and whose turn comes next. */
import type { CSSProperties, ReactNode } from 'react'
import { Button, IconCheckOutlineRegular, IconWarningOutlineRegular, StateDot, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Trial, TrialGuard, TrialObjective } from '../shared/trials.ts'
import type { NS } from './locales.ts'
import { Passage } from './Passage.tsx'
import { crossingText, gapText } from './trial-text.ts'
import { distance, type Figures, insideGuard, startOf } from './trial-view.ts'
import type { Turn } from './turn.tsx'
import css from './Trials.module.css'

type Copy = PropsLocale<typeof NS>

/** The best trial in the terms of the main measure. */
export interface Standing {
  readonly objective: TrialObjective
  readonly value?: number | undefined
  /** Which trial holds the value. */
  readonly holder?: string | undefined
  readonly metrics?: Trial['metrics'] | undefined
  /** Where the value comes from, when it was not measured on the site. */
  readonly source?: string | undefined
  /** Set when other results come from elsewhere, so they may have been measured differently. */
  readonly mixed?: boolean | undefined
  /** What the holder reached on data that no trial was chosen by. These figures also decide whether each limit is kept. */
  readonly final?: Pick<NonNullable<Trial['final']>, 'value' | 'unchanged'> & { readonly title: string; readonly metrics: Trial['metrics']; locate(): void } | undefined
  /** Set when trials finished, whether or not one of them can be adopted. */
  readonly tried?: boolean | undefined
  /** A better result that a limit kept from being adopted. */
  readonly refused?: { readonly title: string; readonly reasons: readonly string[]; locate(): void } | undefined
  /** What the user can do with the best result now. */
  readonly action?: ReactNode
}

/** The last judgment and what it suggests. */
interface Verdict {
  readonly name: string
  readonly tag: ReactNode
  readonly note: string
}

function Limit({ t, guard, metrics, final, figures }: Copy & { guard: TrialGuard; metrics: Trial['metrics'] | undefined; final: boolean; figures: Figures }) {
  const { metric, min, max, unit, label: name = metric } = guard
  const show = (value: number) => figures.value(value, unit)
  const measured = metrics?.find(row => row.name === metric)?.value
  const kept = insideGuard(guard, measured)
  if (final && !kept) return <li className={css.rowCrossed}><IconWarningOutlineRegular size={14} />{crossingText(t, { guard, measured }, figures)}</li>
  let limit = name
  if (min !== undefined && max !== undefined) limit = t('trialsWithin', { name, min: show(min), max: show(max) })
  else if (max !== undefined) limit = t('trialsAtMost', { name, max: show(max) })
  else if (min !== undefined) limit = t('trialsAtLeast', { name, min: show(min) })
  return <li>
    {kept && <IconCheckOutlineRegular size={14} />}
    <span>
      {limit}
      {measured !== undefined && <span className={css.limitNow}>{t('trialsNow', { value: show(measured) })}</span>}
    </span>
  </li>
}

function StandingCard({ t, standing, figures }: Copy & { standing: Standing; figures: Figures }) {
  const { objective: { metric, label = metric, unit, baseline, target, guards }, value, holder, metrics, tried, refused, final, source, mixed } = standing
  const start = startOf(standing.objective)
  // A solution that was chosen by another measure has only its final test to show.
  const shown = value ?? final?.value
  let gain: string | undefined
  if (shown !== undefined && start !== undefined) {
    if (shown === start) gain = t('trialsSame')
    else gain = t(shown > start ? 'trialsAbove' : 'trialsBelow', { delta: gapText(t, shown - start, shown, unit, figures) })
  }
  // The check on unused data decides whether the goal was reached.
  const settled = final?.value ?? value
  const measured = final?.metrics ?? metrics
  const kept = (guard: TrialGuard) => insideGuard(guard, measured?.find(row => row.name === guard.metric)?.value)
  const remaining = distance(standing.objective, settled)
  const reached = remaining !== undefined && remaining <= 0
  const share = settled === undefined || baseline === undefined || target === undefined || target === baseline ? undefined
    : Math.min(1, Math.max(0, (settled - baseline) / (target - baseline)))
  // A final check that crossed a limit did not reach the goal, whatever its figure.
  const outcome = remaining !== undefined && !(reached && final && guards?.some(guard => !kept(guard))) && <span data-reached={reached}>
    {reached ? t('trialsReached') : t('trialsGap', { gap: gapText(t, remaining, settled!, unit, figures) })}
  </span>
  return <section className={css.standing}>
    <div className={css.figure}>
      <span className={css.measureName} title={label}>{label}</span>
      {shown === undefined ? <strong className={css.noFigure}>{t(tried ? 'trialsNoBest' : 'trialsNoResult')}</strong>
        : <span className={css.figureLine}>
          <strong className={css.hero}>{figures.value(shown, unit)}</strong>
          <span className={css.quiet}>{[t('trialsBest'), holder].filter(Boolean).join(' · ')}</span>
          {source && <Tag tone="outline">{source}</Tag>}
        </span>}
      {(gain || (outcome && final === undefined)) && <span className={css.gains}>
        {gain && <span>{gain}</span>}
        {final === undefined && outcome}
      </span>}
      {final !== undefined && <div className={css.final}>
        <span className={css.gains}><strong>{value === undefined ? t('trialFinal') : t('trialsFinal', { value: figures.value(final.value, unit) })}</strong>{outcome}</span>
        <span className={css.source}>
          <Button size="sm" className={css.link} onClick={final.locate}>{final.title}</Button>
          <span className={css.quiet}>{t(final.unchanged ? 'trialsFinalSame' : 'trialsFinalHint')}</span>
        </span>
      </div>}
      {mixed && <span className={css.mixed}>{t('trialsMixed')}</span>}
    </div>
    {(start !== undefined || target !== undefined) && <div className={css.span}>
      {share !== undefined && <div className={css.track} style={{ '--share': share * 100 + '%' } as CSSProperties} aria-hidden="true" />}
      <span>{start !== undefined && t('trialsStart') + ' ' + figures.value(start, unit)}</span>
      <span>{target !== undefined && t('trialsTarget') + ' ' + figures.value(target, unit)}</span>
    </div>}
    {!!guards?.length && <div className={css.limits}>
      <span className={css.quiet}>{t('trialsLimits')}{final && ' · ' + t('trialFinal')}</span>
      <ul>{guards.map(guard => <Limit key={guard.metric} t={t} guard={guard} metrics={measured} final={!!final} figures={figures} />)}</ul>
    </div>}
    {standing.action}
    {refused && <div className={css.refused}>
      <IconWarningOutlineRegular size={16} />
      <div>
        <Button size="sm" className={css.link} onClick={refused.locate}>{refused.title}</Button>
        {refused.reasons.map(reason => <p key={reason}>{reason}</p>)}
      </div>
    </div>}
  </section>
}

/** @param props - the goal, the standing, the current turn and the last judgment. Absent parts leave no placeholder.
 * @returns the summary above the chart.
 */
export function TrialOverview({ t, goal, standing, turn, verdict, figures }: Copy & {
  goal: string | undefined; standing: Standing | undefined; turn: Turn | undefined; verdict: Verdict | undefined; figures: Figures
}) {
  return <section className={css.overview}>
    {goal && <div className={css.goal}>
      <span className={css.quiet}>{t('trialsGoal')}</span>
      <Passage t={t} text={goal} limit={180} className={css.goalText!} />
    </div>}
    {(standing || turn || verdict) && <div className={css.summary} data-single={!standing || (!turn && !verdict)}>
      {standing && <StandingCard t={t} standing={standing} figures={figures} />}
      {(turn || verdict) && <div className={css.now}>
        {turn && <section className={css.turn}>
          <span className={css.turnMark}><StateDot state={turn.state} /></span>
          <div className={css.turnBody}>
            <strong role="status">{turn.title}</strong>
            {turn.subject && (turn.locate ? <Button size="sm" className={css.link} onClick={turn.locate}>{turn.subject}</Button>
              : <span>{turn.subject}</span>)}
            {turn.detail && <span className={css.quiet}>{turn.detail}</span>}
            {turn.warning && <span className={css.caution}><IconWarningOutlineRegular size={14} />{turn.warning}</span>}
            {turn.action}
          </div>
        </section>}
        {verdict && <section className={css.verdict}>
          <span className={css.verdictHead}><span className={css.quiet}>{t('trialsConclusion')} · {verdict.name}</span>{verdict.tag}</span>
          <Passage t={t} text={verdict.note} limit={140} />
        </section>}
      </div>}
    </div>}
  </section>
}
