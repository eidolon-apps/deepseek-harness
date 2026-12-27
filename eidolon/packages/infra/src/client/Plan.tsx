/** The Host owns approved work and results. Local checkbox edits only propose a new scope in chat. */
import { useState, type CSSProperties, type ReactNode } from 'react'
import { Button, Checkbox, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonPlan, EidolonTrainingTarget, EidolonWorkId, EidolonWorkItem, EidolonWorkReport } from '../shared/training.ts'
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
const outcomes = { standard: 'criteria', data: 'dataVersion', baseline: 'baselineReport' } as const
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
  let state = t('runFailed')
  if (status === 'pending') state = t('pendingWork')
  else if (status !== 'failed') state = t(status)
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
        <span>{dependencies.length ? t('depends', { items: dependencies.join(', ') }) : t('independent')}</span>
      </div>
    </div>}
    {missing.length > 0 && <div className={css.warning}>{t('needs', { items: missing.join(', ') })}</div>}
    {status === 'done' && item.deliverable === 'standard' && <div className={css.goal}>{item.criteria}</div>}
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
        <dt>{t('unit')}</dt><dd>{item.unit}</dd>
        {(status !== 'done' || item.deliverable !== 'standard') && <><dt>{t('criteria')}</dt><dd>{item.criteria}</dd></>}
        {files.length > 0 && <><dt>{t('sourceData')}</dt><dd>{files.join('\n')}</dd></>}
        {!!input?.length && <><dt>{t('inputColumns')}</dt><dd>{input.join(', ')}</dd></>}
        {answer && <><dt>{t('answerColumn')}</dt><dd>{answer}</dd></>}
        {current && <><dt>{t('predictionColumn')}</dt><dd>{current}</dd></>}
        {item.run && !report && <><dt>{t('runId')}</dt><dd>{item.run}</dd></>}
      </dl>
    </details>
  </article>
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
  const names = new Map<string, string>()
  const latest: EidolonWorkItem[] = []
  const history: EidolonWorkItem[] = []
  for (const item of plan.items) {
    if (names.has(item.id)) history.push(item)
    else {
      names.set(item.id, item.title)
      latest.push(item)
    }
  }
  if (target?.itemId) {
    const saved = plan.items.find(item => item.id === target.itemId && item.version === target.version)
    return saved && <Item t={t} item={saved} names={new Map()}
      actions={live && latest.includes(saved) &&
        <ReportReference t={t} address={address} prepareDraft={prepareDraft} item={saved} plan={plan} />} />
  }
  const checked = (item: EidolonWorkItem) => item.selected !== changes.has(item.id)
  const selected = latest.filter(checked)
  const preview = () => {
    const scope = t(selected.length ? 'scopePrompt' : 'noSelection', { revision: plan.revision })
    const lines = selected.map(({ id, version }) => t('itemVersion', { id, version }))
    report(prepareDraft([scope, ...lines].join('\n'), { projectId: plan.projectId, revision: plan.revision, address }))
  }
  return <section className={css.group}>
    <div className={css.row}>
      <h3 className={css.heading}>{t('planTitle', { version: plan.revision })}</h3>
      <span className={css.label}>{t(changes.size ? 'proposedScope' : 'scope', { count: selected.length, total: latest.length })}</span>
    </div>
    <div className={css.goal}>{plan.goal}</div>
    <div className={css.row}>
      <span className={css.scopeHint}>{t('scopeHint')}</span>
      <Button size="sm" variant="primary" disabled={!live || changes.size === 0} onClick={preview}>{t('previewScope')}</Button>
    </div>
    <DraftReview t={t} draft={draft} report={report} />
    <div className={css.tasks}>
      {latest.map(item =>
        <Item key={item.id} t={t} item={item} names={names} disabled={!live}
          actions={live && <ReportReference t={t} address={address} prepareDraft={prepareDraft} item={item} plan={plan} />}
          checked={checked(item)} toggle={() => {
            const next = new Set(changes)
            if (!next.delete(item.id)) next.add(item.id)
            edit(next)
            report(undefined)
          }} />)}
    </div>
    {history.length > 0 && <details className={css.details}>
      <summary>{t('prior')}</summary>
      <div className={css.group}>{history.map(({ id, version, title }) =>
        <Button key={JSON.stringify([id, version])} className={css.choice}
          onClick={() => { choose({ projectId: plan.projectId, itemId: id, version }) }}>
          {title} · {t('itemVersion', { id, version })}
        </Button>)}</div>
    </details>}
  </section>
}
