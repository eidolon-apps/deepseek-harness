/** Everything recorded about one trial, in the order a reader asks for it. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, FailureNotice, IconWarningOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Trial, TrialObjective } from '../shared/trials.ts'
import type { AddRequest } from './composer.ts'
import { FileName } from './FileName.tsx'
import type { NS } from './locales.ts'
import { useAsk } from './ask.tsx'
import { Passage } from './Passage.tsx'
import { RunProgress } from './RunProgress.tsx'
import { SeriesChart } from './SeriesChart.tsx'
import { outcomeLabel } from './TrialMark.tsx'
import { TrialSamples } from './TrialSamples.tsx'
import { evidenceAddress } from './trial-evidence.ts'
import { mediaAddress } from './trial-media.ts'
import { crossingText, failureText, isRepeatable, limitText, priorAttempts } from './trial-text.ts'
import { type Figures, insideGuard, isVerifiable, trialKey, type TrialRow } from './trial-view.ts'
import css from './Trials.module.css'

type Copy = PropsLocale<typeof NS>

/** @returns one labelled part of the details. */
function Part({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return <section className={css.part} data-wide={wide}>
    <h4>{title}</h4>
    <div className={css.partBody}>{children}</div>
  </section>
}

/** @returns names and units that people chose for the measures of the goal, by metric key. */
function knownMeasures(objective: TrialObjective | undefined) {
  return new Map<string, { label?: string | undefined; unit?: string | undefined }>([
    ...objective?.guards?.map(guard => [guard.metric, guard] as const) ?? [], ...objective ? [[objective.metric, objective] as const] : [],
  ])
}

function Metrics({ t, row, base, objective, figures }: Copy & {
  row: TrialRow; base: Trial | undefined; objective: TrialObjective | undefined; figures: Figures
}) {
  const { trial } = row
  const known = knownMeasures(objective)
  const earlier = new Map(base?.metrics.map(metric => [metric.name, metric.value]))
  const compared = !!base && trial.metrics.some(metric => earlier.has(metric.name))
  // The measures that decide the outcome come first.
  const order = (name: string) => name === objective?.metric ? 0 : known.has(name) ? 1 : 2
  const rows = trial.metrics.toSorted((a, b) => order(a.name) - order(b.name))
  return <table className={css.table}>
    <thead><tr>
      <th scope="col">{t('detailMetric')}</th>
      {compared && <th scope="col">{t('trialsNumber', { number: base.number })}</th>}
      <th scope="col">{t('detailThis')}</th>
    </tr></thead>
    <tbody>{rows.map(({ name, value }) => {
      const { label = name, unit } = known.get(name) ?? {}
      const guard = objective?.guards?.find(limit => limit.metric === name)
      const before = earlier.get(name)
      return <tr key={name}>
        <th scope="row">{label}{guard && <span className={css.quiet}>{t('detailLimit', { limit: limitText(t, guard, figures) })}</span>}</th>
        {compared && <td>{before === undefined ? '–' : figures.value(before, unit)}</td>}
        <td data-crossed={guard && !insideGuard(guard, value)}><strong>{figures.value(value, unit)}</strong></td>
      </tr>
    })}</tbody>
  </table>
}

/** What a corrected record said before, newest first. */
function Replaced({ t, replaced, objective, figures }: Copy & {
  replaced: NonNullable<Trial['replaced']>; objective: TrialObjective | undefined; figures: Figures
}) {
  const known = knownMeasures(objective)
  return replaced.map(({ version, at, metrics, review }) => <div key={version} className={css.replaced}>
    {at && <time className={css.quiet} dateTime={at}>{figures.time(at)}</time>}
    <p>{metrics.map(({ name, value }) => {
      const { label = name, unit } = known.get(name) ?? {}
      return label + ' ' + figures.value(value, unit)
    }).join(' · ')}</p>
    {review && <Passage t={t} text={outcomeLabel(t, review.verdict) + ' · ' + review.note} />}
  </div>).reverse()
}

/** The worker appends its own notes after the program output, one line each. */
const NOTES = /(?:^|\n)\[Eidolon\] [^\n]*\n?$/u

function Output({ t, useResource, address, refresh }: Copy & { useResource: UseResource; address: string; refresh(address: string): void }) {
  const { status, value } = useResource<'eidolon-trial'>(address)
  const element = useRef<HTMLPreElement>(null)
  const log = value?.state === 'ready' ? value.log : undefined
  // The end of the output holds the error or the newest progress.
  useEffect(() => { if (element.current) element.current.scrollTop = element.current.scrollHeight }, [log])
  if (status === 'loading') return <div role="status" className={css.quiet}>{t('loading')}</div>
  if (log === undefined) return <FailureNotice message={t('detailUnavailable')} retryLabel={t('retry')} onRetry={() => { refresh(address) }} />
  return <>
    <pre ref={element} className={css.output} tabIndex={0} role="region" aria-label={t('detailOutput')}>{log}</pre>
    {NOTES.test(log) && <p className={css.quiet}>{t('detailOutputNotes')}</p>}
  </>
}

/** @param props - the trial, the view it belongs to and navigation to another trial.
 * `busy` is set while the AI works or waits for the user in this conversation, `fixing` while it works on this failed trial.
 * @returns its reasoning, evidence and the few actions that apply now.
 */
export function TrialDetail({ t, row, rows, sessionId, objective, figures, useResource, refresh, addRequest, locate, busy, fixing }: Copy & {
  busy: boolean; fixing: boolean; row: TrialRow; rows: readonly TrialRow[]; sessionId: SessionId
  objective: TrialObjective | undefined; figures: Figures; useResource: UseResource; refresh(address: string): void
  addRequest: AddRequest; locate(key: string): void
}) {
  const { trial, key, outcome } = row
  const { run, status, review, corrected, samples, series, files, missing, line, purpose, final } = trial
  const attempts = priorAttempts(row.prior, trial)
  const failed = status === 'failed'
  const repeatable = failed && isRepeatable(trial)
  const [reading, read] = useState(failed)
  const { ask, notice } = useAsk(t, addRequest)
  const named = ({ number, title }: Trial) => t('trialsNamed', { number, title })
  const name = named(trial)
  const parent = rows.find(other => other.key === row.parent?.key)
  const tested = final && rows.find(other => other.key === trialKey(final))
  const checked = parent?.trial.final
  const notes = { check: 'detailCheck', final: checked?.unchanged && trialKey(checked) === key ? 'detailFinalSame' : 'detailFinal', try: 'detailTry' } as const
  const prior = rows.slice(0, rows.indexOf(row))
  const best = prior.at(-1)?.best
  const before = best === undefined ? undefined : prior.findLast(other => other.trial.value === best)
  const { cause, next } = failureText(t, trial)
  const cite = (text: string, starts?: true) => { ask({ text, trial, starts }) }
  const page = (offset: number) => evidenceAddress(sessionId, { ...trial, run: run! }, offset)
  const actions = <div className={css.actions}>
    {fixing && <span className={css.working} role="status"><StateDot state="ongoing" />{t('trialFixing')}</span>}
    {repeatable && !busy && <Button size="sm" variant="outline" onClick={() => { cite(t('askRetryPrompt', { name }), true) }}>{t('askRetry')}</Button>}
    {failed && !repeatable && !busy && <Button size="sm" variant="outline" onClick={() => { cite(t('askDiagnosePrompt', { name, reason: cause })) }}>{t('askDiagnose')}</Button>}
    {(status === 'done' || status === 'stopped') && !purpose && <Button size="sm" variant="outline"
      onClick={() => { cite(t('askContinuePrompt', { name })) }}>{t('askContinue')}</Button>}
    {isVerifiable(trial) && <Button size="sm" variant="outline" onClick={() => { cite(t('askVerifyPrompt', { name })) }}>{t('askVerify')}</Button>}
    {review && (!purpose || purpose === 'final') && <Button size="sm" onClick={() => { cite(t('askWhyPrompt', { name, verdict: outcomeLabel(t, review.verdict) })) }}>{t('askWhy')}</Button>}
    {status === 'running' && <Button size="sm" variant="outline" onClick={() => { cite(t('askStopPrompt', { name })) }}>{t('askStop')}</Button>}
    {status === 'ready' && outcome !== 'approval' && <Button size="sm" variant="outline" onClick={() => { cite(t('askStartPrompt', { name }), true) }}>{t('askStart')}</Button>}
    {status === 'pending' && <Button size="sm" variant="outline" onClick={() => { cite(t('askFollowPrompt', { name })) }}>{t('askFollow')}</Button>}
  </div>
  const answers = !!samples && run && <Part wide title={t(purpose === 'try' ? 'detailTried' : 'detailSamples')}>
    {purpose !== 'try' && <p className={css.quiet}>{t('detailSamplesHint')}</p>}
    <TrialSamples key={run} t={t} useResource={useResource} page={page} refresh={refresh} file={path => mediaAddress(sessionId, { ...trial, run }, path)}
      comment={(number, input) => { cite(t('askFeedbackPrompt', { name, number, input })) }} />
  </Part>
  return <div className={css.details}>
    {failed && <div className={css.callout} data-tone="danger">
      <IconWarningOutlineRegular size={16} />
      <div><strong>{cause}</strong><p>{next}</p></div>
    </div>}
    {purpose && <p className={css.quiet}>{t(notes[purpose])}</p>}
    {purpose === 'try' && answers}
    {outcome === 'declined' && <p className={css.quiet}>{t('detailDeclined')}</p>}
    {status === 'running' && <Part title={t('detailProgress')}><p><RunProgress t={t} trial={trial} figures={figures} /></p></Part>}
    {row.crossed.length > 0 && <div className={css.callout} data-tone="danger">
      <IconWarningOutlineRegular size={16} />
      <div><strong>{t('crossedTitle')}</strong>{row.crossed.map(crossing =>
        <p key={crossing.guard.metric}>{crossingText(t, crossing, figures)}</p>)}</div>
    </div>}
    {review && <Part title={t(purpose === 'try' ? 'detailSaid' : 'detailConclusion')}>
      <Passage t={t} text={review.note} />
      {review.next && <p className={css.quiet}>{t('trialsNext')} · {review.next}</p>}
      {review.done && <p className={css.quiet}>{t('detailEnded')}</p>}
      {!!corrected?.length && <details className={css.extra}>
        <summary>{t('detailCorrected')} · {corrected.length}</summary>
        {corrected.map(({ at, verdict, note }) => <p key={at} className={css.quiet}>{(!purpose || purpose === 'final') && outcomeLabel(t, verdict) + ' · '}{note}</p>)}
      </details>}
    </Part>}
    {tested && <Part title={t('trialFinal')}>
      <p>{figures.value(final.value, objective?.unit)}</p>
      {final.unchanged && <p className={css.quiet}>{t('trialsFinalSame')}</p>}
      <Button size="sm" className={css.link} onClick={() => { locate(tested.key) }}>{named(tested.trial)}</Button>
    </Part>}
    <Part title={t('detailQuestion')}><Passage t={t} text={trial.hypothesis} /></Part>
    {(trial.change || parent || row.updated) && <Part title={t(purpose === 'final' ? 'detailTested' : 'detailChange')}>
      {trial.change && <Passage t={t} text={trial.change} />}
      {row.updated && <p className={css.quiet}>{t('trialUpdated')}</p>}
      {parent && <Button size="sm" className={css.link} onClick={() => { locate(parent.key) }}>
        {purpose === 'final' ? named(parent.trial) : t('detailBasedOn', { name: named(parent.trial) })}
      </Button>}
    </Part>}
    {row.uses.length > 0 && <Part title={t('detailUses')}>{row.uses.map(link => {
      const used = rows.find(other => other.key === link.key)
      return used && <Button key={link.key} size="sm" className={css.link} onClick={() => { locate(link.key) }}>{named(used.trial)}</Button>
    })}</Part>}
    {actions}
    {notice}
    {failed && run && trial.log && <Part wide title={t('detailOutput')}>
      <Output t={t} useResource={useResource} address={page(0)} refresh={refresh} />
    </Part>}
    {purpose !== 'try' && answers}
    {!!series?.length && <Part wide title={t('detailCurves')}><SeriesChart t={t} series={series} figures={figures} /></Part>}
    {status === 'running' && line && <Part wide title={t('detailLine')}><code className={css.line}>{line}</code></Part>}
    {trial.metrics.length > 0 && <Part wide title={t('detailMetrics')}>
      <Metrics t={t} row={row} base={parent?.trial ?? before?.trial} objective={objective} figures={figures} />
    </Part>}
    {trial.replaced && <Part wide title={t('detailReplaced')}>
      <Replaced t={t} replaced={trial.replaced} objective={objective} figures={figures} />
    </Part>}
    {missing.length > 0 && <p className={css.missing}>{t('detailMissing', { names: missing.join(' · ') })}</p>}
    {files.length > 0 && <details className={css.extra}>
      <summary>{t('detailFiles', { count: files.length })}</summary>
      <ul className={css.files}>{files.map(({ path, bytes }) => <li key={path}><FileName path={path} among={files.map(file => file.path)} /><span>{figures.size(bytes)}</span></li>)}</ul>
    </details>}
    {!failed && run && trial.log && <details className={css.extra} open={reading} onToggle={event => { read(event.currentTarget.open) }}>
      <summary>{t('detailOutput')}<span className={css.quiet}>{t('detailOutputHint')}</span></summary>
      {reading && <Output t={t} useResource={useResource} address={page(0)} refresh={refresh} />}
    </details>}
    {attempts.length > 0 && <details className={css.extra}>
      <summary>{t('detailAttempts')} · {attempts.length}</summary>
      <ul className={css.files}>{attempts.map((attempt, index) => <li key={attempt.id}>
        <span>{t('detailAttempt', { number: index + 1 })} · {attempt.status === 'failed' ? failureText(t, attempt).cause : t('trialStopped')}</span>
      </li>)}</ul>
    </details>}
    <p className={css.stamp}>
      <time dateTime={trial.at}>{figures.time(trial.at)}</time>
      {trial.seconds !== undefined && status !== 'running' && <span>{t('trialsFinished', { time: figures.duration(trial.seconds) })}</span>}
      {status === 'ready' && trial.limit !== undefined && <span>{t('detailMost', { time: figures.duration(trial.limit) })}</span>}
      {trial.gpus !== undefined && <span>{trial.gpus ? t('gpu', { count: trial.gpus }) : t('cpu')}</span>}
    </p>
  </div>
}
