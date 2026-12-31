/** The Host owns approved work and results. Local checkbox edits only propose a new scope in chat. */
import { useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { Button, Checkbox, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonPlan, EidolonPlanSource, EidolonTrainingTarget, EidolonWorkId, EidolonWorkItem, EidolonWorkReport, ResearchObservation } from '../shared/training.ts'
import { followsRun, pinnedWork, researchIndex, researchKey } from '../shared/research.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { ReportReference } from './ReportReference.tsx'
import { DraftReview } from './Playground.tsx'
import { attemptName, pendingWorkLabel, workTitles } from './ResearchReference.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
const tone: Record<EidolonWorkItem['status'], TagTone> = {
  proposed: 'neutral', blocked: 'warning', ready: 'info', running: 'info', pending: 'warning',
  done: 'neutral', failed: 'danger', stopped: 'neutral',
}
const stages = ['checking', 'preparing', 'deployed', 'submitting', 'submitted', 'queued', 'cleaning', 'executing', 'saving', 'reloading', 'releasing', 'unreachable', 'finished'] as const

/** @param t - current locale. @param item - authorized work version. @returns last observed stage or durable status. */
export function workState(t: Copy['t'], item: EidolonWorkItem) {
  const stage = stages.find(key => key === item.stage)
  if (stage && item.status === 'running') return t(stage === 'finished' ? 'checkingReceipt' : stage)
  if (item.status === 'blocked' && item.inputBlock) return t('requestBlocked')
  if (item.status === 'failed') return t('runFailed')
  if (item.status === 'pending') return pendingWorkLabel(item.stage, t)
  if (item.status === 'ready' && item.deliverable === 'standard') return t('draftStandard')
  return t(item.status)
}

const outcomes = { experiment: 'customExperiment', proposal: 'researchProposal', standard: 'writtenStandard', data: 'dataVersion', baseline: 'baselineReport' } as const
/** Wording shared by the research overview and exact item details. */
export const reverse = { use: 'usedIn', revise: 'revisedTo', replace: 'replacedWith', compare: 'comparedIn' } as const
export const relations = { use: 'planUse', revise: 'planRevise', replace: 'planReplace', compare: 'planCompare' } as const
const gaps = new Map<string, 'sourceData' | 'answerColumn' | 'predictionColumn' | 'deliverable'>([
  ['files', 'sourceData'], ['answer', 'answerColumn'], ['current', 'predictionColumn'], ['deliverable', 'deliverable'],
] as const)

/**
 * @param t - active locale.
 * @param item - the exact work version.
 * @param plan - authorized prerequisite versions and their recorded states.
 * @param names - version-specific display names.
 * @returns labels for recorded gaps and prerequisites. Proposal gaps are free text.
 */
export function workRequirements(t: Copy['t'], item: EidolonWorkItem, plan: EidolonPlan, names: ReadonlyMap<string, string>) {
  const dependency = (key: string) => item.prerequisites?.find(row => row.id === key)
  const required = (key: string) => {
    const ref = dependency(key)
    return (ref && names.get(researchKey(ref))) ?? t('canvasMissing')
  }
  const missing = item.missing.map((entry, index) => {
    if (item.deliverable === 'proposal') return entry
    const label = gaps.get(entry)
    if (!item.dependsOn.some(id => id === entry)) return label ? t(label) : entry
    // The Host lists an incomplete prerequisite before a field with the same name.
    if (label) {
      const ref = dependency(entry)
      const prior = ref && plan.items.find(row => row.id === ref.id && row.version === ref.version)
      if (prior?.status === 'done' || item.missing.indexOf(entry) < index) return t(label)
    }
    return required(entry)
  })
  return { missing: missing.join(' · '), dependencies: item.dependsOn.map(required) }
}

function Report({ report, t, actions }: Copy & { report: EidolonWorkReport; actions: ReactNode }) {
  const { rows, kept, duplicates, conflicts, missing, compared, correct, wrong, volume, path, digest, seconds } = report
  const locale = t('numberLocale')
  const { format } = new Intl.NumberFormat(locale)
  const retained = t('retained', { rows: format(rows), kept: format(kept) })
  let headline = retained
  let width: CSSProperties & { '--share': string } | undefined
  if (compared === 0) headline = t('unmeasured')
  if (compared && wrong !== undefined) {
    const ratio = wrong / compared
    const percentage = new Intl.NumberFormat(locale, {
      style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1,
      ...ratio > 0 && ratio < 0.001 ? { maximumSignificantDigits: 2 } : {},
    })
    headline = t('comparison', { count: format(compared), wrong: format(wrong), rate: percentage.format(ratio) })
    width = { '--share': String(ratio * 100) + '%' }
  }
  return <section className={css.outcome}>
    <div className={css.row}>
      <strong className={css.measure}>{headline}</strong>
      <Tag tone={report.reloaded ? 'neutral' : 'warning'}>{t(report.reloaded ? 'reloaded' : 'notReloaded')}</Tag>
    </div>
    {width && <div className={css.track} style={width} aria-hidden="true" />}
    {compared !== undefined && <div className={css.facts}>
      <span>{retained}</span>
      {!!compared && correct !== undefined && <span>{t('agreement', { count: format(correct) })}</span>}
    </div>}
    <div className={css.quality}>
      <span>{t('duplicateRows', { count: format(duplicates) })}</span>
      <span>{t('conflictRows', { count: format(conflicts) })}</span>
      <span>{t('missingRows', { count: format(missing) })}</span>
    </div>
    {actions}
    <details className={css.details}>
      <summary>{t('reportLocation')}</summary>
      <dl className={css.properties}>
        <dt>{t('runId')}</dt><dd>{report.run}</dd>
        {seconds !== undefined && <><dt>{t('duration')}</dt><dd>{t('elapsed', { count: seconds })}</dd></>}
        <dt>{t('volume')}</dt><dd>{volume}</dd>
        <dt>{t('file')}</dt><dd>{path}</dd>
        {report.indexPath && <><dt>{t('indexPath')}</dt><dd>{report.indexPath}</dd></>}
        <dt>{t('checksum')}</dt><dd>{digest}</dd>
        {report.inputs && <><dt>{t('inputDigests')}</dt><dd>{report.inputs.join('\n')}</dd></>}
        {report.implementation && <><dt>{t('programDigest')}</dt><dd>{report.implementation}</dd></>}
      </dl>
    </details>
  </section>
}

function Item({ t, item, plan, names, checked, toggle, disabled, actions, expanded }: Copy & {
  actions?: ReactNode
  /** In the research view the surrounding record supplies the heading, links and details toggle. */
  expanded?: boolean | 'cited'
  item: EidolonWorkItem
  plan: EidolonPlan
  names: ReadonlyMap<string, string>
  checked?: boolean
  toggle?(): void
  disabled?: boolean
}) {
  const { id, question, why, method, model, files, input, answer, current, status, report } = item
  const title = names.get(researchKey(item)) ?? item.title
  const { missing, dependencies } = workRequirements(t, item, plan, names)
  const changed = checked !== undefined && checked !== item.selected
  const showStatus = status !== 'proposed' && (!changed || status !== 'ready')
  const state = workState(t, item)
  const { experiment, result, inputBlock } = item
  const inline = expanded !== undefined
  const showInputs = inline && experiment && !item.run && files.length > 0
  return <article className={inline ? css.group : css.work} data-selected={checked}>
    {!inline && <header className={css.row}>
      {toggle && <Checkbox label={title} className={css.taskTitle} checked={!!checked} disabled={!!disabled} onChange={toggle} />}
      {!toggle && <h3 className={css.heading}>{title}</h3>}
      <div className={css.meta}>
        {changed && <Tag tone="info">{t(checked ? 'willSelect' : 'willRemove')}</Tag>}
        {showStatus && <Tag tone={tone[status]}>{state}</Tag>}
        <span>{t(outcomes[item.deliverable])}</span>
      </div>
    </header>}
    {!report && <div className={css.workQuestion}>
      <div>{question}</div>
      {why && <div className={css.label}>{why}</div>}
      <div className={css.meta}>
        {method && <span>{method}</span>}
        {model && <span>{model}</span>}
        {!inline && dependencies.length > 0 && <span>{t('depends', { items: dependencies.join(', ') })}</span>}
      </div>
    </div>}
    {missing && <div className={css.warning}>{t('needs', { items: missing })}</div>}
    {inputBlock && <div className={css.warning}>
      {t(inputBlock.reason === 'reserved' ? 'requestReserved' : 'requestUnverified',
        { number: inputBlock.fileIndex + 1, file: files[inputBlock.fileIndex]! })}
    </div>}
    {item.decision && <Judgment t={t} decision={item.decision} />}
    {item.deliverable === 'standard' && <div className={css.criteria}>{item.criteria}</div>}
    {experiment && <section className={css.outcome}>
      {inline && !item.run && showStatus && <div><Tag tone={tone[status]}>{state}</Tag></div>}
      {(!inline || expanded === true || !result) && <div>{t('experimentSpec', { entry: experiment.entry, seconds: experiment.seconds, gpus: experiment.gpus })}</div>}
      {showInputs && <div>{t('sourceData')} · {files.join(', ')}</div>}
      {result && <>
        <div>{t('experimentFiles', { files: result.files.length, metrics: result.metrics.length })}</div>
        {result.missing.length > 0 && <div className={css.warning}>{t('missingOutputs', { names: result.missing.join(', ') })}</div>}
        {result.metrics.length > 0 && <>
          <div className={css.label}>{t('programMetrics')}</div>
          <div className={css.facts}>{result.metrics.map(row =>
            <div key={row.name}>{row.name} · {row.value}</div>)}</div>
        </>}
      </>}
    </section>}
    {!report && actions}
    {report && <Report t={t} report={report} actions={actions} />}
    {expanded !== false && <ItemDetails t={t} inline={expanded === true}>
      <dl className={css.properties}>
        {expanded === 'cited' && experiment && result && <><dt>{t('details')}</dt>
          <dd>{t('experimentSpec', { entry: experiment.entry, seconds: experiment.seconds, gpus: experiment.gpus })}</dd></>}
        <dt>{t('workHeading')}</dt><dd>{t('itemVersion', { id })}</dd>
        {report && <>
          <dt>{t('decisionHeading')}</dt><dd>{question}{why && <div className={css.label}>{why}</div>}</dd>
          {method && <><dt>{t('methodHeading')}</dt><dd>{method}</dd></>}
          {model && <><dt>{t('sectionModels')}</dt><dd>{model}</dd></>}
          {dependencies.length > 0 && <><dt>{t('workHeading')}</dt><dd>{t('depends', { items: dependencies.join(', ') })}</dd></>}
        </>}
        {item.unit && <><dt>{t('unit')}</dt><dd>{item.unit}</dd></>}
        {item.criteria && item.deliverable !== 'standard' && <><dt>{t('criteria')}</dt><dd>{item.criteria}</dd></>}
        {files.length > 0 && !showInputs && <><dt>{t('sourceData')}</dt><dd>{files.join('\n')}</dd></>}
        {!!input?.length && <><dt>{t('inputColumns')}</dt><dd>{input.join(', ')}</dd></>}
        {answer && <><dt>{t('answerColumn')}</dt><dd>{answer}</dd></>}
        {current && <><dt>{t('predictionColumn')}</dt><dd>{current}</dd></>}
        {experiment && <><dt>{t('expectedFiles')}</dt><dd>{experiment.outputs.join('\n')}</dd></>}
        {result && <>
          <dt>{t('duration')}</dt><dd>{t('elapsed', { count: result.seconds })}</dd>
          <dt>{t('volume')}</dt><dd>{result.volume}</dd>
          <dt>{t('checksum')}</dt><dd>{result.digest}</dd>
          <dt>{t('file')}</dt><dd>{result.files.map(file =>
            <div key={file.path}>{result.run}/outputs/{file.path} · {file.bytes} B · {file.digest}</div>)}</dd>
        </>}
        {item.attempts && <><dt>{t('priorAttempts')}</dt><dd>{item.attempts.map(row =>
          <div key={row.run}>{t(row.status === 'failed' ? 'runFailed' : 'stopped')} · {row.run} {row.result?.digest}</div>)}</dd></>}
        {item.run && !report && <><dt>{t('runId')}</dt><dd>{item.run}</dd></>}
      </dl>
    </ItemDetails>}
  </article>
}

function ItemDetails({ t, inline, children }: Copy & { inline: boolean; children: ReactNode }) {
  return inline ? children : <details className={css.details}><summary>{t('details')}</summary>{children}</details>
}

/**
 * @param plan - latest items followed by older revisions.
 * @param t - locale for scope and attempt labels.
 * @returns current scope choices and names for explicit links to earlier decisions.
 */
export function planItems(plan: EidolonPlan, t: Copy['t']) {
  const names = workTitles(plan, t)
  const { records, successors } = researchIndex(plan)
  const latest = [...Map.groupBy(plan.items, item => item.id).values()].map(group => group[0]!)
  function describe(source: EidolonPlanSource, downstream?: EidolonWorkItem) {
    const title = names.get(researchKey(downstream ?? source)) ?? t('canvasMissing')
    const label = [t((downstream ? reverse : relations)[source.relation]), source.role, title].join(' · ')
    if (!source.run) return label
    const original = records.get(researchKey(source))
    const attempt = original && 'deliverable' in original && attemptName(original, source.run, t)
    return label + ' · ' + (attempt || t('canvasMissing'))
  }
  return { names, latest, describe, successors }
}

const labels = [
  ['rows', 'canvasRows'], ['columns', 'observedColumns'], ['emptyCells', 'observedEmpty'], ['filtered', 'observedFiltered'],
  ['instructionRows', 'observedInstructions'], ['repeatedInputs', 'observedRepeats'], ['conflicts', 'canvasConflicts'],
] as const
const measures = new Map<string, typeof labels[number][1]>(labels)
const verdicts = { supported: 'researchSupported', refuted: 'researchRefuted', unresolved: 'researchUnresolved' } as const
const directions = { continue: 'researchContinue', revise: 'researchRevise', wait: 'researchWait', stop: 'researchStop' } as const

/** @param props - an analysis with explicit evidence limits. @returns a recommendation without an execution action. */
export function Judgment({ t, decision }: Copy & { decision: NonNullable<EidolonWorkItem['decision']> }) {
  return <div className={css.group}>
    <div className={css.row}><span className={css.label}>{t('researchDecision')}</span>
      {decision.verdict && <Tag tone="neutral">{t(verdicts[decision.verdict])}</Tag>}
      <Tag tone="neutral">{t(directions[decision.action])}</Tag></div>
    <strong>{decision.conclusion}</strong>
    <div>{t('researchLimits')} · {decision.uncertainty}</div>
    {decision.next && <div>{t('researchNext')} · {decision.next}</div>}
  </div>
}

/** @param t - active locale. @param check - recorded measurements. @returns which rows were counted. */
export function measurementScope(t: Copy['t'], check: ResearchObservation) {
  const { inspection } = check
  if (!inspection) return t('sourceCheck')
  if (inspection.on === 'training') return t(inspection.filters ? 'checkFilteredTraining' : 'checkTraining')
  return t(inspection.filters ? 'checkFilteredSource' : 'checkSource')
}

/** @param props - measurements and active locale. @returns independent evidence without execution controls. */
export function CheckSummary({ t, check, compact }: Copy & { check: ResearchObservation; compact?: boolean }) {
  const { id, title, measurements } = check
  return <div className={css.group}>
    <div className={css.row}><strong>{title}</strong><span className={css.label}>{measurementScope(t, check)}</span></div>
    <div className={css.facts}>{measurements.map(({ name, value }) => {
      const label = measures.get(name)
      return <div key={name}>{label ? t(label) : name} · {value.toLocaleString(t('numberLocale'))}</div>
    })}</div>
    {!compact && <details className={css.details}>
      <summary>{t('details')}</summary>
      <dl className={css.properties}>
        <dt>{t('workHeading')}</dt><dd>{t('itemVersion', { id })}</dd>
        <dt>{t('checksum')}</dt><dd>{check.digest}</dd>
        {check.inspection?.on === 'training' && <><dt>{t('checkTrainingDigest')}</dt><dd>{check.inspection.trainingDigest}</dd></>}
      </dl>
    </details>}
  </div>
}

/**
 * @param props - a published reference to one terminal attempt of this version.
 * @returns read-only evidence for that attempt, excluding subsequent results and execution actions.
 */
export function CitedWork({ t, item, run, plan, names, titled }: Copy & {
  item: EidolonWorkItem; run: string; plan: EidolonPlan; names: ReadonlyMap<string, string>; titled?: boolean
}) {
  const pinned = followsRun(item, run) ? item : pinnedWork(item, run)
  if (!pinned) return <div role="status">{t('canvasMissing')}</div>
  if (titled) return <Item t={t} plan={plan} item={pinned} names={names} expanded="cited" />
  return <div className={css.group}>
    <div className={css.label}>{attemptName(item, run, t)}</div>
    <Item t={t} plan={plan} item={pinned} names={names} />
  </div>
}

interface PlanProps extends Copy {
  plan: EidolonPlan
  address: string
  prepareDraft: PrepareDraft
  live: boolean
  target: EidolonTrainingTarget | undefined
  choose(target: EidolonTrainingTarget): void
}

function workAction(item: EidolonWorkItem, current: boolean, changed: boolean) {
  if (item.deliverable === 'proposal') return 'planDiscuss'
  if (item.experiment && item.status === 'pending') return 'experimentFollow'
  if (!current || !item.selected || item.missing.length || changed) return
  if (item.inputBlock) return 'reviewInputs'
  if (!item.experiment) return
  if (item.status === 'ready') return 'experimentStart'
  if (item.status === 'failed' || item.status === 'stopped') return 'experimentRetry'
}

/**
 * @param props - work from the current authorized plan. The surrounding view owns all navigation.
 * @returns execution scope, restrictions and results without requiring a second expansion.
 */
export function TrailWork({ item, plan, address, prepareDraft, t, names, expanded }: Copy & {
  item: EidolonWorkItem; plan: EidolonPlan; address: string; prepareDraft: PrepareDraft
  names: ReadonlyMap<string, string>; expanded: boolean
}) {
  const current = plan.items.find(row => row.id === item.id)?.version === item.version
  const label = workAction(item, current, false)
  return <Item t={t} plan={plan} item={item} names={names} expanded={expanded} actions={<>
    {label && <WorkAction key={JSON.stringify([address, researchKey(item), label, item.run, item.inputBlock])}
      t={t} item={item} label={label} plan={plan} address={address} prepareDraft={prepareDraft} />}
    {current && (item.result || item.report) &&
      <ReportReference key={item.run} t={t} address={address} prepareDraft={prepareDraft} item={item} plan={plan} />}
  </>} />
}

type WorkActionProps = Pick<PlanProps, 't' | 'plan' | 'address' | 'prepareDraft'> & {
  item: EidolonWorkItem; label: NonNullable<ReturnType<typeof workAction>>
}

function WorkAction(props: WorkActionProps) {
  const request = props.label === 'experimentStart' || props.label === 'experimentRetry'
  const interaction = props.prepareDraft.interaction
  return request && interaction
    ? <RequestAction {...props} interaction={interaction} />
    : <DraftAction {...props} request={request} />
}

function RequestAction({ interaction, ...props }: WorkActionProps & { interaction: NonNullable<PrepareDraft['interaction']> }) {
  const pending = useSyncExternalStore(interaction.subscribe, interaction.getSnapshot)
  return pending === 'approval'
    ? <div role="status" className={css.label}>{props.t('approvalInChat')}</div>
    : <DraftAction {...props} request />
}

function DraftAction({ t, plan, address, prepareDraft, item, label, request }: WorkActionProps & { request: boolean }) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const discuss = () => {
    const { ownerId } = plan
    const key = researchKey(item)
    const name = workTitles(plan, t).get(key) ?? item.title
    const attempt = item.run && attemptName(item, item.run, t)
    const body = [name, attempt].filter(Boolean).join(' · ')
    const quote = '[train_plan ' + key + (item.run ? ' run ' + item.run : '') + ']'
    report(prepareDraft(t(`${label}Prompt`, { name }), {
      ownerId, address, target: { ownerId, version: item.version, itemId: item.id },
      ...request && { requestExecution: true },
      research: true, quote, quoteSummary: { body },
    }))
  }
  return <>
    <Button size="sm" variant="outline" onClick={discuss}>{t(label)}</Button>
    <DraftReview t={t} draft={draft} report={report} />
  </>
}

