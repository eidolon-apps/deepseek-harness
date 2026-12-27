/** Explicit directory imports, read-only version comparisons and references between linked projects. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Button, FailureNotice, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  EidolonTrainingSnapshot, LegacyPreview, PlaygroundFailure, PlaygroundProject, PlaygroundProjectId, PlaygroundReference, PlaygroundVersion,
} from '../shared/training.ts'
import type { NS } from './locales.ts'
import { compareTraining, type TrainingComparison } from '../shared/comparison.ts'
import { matchesTarget } from './target.ts'
import type { ProjectActions, WorkspaceDirectory } from './projects.ts'
import { trainingAddress } from './resource.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
type Session = Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'useResource' | 'sessionId'>
type Write = Copy & Pick<ProjectActions, 'manageProject'> & { workspace: WorkspaceDirectory; done(id: PlaygroundProjectId): void }
type Ready = Extract<EidolonTrainingSnapshot, { state: 'empty' | 'ready' }>
type RecordView = Extract<Ready, { state: 'ready' }>

function usePublication({ manageProject, done }: Write) {
  const request = useRef<AbortController | undefined>(undefined)
  const [error, fail] = useState<PlaygroundFailure['state']>()
  const [busy, wait] = useState(false)
  useEffect(() => () => { request.current?.abort() }, [])
  const publish = async (input: Parameters<typeof manageProject>[0]) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    wait(true)
    try {
      const result = await manageProject(input, controller.signal)
      if (controller.signal.aborted) return
      if (result.state === 'ready') {
        if (result.projectId) done(result.projectId)
        else fail('unavailable')
      } else fail(result.state)
    } finally {
      if (!controller.signal.aborted) wait(false)
    }
  }
  return { publish, busy, error }
}

function short(id: string): string { return id.length > 16 ? '…' + id.slice(-8) : id }

function stateName(t: Copy['t'], status: 'active' | 'pending' | 'done' | 'stopped' | 'failed' | 'ready' | 'blocked' | 'running' | 'proposed') {
  return t(status === 'failed' ? 'runFailed' : status)
}

function original(state: LegacyPreview['state']) {
  if (state === 'missing') return 'importMissing'
  if (state === 'damaged') return 'importDamaged'
  if (state === 'ready') return 'importDone'
  return state
}

const blocked = { pending: 'importPending', empty: 'importEmpty', diverged: 'importDiverged' } as const

/** @param props - active Session and explicitly requested legacy inspection.
 * @returns the inventory and a separate decision-only import action.
 */
export function LegacyImport(props: Session & Write & Pick<ProjectActions, 'legacyProject'> & { cancel(): void }) {
  const { sessionId, workspace, t, legacyProject, done, cancel } = props
  const { workspaceId } = workspace
  const [preview, update] = useState<LegacyPreview>()
  const [title, edit] = useState('')
  const { publish, busy, error } = usePublication(props)
  useEffect(() => {
    const request = new AbortController()
    void legacyProject({ sessionId, workspaceId }, request.signal).then(result => {
      if (!request.signal.aborted) update(result)
    })
    return () => { request.abort() }
  }, [sessionId, workspaceId, legacyProject])
  const ready = preview?.state === 'ready' ? preview : undefined
  const permitted = ready && !ready.block && !ready.imported
  const existing = workspace.projects.find(project => project.projectId === ready?.imported)
  return <Modal open title={t('importRecord')} description={workspace.workspaceName}
    onClose={cancel} closeLabel={t('cancel')} footer={<>
      <Button onClick={cancel}>{t('cancel')}</Button>
      {existing && <Button variant="primary" onClick={() => { done(existing.projectId) }}>{existing.title}</Button>}
      {permitted && <Button variant="primary" disabled={!title.trim() || busy || !!error} onClick={() => {
        void publish({ sessionId, workspaceId, action: 'import', mode: 'decisions', title: title.trim(), source: ready.source })
      }}>{busy ? t('saving') : t('importAction')}</Button>}
    </>}>
    <div className={css.inventory}>
      {!preview && <span role="status">{t('loading')}</span>}
      {preview && !ready && <span role="status">{t(original(preview.state))}</span>}
      {ready && <>
        <div className={css.label}>{t('importHint')}</div>
        <div className={css.report}>
          <strong>{t('importCount', { records: ready.records, plans: ready.plans, briefs: ready.briefs })}</strong>
          <span title={ready.source.digest} className={css.label}>{t('checksum')} · {short(ready.source.digest)}</span>
        </div>
        {ready.executions.length > 0 && <>
          <span>{t('importReview')}</span>
          <details>
            <summary>{t('viewSource')} · {ready.executions.length}</summary>
            <LegacyResults {...props} preview={ready} />
          </details>
        </>}
        {ready.dependent.length > 0 && <span className={css.warning}>{t('importDependencies', { list: ready.dependent.join(' · ') })}</span>}
        {ready.block && <span className={css.warning}>{t(blocked[ready.block])}</span>}
        {ready.imported && <span>{t('importDone')}</span>}
        {permitted && <label className={css.editor}>{t('projectName')}
          <input value={title} maxLength={160} disabled={busy || !!error} onChange={event => { edit(event.currentTarget.value) }} />
          <span className={css.label}>{t('importDetails')}</span>
        </label>}
      </>}
      {error && <FailureNotice message={t(error === 'unavailable' ? 'changeUnknown' : error)} />}
    </div>
  </Modal>
}

