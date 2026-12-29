/** The Host owns approved work and results. Local checkbox edits only propose a new scope in chat. */
import { useState, type CSSProperties, type ReactNode } from 'react'
import { Button, Checkbox, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonPlan, EidolonPlanSource, EidolonTrainingTarget, EidolonWorkId, EidolonWorkItem, EidolonWorkReport } from '../shared/training.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { ReportReference } from './ReportReference.tsx'
import { DraftReview } from './Playground.tsx'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
const tone: Record<EidolonWorkItem['status'], TagTone> = {
  proposed: 'neutral', blocked: 'warning', ready: 'info', running: 'info', pending: 'warning',
  done: 'neutral', failed: 'danger', stopped: 'neutral',
}
const stages = ['checking', 'preparing', 'submitting', 'submitted', 'queued', 'cleaning', 'executing', 'saving', 'reloading', 'releasing', 'unreachable', 'finished'] as const

/** @param t - current locale. @param item - authorized work version. @returns last observed stage or durable status. */
export function workState(t: Copy['t'], item: EidolonWorkItem) {
  const stage = stages.find(key => key === item.stage)
  if (stage && item.status === 'running') return t(stage)
  if (item.status === 'failed') return t('runFailed')
  if (item.status === 'pending') return t('pendingWork')
  if (item.status === 'ready' && item.deliverable === 'standard') return t('draftStandard')
  return t(item.status)
}

const outcomes = { experiment: 'customExperiment', proposal: 'researchProposal', standard: 'writtenStandard', data: 'dataVersion', baseline: 'baselineReport' } as const
const relations = { use: 'planUse', revise: 'planRevise', replace: 'planReplace', compare: 'planCompare' } as const
const gaps = new Map<string, 'sourceData' | 'answerColumn' | 'predictionColumn' | 'deliverable'>([
  ['files', 'sourceData'], ['answer', 'answerColumn'], ['current', 'predictionColumn'], ['deliverable', 'deliverable'],
] as const)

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