/**
 * Keep unsaved checkbox changes local to one revision. Prior item versions are read-only.
 * @param props - authenticated snapshot, current navigation and a local draft command.
 * @returns a selectable plan or the exact version requested by result metadata.
 */
export function Plan({ t, plan, address, prepareDraft, live, target, choose }: PlanProps) {
  const [changes, edit] = useState<ReadonlySet<EidolonWorkId>>(new Set())
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const { names, latest, describe, successors } = planItems(plan, t)
  const onward = (id: string, version: number) => {
    const links = successors.get(id + '@' + String(version))
    if (!links) return null
    return <div className={css.group}>
      <span className={css.label}>{t('researchUsedBy')}</span>
      {links.map(({ item, source }) =>
        <Button key={JSON.stringify([item.id, item.version, source.run, source.role])} className={css.choice}
          onClick={() => { choose({ ownerId: plan.ownerId, itemId: item.id, version: item.version }) }}>
          {describe(source, item)}
        </Button>)}
    </div>
  }
  const actions = (item: EidolonWorkItem) => {
    const current = live && latest.includes(item)
    const reference = current && <ReportReference t={t} address={address} prepareDraft={prepareDraft} item={item} plan={plan} />
    const reportOnly = item.deliverable !== 'proposal' && !item.experiment
    if (reportOnly && !item.sources?.length && !item.inputBlock) return reference
    const label = workAction(item, current, changes.has(item.id))
    return <div className={css.group}>
      {item.sources?.map(ref => {
        const key = JSON.stringify([ref.id, ref.version, ref.run, ref.role])
        if (ref.run) {
          const source = plan.items.find(row => row.id === ref.id && row.version === ref.version)
          return <details key={key} className={css.details}>
            <summary>{describe(ref)}</summary>
            {source ? <CitedWork t={t} plan={plan} item={source} run={ref.run} names={names} /> : t('canvasMissing')}
          </details>
        }
        return <Button key={key} className={css.choice}
          onClick={() => { choose({ ownerId: plan.ownerId, itemId: ref.id, version: ref.version }) }}>
          {describe(ref)}
        </Button>
      })}
      {live && label && <WorkAction key={JSON.stringify([address, researchKey(item), label, item.run, item.inputBlock])}
        t={t} item={item} label={label} plan={plan} address={address} prepareDraft={prepareDraft} />}
      {(reportOnly || item.result) && reference}
    </div>
  }
  if (target?.itemId) {
    const check = plan.observations?.find(row => row.id === target.itemId && row.version === target.version)
    if (check) return <><CheckSummary t={t} check={check} />{onward(check.id, check.version)}</>
    const saved = plan.items.find(item => item.id === target.itemId && item.version === target.version)
    return saved && <>
      <Item t={t} plan={plan} item={saved} names={names} actions={actions(saved)} />
      {onward(saved.id, saved.version)}
    </>
  }
  const checks = plan.observations?.map(check =>
    <CheckSummary key={check.id + '@' + String(check.version)} t={t} check={check} />)
  if (!plan.revision) return <section className={css.group}>{checks}</section>
  const checked = (item: EidolonWorkItem) => item.selected !== changes.has(item.id)
  const selectable = latest.filter(item => item.deliverable !== 'proposal')
  const selected = selectable.filter(checked)
  const preview = () => {
    const scope = t(selected.length ? 'scopePrompt' : 'noSelection')
    const lines = selected.map(item => names.get(researchKey(item)) ?? item.title)
    report(prepareDraft([scope, ...lines].join('\n'), { ownerId: plan.ownerId, revision: plan.revision, address,
      research: true, quote: '[train_plan revision ' + plan.revision + '] ' + selected.map(researchKey).join(', '),
      quoteSummary: { body: plan.goal, detail: t('pinnedEvidence') } }))
  }
  return <section className={css.group}>
    <div className={css.row}>
      <h3 className={css.heading}>{t('planTitle')}</h3>
      {selectable.length > 0 && <span className={css.label}>{t(changes.size ? 'proposedScope' : 'scope', { count: selected.length, total: selectable.length })}</span>}
    </div>
    <div className={css.goal}>{plan.goal}</div>
    {checks?.length ? <details className={css.details}><summary>{t('sourceCheck')} · {checks.length}</summary>{checks}</details> : null}
    {selectable.length > 0 && <div className={css.row}>
      <span className={css.scopeHint}>{t(live ? 'scopeHint' : 'planRecorded')}</span>
      {live && <Button size="sm" variant="outline" disabled={changes.size === 0} onClick={preview}>{t('previewScope')}</Button>}
    </div>}
    <DraftReview t={t} draft={draft} report={report} />
    <div className={css.tasks}>
      {latest.map(item =>
        <Item key={item.id} t={t} plan={plan} item={item} names={names} disabled={!live}
          actions={actions(item)}
          {...live && item.deliverable !== 'proposal' && { checked: checked(item), toggle: () => {
            const next = new Set(changes)
            if (!next.delete(item.id)) next.add(item.id)
            edit(next)
            report(undefined)
          } }} />)}
    </div>
  </section>
}
