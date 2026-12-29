/** Read-only comparison between two runs of the current Session. */
import { type ReactNode, useState } from 'react'
import { Button, FailureNotice, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  EidolonTrainingSnapshot, TrainingHead,
} from '../shared/training.ts'
import type { NS } from './locales.ts'
import { compareTraining, type TrainingComparison } from '../shared/comparison.ts'
import { CategoryResults } from './Scores.tsx'
import canvas from './Canvas.module.css'
import { matchesTarget } from './target.ts'
import { trainingAddress } from './resource.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
type Session = Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'useResource' | 'sessionId'>
type Ready = Extract<EidolonTrainingSnapshot, { state: 'empty' | 'ready' }>
type RecordView = Extract<Ready, { state: 'ready' }>

function Picker({ label, value, options, change }: {
  label: string; value: string; options: readonly { id: string; name: string }[]; change(id: string): void
}) {
  return <label className={css.field}>
    <span className={css.label}>{label}</span>
    <select value={value} title={options.find(row => row.id === value)?.name} onChange={event => { change(event.currentTarget.value) }}>
      {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select>
  </label>
}

const adjustments = {
  instruction: 'adjustInstruction', lr: 'adjustRate', epochs: 'adjustEpochs', batch: 'adjustBatch', rank: 'adjustRank',
  method: 'method', priority_label: 'adjustPriority', miss_cost: 'adjustCost', other: 'adjustOther',
} as const
const reasons = {
  record: 'mismatch', conditions: 'conditionsDiffer', denominator: 'denominatorsDiffer', evidence: 'comparisonIncomplete', sameRun: 'sameRun',
} as const
const decisions = { review: 'compareReview', hold: 'compareHold', candidate: 'compareCandidate' } as const

function Differences({ t, comparison, previous, candidate, falsePositive, supplied }: Copy & {
  supplied: boolean
  comparison: TrainingComparison; previous: string; candidate: string; falsePositive: string | undefined
}) {
  if (comparison.state !== 'ready') return <div className={css.label} role="status">
    {comparison.reasons.map(key => t(reasons[key])).join(' ')}
  </div>
  const { whole, critical, acceptance, selfTest, decision } = comparison
  const row = (label: string, { of, previous, candidate }: typeof acceptance) => {
    const delta = candidate - previous
    const difference = delta === 0 ? t('canvasSame') : t(delta > 0 ? 'canvasUp' : 'canvasDown', { count: Math.abs(delta) })
    return <tr>
      <th scope="row">{label}<span className={css.label}> · {of}</span></th>
      <td>{previous}</td><td>{candidate}</td><td className={delta > 0 ? css.warning : undefined}>{difference}</td>
    </tr>
  }
  return <>
    <table className={css.categories} aria-label={t('runComparison')}>
      <thead><tr>
        <th scope="col">{t('errorPopulation')}</th>
        <th scope="col">{previous}</th>
        <th scope="col">{candidate}</th>
        <th scope="col">{t('errorChange')}</th>
      </tr></thead>
      <tbody>
        {whole && row(t('independentAssessment'), whole)}
        {critical && row(falsePositive ? t('errorAs', { value: falsePositive }) : t('criticalErrors'), critical)}
        {row(t('canvasTest'), acceptance)}
        {comparison.acceptanceFalseAlarms && row(t('acceptanceAlarms'), comparison.acceptanceFalseAlarms)}
        {row(t('canvasDev'), selfTest)}
        {comparison.devFalseAlarms && row(t('devAlarms'), comparison.devFalseAlarms)}
      </tbody>
    </table>
    {comparison.codeChanged && <span className={css.warning}>{t('codeChanged')}</span>}
    {!whole && <span className={css.label}>{t(supplied ? 'internalPilot' : 'missingRetest')}</span>}
    {(!supplied || decision !== 'review') && <span className={decision === 'hold' ? css.warning : css.label}>{t(decisions[decision])}</span>}
  </>
}

type Runs = Session & Copy & {
  value: RecordView; record: TrainingHead; commitId: string | undefined; directory: string; refresh(address: string): void
  referenceActions(record: RecordView): ReactNode
}

/** @param props - one training record and its saved run roster.
 * @returns a comparison within the same published record, defaulting to the improved run’s original source.
 */
export function CompareRuns(props: Runs) {
  const { value: { selected, runs, record }, t } = props
  const [choice, choose] = useState<string>()
  const candidates = runs.filter(row => row.id !== selected?.id && row.status === 'done')
  const source = candidates.find(row => row.id === record.sourceRun)
  const earlier = choice ? candidates.find(row => row.id === choice) : source
  if (!selected || !candidates.length) return null
  const labels = selected.adjustments?.map(key => t(adjustments[key]))
  const caption = ({ id }: RecordView['runs'][number]) => t('run', { id })
  return <section className={css.report}>
    <div className={css.reportTitle}>
      <h3 className={css.heading}>{t('runComparison')}</h3>
      {earlier && <span className={css.label}>{caption(earlier)} → {caption(selected)}</span>}
    </div>
    {record.basedOn && labels?.length && source && earlier === source ? <div className={css.label}>
      {t('adjustedFrom', { version: record.basedOn, fields: labels.join(' · ') })}
    </div> : null}
    {earlier ? <>
      {candidates.length > 1 && <Picker label={t('compareFrom')} value={earlier.id} change={choose}
        options={candidates.map(row => ({ id: row.id, name: caption(row) }))} />}
      <RunEvidence key={earlier.id} {...props} runId={earlier.id} version={earlier.version} current={selected.id}
        label={caption(earlier)} candidate={caption(selected)} />
    </> : <div className={css.actions}>
      {choice && <span role="status">{t('canvasMissing')}</span>}
      <span>{t('compareFrom')}</span>
      {candidates.map(row => <Button size="sm" key={row.id} onClick={() => choose(row.id)}>{caption(row)}</Button>)}
    </div>}
  </section>
}

function RunEvidence({ sessionId, directory, record, commitId, value, t, useResource, refresh, runId, version, current, label, candidate, referenceActions }: Runs & {
  runId: string; version: number; current: string; label: string; candidate: string
}) {
  const target = { ownerId: record.ownerId, runId, version }
  const [expanded, expand] = useState(false)
  const address = trainingAddress(sessionId, directory, target, { ...record, commitId })
  const previous = useResource<'eidolon-training'>(address)
  if (previous.status === 'loading') return <span role="status">{t('loading')}</span>
  const source = previous.value
  if (previous.status !== 'live' || source?.state !== 'ready' || !matchesTarget(target, source)) {
    return <FailureNotice message={t('unavailable')} onRetry={() => { refresh(address) }} retryLabel={t('retry')} />
  }
  const comparison = compareTraining(source, value)
  const actions = comparison.state === 'ready' && !comparison.codeChanged && (
    (source.learning?.canDeliver && source.learning.evaluation?.run === runId)
    || (source.textRelease?.canDeliver && source.textRelease.run === runId)) &&
    referenceActions(source)
  return <>
    <Differences t={t} comparison={comparison} supplied={source.textRelease?.run === runId && value.textRelease?.run === current}
      falsePositive={value.learning?.gate?.falsePositive} previous={label} candidate={candidate} />
    {comparison.state === 'ready' && !comparison.codeChanged && value.selected?.byClass && source.selected?.byClass &&
      <CategoryResults t={t} rows={value.selected.byClass} earlier={source.selected.byClass} />}
    {actions && <div className={css.row}>
      <Button size="sm" variant="outline" className={canvas.inspect} aria-expanded={expanded} onClick={() => { expand(!expanded) }}>
        {t('referenceActions', { label })}
        {expanded ? <IconChevronUpOutlineRegular size={14} /> : <IconChevronDownOutlineRegular size={14} />}
      </Button>
    </div>}
    {expanded && actions}
  </>
}
