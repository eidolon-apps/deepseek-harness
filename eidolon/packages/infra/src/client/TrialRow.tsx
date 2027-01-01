/** One line per attempt. The whole line opens its details in place. */
import type { ReactNode } from 'react'
import { IconBranchOutlineRegular, IconChevronDownOutlineRegular, IconWarningOutlineRegular, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Trial, TrialObjective } from '../shared/trials.ts'
import type { NS } from './locales.ts'
import { RunProgress } from './RunProgress.tsx'
import { OutcomeTag, TrialMark } from './TrialMark.tsx'
import { changeText, crossingText, failureText, priorText, stateText } from './trial-text.ts'
import { figureOf, type Figures, type TrialOutcome, type TrialRow } from './trial-view.ts'
import css from './Trials.module.css'

type Copy = PropsLocale<typeof NS>

/** Closed text of one trial. */
export interface Line {
  readonly id: string
  readonly outcome: TrialOutcome
  readonly number: string
  readonly title: string
  readonly summary?: string | undefined
  readonly tags: ReactNode
  /** Nothing in this line can change the result, so it stands back. */
  readonly quiet?: boolean | undefined
  /** Every limit that was not kept, with the actual figure and the allowed one. */
  readonly crossed?: readonly string[] | undefined
  readonly note?: ReactNode
  /** Where this trial started from, with navigation to it. */
  readonly origin?: { readonly text: string; locate(): void } | undefined
  readonly value?: string | undefined
  readonly change?: string | undefined
  /** What became of earlier tries that this line stands for. */
  readonly prior?: string | undefined
}

/** @param props - text of the closed line, whether its details are open and the details themselves.
 * @returns a list item whose closed text is repeated in full by the details.
 */
export function RowLine({ line, opened, toggle, children }: { line: Line; opened: boolean; toggle(): void; children: ReactNode }) {
  const { id, outcome, number, title, summary, tags, quiet, crossed, note, origin, value, change, prior } = line
  return <li className={css.row} data-trial={id} data-open={opened} data-quiet={quiet}>
    <div className={css.rowHead}>
      <span className={css.rowMark}><TrialMark outcome={outcome} crossed={!!crossed?.length} /></span>
      <div className={css.rowMain}>
        <div className={css.rowHeading}>
          <button type="button" className={css.rowTitle} aria-expanded={opened} onClick={toggle}>
            <span className={css.rowNumber}>{number}</span><span>{title}</span>
          </button>
          {tags}
        </div>
        {!opened && (origin || summary) && <div className={css.rowSummary}>
          {origin && <button type="button" className={css.origin} onClick={origin.locate}>
            <IconBranchOutlineRegular size={12} />{origin.text}
          </button>}
          {summary}
        </div>}
        {!opened && crossed?.map(text => <p key={text} className={css.rowCrossed}><IconWarningOutlineRegular size={14} />{text}</p>)}
        {note && !opened && <p className={css.rowText}>{note}</p>}
        {prior && !opened && <p className={css.quiet}>{prior}</p>}
      </div>
      {value !== undefined && <div className={css.rowFigure}><strong>{value}</strong>{change && <span>{change}</span>}</div>}
      <IconChevronDownOutlineRegular className={css.chevron} size={14} />
    </div>
    {opened && children}
  </li>
}

function summaryOf(t: Copy['t'], { trial: { samples, review, change, hypothesis }, outcome, updated }: TrialRow): string | undefined {
  if (outcome === 'try' && samples) return t('trialsTried', { count: samples })
  // The same words as an earlier line explain nothing. Its conclusion does, and otherwise the reader learns that it was updated.
  if (updated) return review ? undefined : t('trialUpdated')
  return change ? t('trialsChange', { change }) : hypothesis
}

const PURPOSES = {
  check: { name: 'trialCheck', origin: 'trialsFrom' }, final: { name: 'trialFinal', origin: 'trialsTests' }, try: { name: 'trialTry', origin: 'trialsTries' },
} as const satisfies Record<NonNullable<Trial['purpose']>, object>

/**
 * @param t - active locale.
 * @param row - one trial.
 * @param objective - main measure.
 * @param figures - number formats.
 * @param locate - opens another trial of this list.
 * @param fixing - the AI is working on this failed trial now.
 * @returns the closed text of one trial.
 */
export function trialLine(
  t: Copy['t'], row: TrialRow, objective: TrialObjective | undefined, figures: Figures, locate: (key: string) => void, fixing: boolean,
): Line {
  const { trial, outcome, key } = row
  const provided = trial.origin === 'reported'
  const figure = figureOf(trial, objective)
  const tags = <>
    {provided && outcome === 'done' ? trial.best && <Tag tone="info">{t('trialsBest')}</Tag>
      : <OutcomeTag t={t} outcome={outcome} best={trial.best} label={stateText(t, row)} />}
    {fixing && <Tag tone="info">{t('trialFixing')}</Tag>}
    {trial.purpose && outcome !== trial.purpose && <Tag tone="outline">{t(PURPOSES[trial.purpose].name)}</Tag>}
    {trial.origin !== 'infra' && <Tag tone="outline">{t(provided ? 'trialReported' : 'trialLocal')}</Tag>}
  </>
  let note: ReactNode = trial.review?.note
  if (outcome === 'failed') note ??= failureText(t, trial).cause
  if (outcome === 'running') note = <RunProgress t={t} trial={trial} figures={figures} />
  return {
    id: key, outcome, quiet: row.aside || outcome === 'check' || outcome === 'try' || outcome === 'declined', number: t('trialsNumber', { number: trial.number }), title: trial.title,
    summary: summaryOf(t, row),
    tags,
    origin: row.parent && { text: t(trial.purpose ? PURPOSES[trial.purpose].origin : 'trialsFrom', { number: row.parent.number }), locate: () => { locate(row.parent!.key) } },
    crossed: row.crossed.map(crossing => crossingText(t, crossing, figures)), prior: [priorText(t, row), trial.replaced && t('trialRevised', { count: trial.replaced.length })].filter(Boolean).join(' · '),
    note, value: figure === undefined ? undefined : figures.value(figure, objective?.unit),
    change: outcome === 'check' ? t('trialsApart') : changeText(t, row, objective, figures),
  }
}