function LegacyResults({ sessionId, useResource, preview, t }: Session & Copy & { preview: Extract<LegacyPreview, { state: 'ready' }> }) {
  const address = trainingAddress(sessionId, preview.source.digest) + '/' + preview.source.sourceId
  const { value, status } = useResource<'eidolon-training'>(address)
  const reports = value && (value.state === 'ready' || value.state === 'empty') ? value.plan?.items : undefined
  return <div className={css.examples}>
    {preview.executions.map(item => {
      const work = reports?.find(task => task.run === item.id)
      return <div className={css.example} key={item.id}>
        <div title={item.id}>{work?.title ?? short(item.id)} · {stateName(t, item.status)}</div>
        {work?.report && status === 'live' && <span className={css.label}>
          {t('compareReport', { rows: work.report.rows.toLocaleString(), kept: work.report.kept.toLocaleString() })}
        </span>}
      </div>
    })}
  </div>
}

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

function facts(snapshot: Ready, t: Copy['t']) {
  const fields = new Map<string, { name: string; text: string }>()
  const add = (key: string, name: string, text: string) => fields.set(key, { name, text })
  const { plan } = snapshot
  if (plan) {
    add('plan', t('changedPlan'), plan.goal + ' · ' + t('decisionVersion', { version: plan.revision }))
    for (const item of plan.items) {
      // The plan lists current items before their earlier versions.
      const key = 'item-' + item.id
      if (fields.has(key)) continue
      const name = item.title + ' · ' + item.id
      const details = [stateName(t, item.status)]
      const scores = item.report
      if (scores) {
        details.push(t('compareReport', { kept: scores.kept.toLocaleString(), rows: scores.rows.toLocaleString() }))
        if (scores.compared !== undefined && scores.wrong !== undefined) {
          details.push(t('compareError', { wrong: scores.wrong.toLocaleString(), of: scores.compared.toLocaleString() }))
        }
      }
      add(key, name, details.join(' · '))
      add('criteria:' + item.id, t('criteria') + ' · ' + item.id,
        [item.title, t('decisionVersion', { version: item.version }), item.question, item.criteria].join(' · '))
    }
  }
  if (snapshot.state === 'ready') {
    const { project, runs, selected } = snapshot
    add('brief', t('changedBrief'), [project.goal, t('decisionVersion', { version: project.version }), project.method,
      t('counts', { train: project.train, dev: project.dev, test: project.test })].filter(Boolean).join(' · '))
    if (snapshot.learning) {
      const { model, review, evaluation, gate } = snapshot.learning
      add('teacher', t('learningTitle'), model)
      add('review', t('teacherReview'), review ? t(review.decision === 'accept' ? 'learningAccepted' : 'learningRejected') : t('learningReview'))
      if (gate) add('gate', t('changedStandard'), t('learningGate', { field: gate.field, value: gate.falsePositive, limit: gate.maxErrors }))
      if (evaluation) {
        const verdict = { blocked: 'learningBlocked', passed: 'learningPassed', inconclusive: 'learningInsufficient' } as const
        const { critical } = evaluation
        add('critical', t('learningCritical', { count: critical.eligible }), [
          t('baseline') + ' ' + String(critical.baseline), t('learningCandidate') + ' ' + String(critical.candidate),
        ].join(' · '))
        add('verdict', t('independentAssessment'), t(verdict[evaluation.verdict]))
      }
    }
    for (const run of runs) {
      const result = selected?.id === run.id ? selected.acceptance : undefined
      const score = result && t('compareError', { wrong: result.errors, of: result.of })
      add('run-' + run.id, run.id, [stateName(t, run.status), score].filter(Boolean).join(' · '))
    }
  }
  return fields
}

