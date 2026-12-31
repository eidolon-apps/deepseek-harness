/** Read-only review of one live plan. Navigation delegates to the original version and attempt controls. */
import { useMemo } from 'react'
import { Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { ArtifactCitation } from '../shared/artifacts.ts'
import { researchKey } from '../shared/research.ts'
import type { EidolonFact, EidolonPlan, EidolonWorkItem } from '../shared/training.ts'
import type { NS } from './locales.ts'
import { CheckSummary, relations, workRequirements, workState } from './Plan.tsx'
import { attemptName } from './ResearchReference.ts'
import { StudyChecks, StudyLinks, type CheckSelection, type StudyLocations } from './StudyChecks.tsx'
import { studyReview, type StudyAttempt, type StudyRecord, type StudySource } from './study-review.ts'
import canvas from './Canvas.module.css'
import css from './StudyReview.module.css'

type Copy = PropsLocale<typeof NS>
type Messages = Copy & { showRequest(request: ArtifactCitation): void }
type Navigation = Messages & {
  locations: StudyLocations
  titles: ReadonlyMap<string, string>
  openRecord(key: string, run?: string): void
}
type Review = Navigation & { records: ReadonlyMap<string, StudyRecord> }
type ReviewRow = StudyRecord & { origin: NonNullable<EidolonPlan['origins']>[number] | undefined }

/** Reading position within the current Session navigation. All content comes from the live plan. */
export type StudyReading = {
  pin?: { key: string; inspect: boolean }
  expanded?: ReadonlySet<string>
  checks?: CheckSelection
}

const fields = {
  question: 'researchQuestion', criteria: 'criteria', method: 'method', why: 'researchReason',
  'decision.conclusion': 'researchConclusion', 'decision.uncertainty': 'researchLimits',
} as const satisfies Record<EidolonFact['field'], string>

/** @param props - original user messages for each field. @returns verified links and gaps for either view. */
export function FactLinks({ item, t, showRequest }: Messages & { item: EidolonWorkItem }) {
  if (!item.facts?.length && !item.unavailableFacts?.length) return null
  const groups = Map.groupBy(item.facts ?? [], fact => fact.field)
  return <div className={canvas.inline}>
    {[...groups].flatMap(([field, facts]) => facts.map(({ message }, index) => {
      const name = t('researchFact', { field: t(fields[field]) })
      return <Button key={JSON.stringify([field, message.messageSeq])} size="sm" onClick={() => showRequest(message)}>
        {facts.length === 1 ? name : t('researchOrdinal', { name, number: index + 1 })}
      </Button>
    }))}
    {item.unavailableFacts?.map(field => <span key={field} role="status" className={canvas.metadata}>
      {t('researchFactMissing', { field: t(fields[field]) })}
    </span>)}
  </div>
}

function Measurements({ t, attempt }: Copy & { attempt: StudyAttempt }) {
  const { report, result, status } = attempt
  if (report) {
    const { rows, kept, compared, wrong } = report
    return <div className={css.measures}>
      <span>{t('retained', { rows, kept })}</span>
      {compared !== undefined && <span>{wrong === undefined
        ? t('findingCompared', { compared }) : t('reportCounts', { compared, wrong })}</span>}
      {!report.reloaded && <span className={css.warning}>{t('notReloaded')}</span>}
    </div>
  }
  if (result) return <div className={css.measurements}>
    {result.missing.length > 0 && <span className={css.warning}>{t('missingOutputs', { names: result.missing.join(', ') })}</span>}
    {result.metrics.length > 0 ? <>
      <span className={canvas.metadata}>{t('programMetrics')}</span>
      <div className={css.measures}>{result.metrics.map(({ name, value }) =>
        <span key={name}>{name} · <strong>{value}</strong></span>)}</div>
    </> : <span>{t('experimentFiles', { files: result.files.length, metrics: 0 })}</span>}
  </div>
  if (status === 'pending' || status === 'running') return null
  return <span className={canvas.metadata}>{t('studyNoReceipt')}</span>
}

function Attempt({ t, attempt, record, openRecord }: Pick<Navigation, 't' | 'openRecord'> & {
  record: StudyRecord; attempt: StudyAttempt
}) {
  const name = attemptName(record.item, attempt.run, t)!
  return <div className={css.evidence}>
    <Button size="sm" className={css.link} onClick={() => openRecord(record.key, attempt.run)}>
      <span>{name}</span><IconChevronRightOutlineRegular size={14} />
    </Button>
    <Measurements t={t} attempt={attempt} />
  </div>
}

function Citation({ source, t, records, titles, openRecord }: Review & { source: StudySource }) {
  const { key, ref } = source
  const label = t(relations[ref.relation]) + ' · ' + ref.role
  if (source.kind === 'missing') return <div className={css.evidence}>
    <span className={canvas.metadata}>{label}</span>
    <span className={css.warning}>{t('studyUnverified')}</span>
  </div>
  const title = titles.get(key)!
  switch (source.kind) {
    case 'observation': return <div className={css.evidence}>
      <span className={canvas.metadata}>{label}</span>
      <CheckSummary t={t} check={source.check} compact />
      <Button size="sm" variant="outline" onClick={() => openRecord(key)}>{t('studyCheck')}</Button>
    </div>
    case 'design': return <div className={css.evidence}>
      <span className={canvas.metadata}>{label}</span>
      <Button size="sm" className={css.link} onClick={() => openRecord(key)}>
        <span>{title}</span><IconChevronRightOutlineRegular size={14} />
      </Button>
      <span className={canvas.metadata}>{t('studyDesign')}</span>
    </div>
    case 'attempt': return <div>
      <span className={canvas.metadata}>{label} · {title}</span>
      <Attempt t={t} record={records.get(key)!} attempt={source.attempt} openRecord={openRecord} />
    </div>
    default: return assertNever(source)
  }
}

const verdicts = { supported: 'researchSupported', refuted: 'researchRefuted', unresolved: 'researchUnresolved' } as const
const judgmentLabels = { ...verdicts, unrated: 'studyUnrated' } as const
const directions = { continue: 'researchContinue', revise: 'researchRevise', wait: 'researchWait', stop: 'researchStop' } as const

// A plan can list an older version after its correction or publish several judgments together.
function judgmentOrder(rows: readonly ReviewRow[]) {
  const decisions = rows.filter(row => row.item.decision)
  const ordered = decisions.every(row => row.origin)
  if (ordered) decisions.sort((left, right) => left.origin!.revision - right.origin!.revision)
  const matching = decisions.filter(row => !row.origin?.originalGoal)
  if (!ordered || !matching.length) return { decisions, initial: matching[0] }
  const recent = matching.at(-1)!
  const previous = matching.at(-2)
  if (previous && previous.origin!.revision === recent.origin!.revision) {
    return { decisions, initial: matching.find(row => row.origin!.revision === recent.origin!.revision) }
  }
  return { decisions, initial: recent, latest: recent }
}

function Judgments({ t, titles, decisions, current, latest, inspect }: Pick<Navigation, 't' | 'titles'> & {
  decisions: readonly ReviewRow[]
  current: StudyRecord | undefined
  latest: StudyRecord | undefined
  inspect(key: string): void
}) {
  const seen = new Set(decisions.map(row => row.item.decision!.verdict ?? 'unrated'))
  return <div className={css.judgments} role="group" aria-label={t('studyJudgments')}>
    <div className={css.legend}>
      <strong>{t('studyJudgments')}</strong>
      {Array.from(seen, verdict => <span key={verdict}>
        <span className={css.mark} data-verdict={verdict} />{t(judgmentLabels[verdict])}
      </span>)}
      {decisions.some(row => row.origin?.originalGoal) && <span>
        <span className={css.earlier} />{t('studyEarlierGoal')}
      </span>}
    </div>
    <div className={css.choices}>
      {decisions.map((row, index) => {
        const verdict = row.item.decision!.verdict ?? 'unrated'
        const label = [t('studyJudgment', { number: index + 1 }), t(judgmentLabels[verdict]), titles.get(row.key)]
        const originalGoal = row.origin?.originalGoal
        if (originalGoal) label.push(t('studyEarlierGoal'), originalGoal)
        if (row === latest) label.push(t('studyLatest'))
        return <Button key={row.key} className={css.choice} size="sm" aria-label={label.join(' · ')}
          data-earlier={!!originalGoal} aria-pressed={current === row} onClick={() => inspect(row.key)}>
          <span className={css.mark} data-verdict={verdict} />{index + 1}
          {row === latest && <span>{t('studyLatest')}</span>}
        </Button>
      })}
    </div>
  </div>
}

function RecordRow({ record, plan, expanded, toggle, ...props }: Review & {
  record: ReviewRow; plan: EidolonPlan; expanded: boolean; toggle(): void
}) {
  const { t, openRecord, titles, showRequest } = props
  const { key, item, attempts, sources, corrections } = record
  const { decision, criteria, why, method, model } = item
  const ToggleIcon = expanded ? IconChevronDownOutlineRegular : IconChevronRightOutlineRegular
  const title = titles.get(key) ?? item.title
  const stated = item.facts?.some(fact => fact.field === 'decision.conclusion')
  const unavailable = item.unavailableFacts?.includes('decision.conclusion')
  const receipt = sources.some(source => source.kind === 'attempt')
  const { missing } = workRequirements(t, item, plan, titles)
  const previewGap = !decision && !!missing && !expanded
  const incomplete = attempts.filter(attempt => attempt.result?.missing.length).length
  return <li className={css.row}>
    <Button size="sm" className={css.summary} aria-expanded={expanded} onClick={toggle}>
      <span className={css.question}>
        {record.origin?.originalGoal && <span className={canvas.metadata + ' ' + css.preview}>
          {t('studyEarlierGoal')} · {record.origin.originalGoal}
        </span>}
        <strong>{title}</strong>
      </span>
      <span className={css.state}>
        {decision?.verdict && <span>{t(verdicts[decision.verdict])}</span>}
        {decision && <span>{t(directions[decision.action])}</span>}
        {unavailable && <span className={css.warning}>{t(stated ? 'studyMessagePartial' : 'studyMessageMissing')}</span>}
        {!unavailable && stated && <span>{t(receipt ? 'studyMessage' : 'studyReported')}</span>}
        {!decision && item.deliverable === 'proposal' && <span>{t('nodeProposal')}</span>}
        {item.deliverable !== 'proposal' && <span>{workState(t, item)}</span>}
        {attempts.length > 1 && <span>{t('studyAttempts', { count: attempts.length })}</span>}
        {incomplete > 0 && <span className={css.warning}>{t('studyIncomplete', { count: incomplete })}</span>}
        {!!corrections.length && <span className={css.warning}>{t('researchCorrections')}</span>}
      </span>
      {decision && <span className={css.preview}><span className={canvas.metadata}>{t('researchDecision')} · </span>{decision.conclusion}</span>}
      {previewGap && <span className={css.preview}>{t('needs', { items: missing })}</span>}
      {!decision && !previewGap && item.question !== item.title && <span className={css.preview}>{item.question}</span>}
      <ToggleIcon size={14} />
    </Button>
    {expanded && <div className={css.expanded}>
      <div className={css.heading}>
        <span className={canvas.metadata}>
          {!title.includes(item.title) && <>{item.title} · </>}{t('reuseVersion', { version: item.version })}
        </span>
        <Button size="sm" variant="outline" onClick={() => openRecord(key)}>{t('studyOpen')}</Button>
      </div>
      {sources.length > 0 && <div className={css.group}>
        <strong>{t('studySources')}</strong>
        {sources.map(source => <Citation {...props} key={JSON.stringify(source.ref)} source={source} />)}
      </div>}
      {(why || criteria || method || model || decision || missing) && <dl className={css.terms}>
        {decision && item.question !== item.title && <><dt>{t('researchQuestion')}</dt><dd>{item.question}</dd></>}
        {why && <><dt>{t('researchReason')}</dt><dd>{why}</dd></>}
        {criteria && <><dt>{t('criteria')}</dt><dd>{criteria}</dd></>}
        {missing && <><dt>{t('studyMissing')}</dt><dd>{missing}</dd></>}
        {method && <><dt>{t('method')}</dt><dd>{method}</dd></>}
        {model && <><dt>{t('sectionModels')}</dt><dd>{model}</dd></>}
        {decision && <><dt>{t('researchLimits')}</dt><dd>{decision.uncertainty}</dd></>}
        {decision?.next && <><dt>{t('researchNext')}</dt><dd>{decision.next}</dd></>}
      </dl>}
      {decision?.action === 'stop' && <span className={canvas.metadata}>{t('studyStop')}</span>}
      <StudyLinks plan={plan} item={item} {...props} />
      <FactLinks t={t} item={item} showRequest={showRequest} />
      {corrections.map(id => <Button size="sm" className={css.link} key={id} onClick={() => openRecord(id)}>
        <span>{t('revisedTo')} · {titles.get(id)}</span><IconChevronRightOutlineRegular size={14} />
      </Button>)}
      {attempts.length > 0 && <div className={css.group}>
        <strong>{t('attempts')}</strong>
        {attempts.map(attempt => <Attempt key={attempt.run} attempt={attempt} record={record} t={t} openRecord={openRecord} />)}
      </div>}
    </div>}
  </li>
}

/**
 * @param props - authorized work and callbacks for opening the matching record or original message.
 * @returns one disclosure per version. Only judgments for the current goal are promoted unless the reader selects one.
 */
export function StudyReview({ plan, reading, change, ...props }: Navigation & {
  plan: EidolonPlan; reading: StudyReading; change(value: StudyReading): void
}) {
  const { rows, records, decisions, latest, initial } = useMemo(() => {
    const origins = new Map(plan.origins?.map(origin => [researchKey(origin), origin]))
    const rows = studyReview(plan).map(row => ({ ...row, origin: origins.get(row.key) }))
    return { rows, records: new Map(rows.map(row => [row.key, row])), ...judgmentOrder(rows) }
  }, [plan])
  const { pin } = reading
  const current = decisions.find(row => row.key === pin?.key) ?? initial
  const ordered = rows.filter(row => row !== current)
  if (current) ordered.unshift(current)
  return <>
    {plan.goal.trim() && <div className={css.goal}>
      <span className={canvas.metadata}>{props.t('studyGoal')}</span>
      <strong>{plan.goal}</strong>
    </div>}
    <StudyChecks plan={plan} {...props} selection={reading.checks} change={checks => change({ ...reading, checks })} />
    {decisions.length > 0 && !initial && <div className={canvas.metadata}>{props.t('studyNoCurrentJudgment')}</div>}
    {decisions.length > 1 && <Judgments t={props.t} titles={props.titles} decisions={decisions}
      current={current} latest={latest} inspect={key => change({ ...reading, pin: { key, inspect: true } })} />}
    {ordered.length > 0 && <ul className={css.review}>
      {ordered.map(record => {
        const { key } = record
        const open = (pin?.key === key && pin.inspect) || !!reading.expanded?.has(key)
        return <RecordRow key={key} plan={plan} record={record} records={records} expanded={open} toggle={() => {
          const expanded = new Set(reading.expanded)
          if (open) expanded.delete(key)
          else expanded.add(key)
          const hold = current === record || (!current && record.item.decision && !open)
          change({ ...reading, expanded, ...hold && { pin: { key, inspect: false } } })
        }} {...props} />
      })}
    </ul>}
  </>
}