function Item({ t, item, names, checked, toggle, disabled, actions }: Copy & {
  actions?: ReactNode
  item: EidolonWorkItem
  names: ReadonlyMap<string, string>
  checked?: boolean
  toggle?(): void
  disabled?: boolean
}) {
  const { id, version, title, question, why, method, model, files, input, answer, current, status, report } = item
  const missing = item.missing.map(entry => {
    const label = gaps.get(entry)
    return label ? t(label) : names.get(entry) ?? entry
  })
  const dependencies = item.dependsOn.map(key => names.get(key) ?? key)
  const changed = checked !== undefined && checked !== item.selected
  const showStatus = status !== 'proposed' && (!changed || status !== 'ready')
  const state = workState(t, item)
  const { experiment, result } = item
  return <article className={css.work} data-selected={checked}>
    <header className={css.row}>
      {toggle && <Checkbox label={title} className={css.taskTitle} checked={!!checked} disabled={!!disabled} onChange={toggle} />}
      {!toggle && <h3 className={css.heading}>{title}</h3>}
      <div className={css.meta}>
        {changed && <Tag tone="info">{t(checked ? 'willSelect' : 'willRemove')}</Tag>}
        {showStatus && <Tag tone={tone[status]}>{state}</Tag>}
        <span>{t(outcomes[item.deliverable])} · {t('decisionVersion', { version })}</span>
      </div>
    </header>
    {!report && <div className={css.workQuestion}>
      <div>{question}</div>
      {why && <div className={css.label}>{why}</div>}
      <div className={css.meta}>
        {method && <span>{method}</span>}
        {model && <span>{model}</span>}
        {dependencies.length > 0 && <span>{t('depends', { items: dependencies.join(', ') })}</span>}
      </div>
    </div>}
    {missing.length > 0 && <div className={css.warning}>{t('needs', { items: missing.join(', ') })}</div>}
    {item.deliverable === 'standard' && <div className={css.criteria}>{item.criteria}</div>}
    {experiment && <section className={css.outcome}>
      <div>{t('experimentSpec', { entry: experiment.entry, seconds: experiment.seconds, gpus: experiment.gpus })}</div>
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
    {(item.deliverable === 'proposal' || experiment) && actions}
    {report && <Report t={t} report={report} actions={actions} />}
    <details className={css.details}>
      <summary>{t('details')}</summary>
      <dl className={css.properties}>
        <dt>{t('workHeading')}</dt><dd>{t('itemVersion', { id, version })}</dd>
        {report && <>
          <dt>{t('decisionHeading')}</dt><dd>{question}{why && <div className={css.label}>{why}</div>}</dd>
          {method && <><dt>{t('methodHeading')}</dt><dd>{method}</dd></>}
          {model && <><dt>{t('sectionModels')}</dt><dd>{model}</dd></>}
          {dependencies.length > 0 && <><dt>{t('workHeading')}</dt><dd>{t('depends', { items: dependencies.join(', ') })}</dd></>}
        </>}
        {item.unit && <><dt>{t('unit')}</dt><dd>{item.unit}</dd></>}
        {item.criteria && item.deliverable !== 'standard' && <><dt>{t('criteria')}</dt><dd>{item.criteria}</dd></>}
        {files.length > 0 && <><dt>{t('sourceData')}</dt><dd>{files.join('\n')}</dd></>}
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
    </details>
  </article>
}

/**
 * @param plan - latest items followed by older revisions.
 * @returns each current task once, its readable name, and previous versions for the history disclosure.
 */
export function planItems(plan: EidolonPlan) {
  const names = new Map<string, string>()
  const titles = new Map<string, string>()
  const latest: EidolonWorkItem[] = []
  const history: EidolonWorkItem[] = []
  for (const item of plan.items) {
    titles.set(`${item.id}@${item.version}`, item.title)
    if (names.has(item.id)) history.push(item)
    else {
      names.set(item.id, item.title)
      latest.push(item)
    }
  }
  function describe(t: Copy['t'], { id, version, role, relation }: EidolonPlanSource) {
    const title = titles.get(`${id}@${version}`) ?? id
    return [t(relations[relation]), role, title, t('decisionVersion', { version })].join(' · ')
  }
  return { names, latest, history, describe }
}

interface PlanProps extends Copy {
  plan: EidolonPlan
  address: string
  prepareDraft: PrepareDraft
  live: boolean
  target: EidolonTrainingTarget | undefined
  choose(target: EidolonTrainingTarget): void
}

/**
 * Keep unsaved checkbox changes local to one revision. Prior item versions are read-only.
 * @param props - authenticated snapshot, current navigation and a local draft command.
 * @returns a selectable plan or the exact version requested by result metadata.
 */
export function Plan({ t, plan, address, prepareDraft, live, target, choose }: PlanProps) {
  const [changes, edit] = useState<ReadonlySet<EidolonWorkId>>(new Set())
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const { names, latest, history, describe } = planItems(plan)
  const actions = (item: EidolonWorkItem) => {
    const current = live && latest.includes(item)
    const reference = current && <ReportReference t={t} address={address} prepareDraft={prepareDraft} item={item} plan={plan} />
    if (item.deliverable !== 'proposal' && !item.experiment) return reference
    const { id, version, status, run } = item
    const action = !item.experiment ? 'planDiscuss' : status === 'pending' ? 'experimentFollow'
      : !current || !item.selected || item.missing.length || changes.has(id) ? undefined
        : status === 'ready' ? 'experimentStart' : (status === 'failed' || status === 'stopped') ? 'experimentRetry' : undefined
    const discuss = () => report(prepareDraft(action === 'experimentFollow' || action === 'experimentRetry'
      ? t(action === 'experimentFollow' ? 'experimentFollowPrompt' : 'experimentRetryPrompt', { id, version, run: run! })
      : t(action === 'experimentStart' ? 'experimentStartPrompt' : 'planDiscussPrompt', { id, version }),
      { ownerId: plan.ownerId, address, target: { ownerId: plan.ownerId, version: item.version, itemId: item.id } }))
    return <div className={css.group}>
      {item.sources?.map(ref =>
        <Button key={JSON.stringify([ref.id, ref.version, ref.role])} className={css.choice}
          onClick={() => { choose({ ownerId: plan.ownerId, itemId: ref.id, version: ref.version }) }}>
          {describe(t, ref)}
        </Button>)}
      {live && action && <Button size="sm" variant="outline" onClick={discuss}>{t(action)}</Button>}
      {item.result && reference}
    </div>
  }
  if (target?.itemId) {
    const saved = plan.items.find(item => item.id === target.itemId && item.version === target.version)
    return saved && <>
      <Item t={t} item={saved} names={names} actions={actions(saved)} />
      <DraftReview t={t} draft={draft} report={report} />
    </>
  }
  const checked = (item: EidolonWorkItem) => item.selected !== changes.has(item.id)
  const selectable = latest.filter(item => item.deliverable !== 'proposal')
  const selected = selectable.filter(checked)
  const preview = () => {
    const scope = t(selected.length ? 'scopePrompt' : 'noSelection', { revision: plan.revision })
    const lines = selected.map(({ id, version }) => t('itemVersion', { id, version }))
    report(prepareDraft([scope, ...lines].join('\n'), { ownerId: plan.ownerId, revision: plan.revision, address }))
  }
  return <section className={css.group}>
    <div className={css.row}>
      <h3 className={css.heading}>{t('planTitle', { version: plan.revision })}</h3>
      {selectable.length > 0 && <span className={css.label}>{t(changes.size ? 'proposedScope' : 'scope', { count: selected.length, total: selectable.length })}</span>}
    </div>
    <div className={css.goal}>{plan.goal}</div>
    {selectable.length > 0 && <div className={css.row}>
      <span className={css.scopeHint}>{t(live ? 'scopeHint' : 'planRecorded')}</span>
      {live && <Button size="sm" variant="outline" disabled={changes.size === 0} onClick={preview}>{t('previewScope')}</Button>}
    </div>}
    <DraftReview t={t} draft={draft} report={report} />
    <div className={css.tasks}>
      {latest.map(item =>
        <Item key={item.id} t={t} item={item} names={names} disabled={!live}
          actions={actions(item)}
          {...live && item.deliverable !== 'proposal' && { checked: checked(item), toggle: () => {
            const next = new Set(changes)
            if (!next.delete(item.id)) next.add(item.id)
            edit(next)
            report(undefined)
          } }} />)}
    </div>
    {history.length > 0 && <details className={css.details}>
      <summary>{t('prior')}</summary>
      <div className={css.group}>{history.map(({ id, version, title }) =>
        <Button key={JSON.stringify([id, version])} className={css.choice}
          onClick={() => { choose({ ownerId: plan.ownerId, itemId: id, version }) }}>
          {title} · {t('decisionVersion', { version })}
        </Button>)}</div>
    </details>}
  </section>
}