type Versions = Session & Copy & {
  project: PlaygroundProject; versions: readonly PlaygroundVersion[]; label(row: PlaygroundVersion): string
}

function versionOptions({ versions, label }: Versions) {
  return versions.map(row => ({ id: row.commitId, name: row.commitId.slice(0, 8) + ' · ' + label(row) }))
}

const adjustments = {
  instruction: 'adjustInstruction', lr: 'adjustRate', epochs: 'adjustEpochs', batch: 'adjustBatch', rank: 'adjustRank',
  method: 'method', other: 'adjustOther',
} as const
const reasons = {
  project: 'mismatch', conditions: 'conditionsDiffer', denominator: 'denominatorsDiffer', evidence: 'comparisonIncomplete', sameRun: 'sameRun',
} as const
const decisions = { review: 'compareReview', hold: 'compareHold', candidate: 'compareCandidate' } as const

function Differences({ t, comparison, previous, candidate }: Copy & {
  comparison: TrainingComparison; previous: string; candidate: string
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
    <table className={css.changes} aria-label={t('runComparison')}>
      <thead><tr>
        <th scope="col">{t('errorPopulation')}</th>
        <th scope="col">{previous}</th>
        <th scope="col">{candidate}</th>
        <th scope="col">{t('errorChange')}</th>
      </tr></thead>
      <tbody>
        {whole && row(t('independentAssessment'), whole)}
        {critical && row(t('criticalErrors'), critical)}
        {row(t('canvasTest'), acceptance)}
        {row(t('canvasDev'), selfTest)}
      </tbody>
    </table>
    {!whole && <span className={css.label}>{t('missingRetest')}</span>}
    <span className={decision === 'hold' ? css.warning : css.label}>{t(decisions[decision])}</span>
  </>
}

type Runs = Session & Copy & {
  value: RecordView; project: PlaygroundProject; commitId: string | undefined; directory: string; refresh(address: string): void
  referenceActions(record: RecordView): ReactNode
}

/** @param props - one linked record and its saved run roster.
 * @returns a comparison within the same published project, defaulting to the improved run’s original source.
 */
export function CompareRuns(props: Runs) {
  const { value: { selected, runs, project }, t } = props
  const [choice, choose] = useState<string>()
  const candidates = runs.filter(row => row.id !== selected?.id && row.status === 'done')
  const source = project.sourceRun ? candidates.find(row => row.id === project.sourceRun)
    : candidates.find(row => row.version === project.basedOn)
  const earlier = candidates.find(row => row.id === choice) ?? source ?? candidates[0]
  if (!selected || !earlier) return null
  const labels = selected.adjustments?.map(key => t(adjustments[key]))
  return <section className={css.highlight}>
    <div className={css.row}>
      <h3 className={css.heading}>{t('runComparison')}</h3>
      <span>{t('run', { id: selected.id, version: selected.version })}</span>
    </div>
    {project.basedOn && labels?.length && earlier === source ? <div className={css.label}>
      {t('adjustedFrom', { version: project.basedOn, fields: labels.join(' · ') })}
    </div> : null}
    {candidates.length > 1 && <Picker label={t('compareFrom')} value={earlier.id} change={choose}
      options={candidates.map(({ id, version }) => ({ id, name: t('run', { id, version }) }))} />}
    <RunEvidence key={earlier.id} {...props} runId={earlier.id} version={earlier.version} current={selected.id} />
  </section>
}

function RunEvidence({ sessionId, directory, project, commitId, value, t, useResource, refresh, runId, version, current, referenceActions }: Runs & {
  runId: string; version: number; current: string
}) {
  const target = { projectId: project.projectId, runId, version }
  const [expanded, expand] = useState(false)
  const address = trainingAddress(sessionId, directory, target, { ...project, commitId })
  const previous = useResource<'eidolon-training'>(address)
  if (previous.status === 'loading') return <span role="status">{t('loading')}</span>
  const source = previous.value
  if (previous.status !== 'live' || source?.state !== 'ready' || !matchesTarget(target, source)) {
    return <FailureNotice message={t('unavailable')} onRetry={() => { refresh(address) }} retryLabel={t('retry')} />
  }
  const label = t('run', { id: runId, version })
  const comparison = compareTraining(source, value)
  const actions = comparison.state === 'ready' && source.learning?.canDeliver && source.learning.evaluation?.run === runId &&
    referenceActions(source)
  return <>
    <Differences t={t} comparison={comparison} previous={label} candidate={t('run', { id: current, version: value.project.version })} />
    {actions && <div className={css.row}>
      <Button size="sm" variant="outline" aria-expanded={expanded} onClick={() => { expand(!expanded) }}>
        {t('referenceActions', { label })}
      </Button>
    </div>}
    {expanded && actions}
  </>
}

/** @param props - two reachable immutable snapshots in the same project.
 * @returns changed task criteria, selection, results and training summaries.
 */
export function CompareVersions(props: Versions) {
  const { t, project, sessionId, useResource } = props
  const options = versionOptions(props)
  const [from, setFrom] = useState(() => options[1]!.id)
  const [to, setTo] = useState(() => options[0]!.id)
  const address = (commitId: string) => trainingAddress(sessionId, project.projectId, undefined, { ...project, commitId })
  const left = useResource<'eidolon-training'>(address(from))
  const right = useResource<'eidolon-training'>(address(to))
  const compare = () => {
    const a = left.value
    const b = right.value
    if (left.status === 'loading' || right.status === 'loading') return <span role="status">{t('loading')}</span>
    if (left.status !== 'live' || right.status !== 'live' || !a || !b || (a.state !== 'ready' && a.state !== 'empty')
      || (b.state !== 'ready' && b.state !== 'empty')) return <FailureNotice message={t('unavailable')} />
    const original = facts(a, t)
    const current = facts(b, t)
    const changed = [...new Set([...original.keys(), ...current.keys()])].filter(key => original.get(key)?.text !== current.get(key)?.text)
    if (!changed.length) return <span>{t('compareEqual')}</span>
    const hasPair = a.state === 'ready' && b.state === 'ready' && a.selected?.status === 'done' && b.selected?.status === 'done'
      && a.selected.id !== b.selected.id
    return <>
      {hasPair && <Differences t={t} comparison={compareTraining(a, b)} previous={a.selected.id} candidate={b.selected.id} />}
      {changed.map(key => <div key={key} className={css.difference}>
        <h4 className={css.heading}>{current.get(key)?.name ?? original.get(key)?.name}</h4>
        <div className={css.label}>{t('compareFrom')}</div><div>{original.get(key)?.text ?? t('compareEmpty')}</div>
        <div className={css.label}>{t('compareTo')}</div><strong>{current.get(key)?.text ?? t('compareEmpty')}</strong>
      </div>)}
    </>
  }
  return <div className={css.inventory}>
    <Picker label={t('compareFrom')} value={from} options={options.filter(row => row.id !== to)} change={setFrom} />
    <Picker label={t('compareTo')} value={to} options={options.filter(row => row.id !== from)} change={setTo} />
    <span className={css.label}>{t('compareNotice')}</span>
    {compare()}
  </div>
}

/** @param props - published evidence, an explicitly selected recipient and a non-executable purpose.
 * @returns a scoped reference confirmation. The conversation target is unchanged.
 */
export function CiteVersion(props: Versions & Write) {
  const { sessionId, project, workspace, t } = props
  const targets = workspace.projects.filter(row => row.projectId !== project.projectId && !row.archived && row.linkedSessionIds.includes(sessionId))
  const options = versionOptions(props)
  const [sourceCommit, select] = useState(() => options[0]!.id)
  const [targetId, setTarget] = useState('')
  const [purpose, setPurpose] = useState<PlaygroundReference['purpose']>('review')
  const { busy, error, publish } = usePublication(props)
  const target = targets.find(row => row.projectId === targetId)
  if (!targets.length) return <span>{t('citeNeedLinks')}</span>
  return <div className={css.inventory}>
    <Picker label={t('citeChoose')} value={sourceCommit} options={options} change={select} />
    <Picker label={t('citeProject')} value={targetId} change={setTarget}
      options={[{ id: '', name: t('citeProject') }, ...targets.map(row => ({ id: row.projectId, name: row.title + ' · ' + row.projectId.slice(0, 8) }))]} />
    <Picker label={t('citePurpose')} value={purpose} options={[{ id: 'review', name: t('citeReview') }, { id: 'compare', name: t('citeCompare') }]}
      change={value => { if (value === 'review' || value === 'compare') setPurpose(value) }} />
    <div className={css.label}>{t('citeHint')}</div>
    {error && <FailureNotice message={t(error === 'unavailable' ? 'changeUnknown' : error)} />}
    <Button variant="primary" disabled={busy || !!error || !target} onClick={() => {
      if (target) void publish({
        sessionId, action: 'reference', projectId: target.projectId, revision: target.revision, workspaceId: workspace.workspaceId,
        sourceRevision: project.revision, reference: { sourceId: project.projectId, sourceCommit, purpose },
      })
    }}>{busy ? t('saving') : t('citeSave')}</Button>
  </div>
}
