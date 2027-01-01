/** Everything recorded in one conversation: the goal, the best result, whose turn it is, each trial and the files that were read. */
import { useEffect, useEffectEvent, useId, useRef, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PlaygroundLink } from '../shared/links.ts'
import type { TrainingSnapshot } from '../shared/training.ts'
import type { TrialObjective } from '../shared/trials.ts'
import { useAsk } from './ask.tsx'
import type { AddRequest } from './composer.ts'
import type { NS } from './locales.ts'
import { SeenFiles } from './SeenFiles.tsx'
import { TrialChart } from './TrialChart.tsx'
import { TrialDetail } from './TrialDetail.tsx'
import { OutcomeTag } from './TrialMark.tsx'
import { type Standing, TrialOverview } from './TrialOverview.tsx'
import { RowLine, trialLine } from './TrialRow.tsx'
import { crossingText } from './trial-text.ts'
import { currentMoment, type Figures, isVerifiable, latestReview, passedOver, trialKey, type TrialRow } from './trial-view.ts'
import { turnOf } from './turn.tsx'
import type { Waiting } from './waiting.ts'
import css from './Trials.module.css'

/** What the reader opened and where they are. It outlives this view, so a look at the map changes nothing. */
export interface Reading {
  readonly opened: ReadonlySet<string>
  change(opened: ReadonlySet<string>): void
  /** Link that was already brought into view. */
  readonly landed: { current: PlaygroundLink | undefined }
}

type Props = PropsLocale<typeof NS> & {
  snapshot: Extract<TrainingSnapshot, { state: 'ready' }>
  rows: readonly TrialRow[]; figures: Figures; sessionId: SessionId
  useResource: UseResource
  /** Reads the output or answers of a trial again. */
  refresh(address: string): void
  addRequest: AddRequest
  /** The AI works in this conversation. */
  busy: boolean
  waiting: Waiting | undefined
  /** Trial or file to bring into view once. */
  link: PlaygroundLink | undefined
  reading: Reading
}

/** The best trial with its final check, and the better one that a limit ruled out. */
function standingOf(
  { t, rows, figures }: Pick<Props, 't' | 'rows' | 'figures'>, objective: TrialObjective, locate: (key: string) => void,
  verify: (row: TrialRow) => ReactNode,
): Standing {
  const row = rows.find(({ trial }) => trial.best)
  const best = row?.trial
  const final = best?.final
  const tested = final && rows.find(other => other.key === trialKey(final))
  const refused = passedOver(rows, objective)
  return {
    objective, value: best?.value, holder: best && t('trialsNumber', { number: best.number }), metrics: best?.metrics,
    source: best && best.origin !== 'infra' ? t(best.origin === 'local' ? 'trialLocal' : 'trialReported') : undefined,
    mixed: best && rows.some(({ trial }) => trial.value !== undefined && trial.origin !== best.origin),
    final: tested && {
      value: final.value, unchanged: final.unchanged, title: t('trialsNumber', { number: tested.trial.number }),
      metrics: tested.trial.metrics, locate: () => { locate(tested.key) },
    },
    tried: rows.some(({ trial: { status, purpose } }) => status === 'done' && purpose !== 'check' && purpose !== 'try'),
    action: row && (isVerifiable(row.trial) || (row.trial.origin === 'infra' && tested?.trial.samples)) && verify(row),
    refused: refused && {
      title: t(best ? 'refusedTitle' : 'refusedOnly', { number: refused.trial.number, value: figures.value(refused.trial.value!, objective.unit) }),
      reasons: refused.crossed.map(crossing => crossingText(t, crossing, figures)), locate: () => { locate(refused.key) },
    },
  }
}

/** @param props - recorded work, its rows and what the reader opened.
 * @returns the list view. New results update it in place and never close an open row.
 */
export function TrialsView(props: Props) {
  const { t, snapshot, rows, figures, sessionId, useResource, refresh, addRequest, busy, waiting, link, reading } = props
  const { goal, objective, looks } = snapshot
  const id = useId()
  const view = useRef<HTMLDivElement>(null)
  const next = useAsk(t, addRequest)
  const verifying = useAsk(t, addRequest)
  const { opened, change, landed } = reading
  const toggle = (key: string) => {
    const changed = new Set(opened)
    if (!changed.delete(key)) changed.add(key)
    change(changed)
  }
  const show = (row: HTMLElement | null | undefined, focus: HTMLElement | null | undefined = row) => {
    row?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    focus?.focus({ preventScroll: true })
  }
  const locate = (key: string) => {
    if (!opened.has(key)) change(new Set([...opened, key]))
    const row = view.current?.querySelector<HTMLElement>(`[data-trial="${CSS.escape(key)}"]`)
    show(row, row?.querySelector('button'))
  }
  const wanted = link && 'trial' in link ? trialKey(link.trial) : undefined
  // A trial that was changed after it failed is shown by its newer form.
  const row = wanted && rows.find(({ key, prior }) => key === wanted || prior.some(trial => trialKey(trial) === wanted))?.key
  const file = link && 'look' in link ? looks.find(({ scope }) => scope === link.look)?.file : undefined
  const land = useEffectEvent(() => {
    if (landed.current === link) return
    landed.current = link
    if (row) locate(row)
    else show(view.current?.querySelector<HTMLElement>(`[data-file="${CSS.escape(file!)}"]`))
  })
  // A link can arrive before the record that it names.
  useEffect(() => { if (row || file) land() }, [link, row, file])

  const moment = currentMoment(rows, objective)
  const repaired = busy && !waiting && moment?.kind === 'failed' ? moment.row.key : undefined
  const onlyRead = !rows.length && !objective && looks.length > 0
  const reviewed = latestReview(rows)
  const standing = objective && standingOf(props, objective, locate, ({ trial }) => !busy && !waiting && <div className={css.actions}>
    <Button size="sm" variant="outline" onClick={() => {
      verifying.ask({ text: t('askVerifyPrompt', { name: t('trialsNamed', { number: trial.number, title: trial.title }) }), trial })
    }}>{t('askVerify')}</Button>
    {verifying.notice}
  </div>)
  return <div className={css.view} ref={view}>
    <TrialOverview t={t} goal={goal} standing={standing} figures={figures}
      turn={turnOf(t, { rows, objective, busy, waiting, reading: onlyRead }, figures, locate, next)}
      verdict={reviewed?.trial.review && { name: t('trialsNumber', { number: reviewed.trial.number }), note: reviewed.trial.review.note,
        tag: <OutcomeTag t={t} outcome={reviewed.outcome} /> }} />
    {objective && <TrialChart t={t} rows={rows} objective={objective} figures={figures} open={locate} />}
    {rows.length > 0 && <section className={css.section} aria-labelledby={id}>
      <h3 id={id} className={css.sectionTitle}>{t('trialsList')}<span className={css.count}>{rows.length}</span></h3>
      <ul className={css.rows}>{rows.toReversed().map(entry => <RowLine key={entry.key} opened={opened.has(entry.key)} toggle={() => { toggle(entry.key) }}
        line={trialLine(t, entry, objective, figures, locate, entry.key === repaired)}>
        <TrialDetail t={t} row={entry} rows={rows} sessionId={sessionId} objective={objective} figures={figures} useResource={useResource}
          refresh={refresh} addRequest={addRequest} locate={locate} busy={busy || !!waiting} fixing={entry.key === repaired} />
      </RowLine>)}</ul>
    </section>}
    <SeenFiles t={t} looks={looks} open={onlyRead || !!file} figures={figures} />
  </div>
}
