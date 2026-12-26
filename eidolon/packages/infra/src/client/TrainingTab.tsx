/** Session workspace for training records and user-authored draft feedback. */
import { useState } from 'react'
import {
  Button, FailureNotice, IconChevronDownOutlineRegular, IconGaugeOutlineRegular, IconLoadingOutlineRegular,
  IconRefreshOutlineRegular, Menu, Tag, type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonTrainingProject, EidolonTrainingReport, EidolonTrainingRun, EidolonTrainingRunDetail, EidolonTrainingSnapshot, EidolonTrainingTarget, PlaygroundProject } from '../shared/training.ts'
import type {} from '@deepseek-ai/dsh-working-directory/types'
import { StartMenu, Starters, Preferences } from './Playground.tsx'
import { Plan } from './Plan.tsx'
import { Learning } from './Learning.tsx'
import { reviewAddress } from './projects.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { ErrorReview, type ReviewActions } from './ErrorReview.tsx'
import { ProjectBrowser } from './ProjectBrowser.tsx'
import type { ProjectActions } from './projects.ts'
import { isProjectId } from '../shared/project-target.ts'
import { matchesTarget, navigationTarget, targetKey } from './target.ts'
import { trainingAddress } from './resource.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
/** Requests another snapshot of an already-held address. */
export interface TrainingInjected extends ReviewActions, ProjectActions {
  prepareDraft: PrepareDraft
  refresh(address: string): void
}

type Props = PropsRuntime<'sidebar.right.pane.tab'> & Copy & InjectFace<TrainingInjected>
const STATUS: Record<EidolonTrainingRun['status'], TagTone> = {
  pending: 'warning', active: 'info', done: 'neutral', stopped: 'neutral', failed: 'danger',
}
const VERDICT: Record<EidolonTrainingReport['verdict'], TagTone> = {
  met: 'success', missed: 'danger', unclear: 'warning',
}

function statusLabel(status: EidolonTrainingRun['status'], t: Copy['t']): string {
  return t(status === 'failed' ? 'runFailed' : status)
}

function Limits({ limits, t }: Copy & { limits: Pick<EidolonTrainingProject, 'minutes' | 'gpus' | 'memoryGiB'> }) {
  const { minutes, gpus, memoryGiB } = limits
  if (minutes === undefined && gpus === undefined && memoryGiB === undefined) return null
  return <div className={css.facts}>
    {minutes !== undefined && <span>{t('minutes', { count: minutes })}</span>}
    {gpus !== undefined && <span>{gpus === 0 ? t('cpu') : t('gpu', { count: gpus })}</span>}
    {memoryGiB !== undefined && <span>{t('memory', { count: memoryGiB })}</span>}
  </div>
}

function Brief({ project, t, learning }: Copy & { project: EidolonTrainingProject; learning: boolean }) {
  const { version, standardVersion, goal, method, train, dev, test } = project
  return <section className={css.group}>
    <h3 className={css.heading}>{t(version === project.latestVersion ? 'brief' : 'historical', { version })}</h3>
    <div className={css.goal}>{goal}</div>
    {method && !learning && <div><span className={css.label}>{t('method')}</span> {method}</div>}
    <div className={css.label}>{t('standard', { version: standardVersion })}</div>
    <div>{t('counts', { train, dev, test })}</div>
    <Limits limits={project} t={t} />
  </section>
}

function Report({ label, report, t, synthetic }: Copy & { label: string; report: EidolonTrainingReport; synthetic: boolean }) {
  const { rows, verdict, metric, value, errors, of, limits } = report
  const [only] = limits
  const sameMeasure = limits.length === 1 && only?.isMain === true && only.metric === metric
    && only.value === value && only.verdict === verdict
  return <section className={css.report}>
    <div className={css.row}>
      <h4 className={css.heading}>{label}</h4>
      <Tag tone={VERDICT[verdict]}>{t(synthetic ? 'learningVerdict' : 'verdict', { verdict: t(verdict) })}</Tag>
    </div>
    <div className={css.row}>
      <span className={css.label}>{t(metric)}</span>
      <span>{value === null ? t('unmeasured') : t('value', { value, errors, of })}</span>
    </div>
    <div className={css.facts}>
      <span>{t('rows', { count: rows })}</span>
      {sameMeasure && <span>{t('maximum', { max: only.max })}</span>}
    </div>
    {!sameMeasure && limits.map((limit, index) => {
      const amount = limit.value === null ? t('unmeasured') : t('percent', { value: limit.value })
      return <div className={css.row} key={index}>
        <span>{t('bound', { metric: t(limit.metric), value: amount, max: limit.max })}</span>
        <Tag tone={VERDICT[limit.verdict]}>{t(limit.verdict)}</Tag>
      </div>
    })}
  </section>
}

function RunDetails({ run, t, synthetic }: Copy & { run: EidolonTrainingRunDetail; synthetic: boolean }) {
  const { stage, status, seconds, created, acceptance, baseline, selfTest, acceptanceUse } = run
  const showStage = stage !== undefined && stage !== 'unreachable'
  const date = new Date(created)
  return <>
    <div className={css.row}>
      <Tag tone={STATUS[status]}>{statusLabel(status, t)}</Tag>
      {showStage && <span>{t(stage === 'acceptance' ? 'evaluating' : stage)}</span>}
      {seconds !== undefined && <span>{t('elapsed', { count: seconds })}</span>}
    </div>
    {status === 'pending' && stage !== 'unreachable' && <div className={css.label}>{t('pendingHint')}</div>}
    {stage === 'unreachable' && <FailureNotice message={t('unreachable')} role="status" />}
    <time className={css.label} dateTime={created}>{Number.isNaN(date.valueOf()) ? created : date.toLocaleString()}</time>
    <Limits limits={run} t={t} />
    {acceptance && <Report label={t(synthetic ? 'learningInternal' : 'acceptance')} report={acceptance} t={t} synthetic={synthetic} />}
    {!acceptance && <div className={css.label}>{t('noReport')}</div>}
    {acceptanceUse !== undefined && <div className={css.label}>{t('acceptanceUse', { count: acceptanceUse })}</div>}
    {baseline && <Report label={t('baseline')} report={baseline} t={t} synthetic={synthetic} />}
    {selfTest && <Report label={t('selfTest')} report={selfTest} t={t} synthetic={synthetic} />}
  </>
}

function RunMenu({ runs, selected, choose, t }: Copy & {
  runs: readonly EidolonTrainingRun[]
  selected: EidolonTrainingRun | undefined
  choose: (run: EidolonTrainingRun) => void
}) {
  const [open, setOpen] = useState(false)
  const label = selected ? t('run', { id: selected.id, version: selected.version }) : t('select')
  return <Menu portal autoFocus compact open={open} onClose={() => { setOpen(false) }}
    selectedId={selected?.id} items={runs.map(({ id, version, status }) => ({
      id, label: t('choice', { id, version, status: statusLabel(status, t) }),
    }))}
    onSelect={id => {
      setOpen(false)
      const run = runs.find(item => item.id === id)
      if (run) choose(run)
    }}
    anchor={<Button size="sm" variant="outline" onClick={() => { setOpen(value => !value) }}
      aria-haspopup="menu" aria-expanded={open}>
      {label}<IconChevronDownOutlineRegular size={14} />
    </Button>} />
}

/**
 * Give the guide entry and the live tab chip the same localized title.
 * @param props - dictionary bound by the title slot.
 * @returns the icon and current label.
 */
export function TrainingTitle({ t }: PropsRuntime<'sidebar.right.pane.tab.title'> & Copy) {
  return <><IconGaugeOutlineRegular size={16} />{t('title')}</>
}

/**
 * Subscribe only while the training page is visible. Each tab selects its own history.
 * @param props - Session scope, resource hook, manual refresh and locale.
 * @returns the current workspace, or nothing in a hidden tab.
 */
export function TrainingTab({ useTabInfo, useProjection, sessionId, useResource, refresh, retryPage, appendFeedback,
  useInput, useSessions, legacyProject, manageProject, refreshProjects, startSession, openSession, prepareDraft, t }: Props) {
  const { tab } = useTabInfo()
  const directory = useProjection('workingDirectory')
  const host = useProjection('workingDirectoryHost')
  if (!tab.visible) return null
  const scope = JSON.stringify([directory, host])
  const { params, revision } = tab.navigation
  return <TrainingWorkspace key={JSON.stringify([sessionId, scope, revision])} directory={scope}
    useInput={useInput} useSessions={useSessions} legacyProject={legacyProject} manageProject={manageProject} refreshProjects={refreshProjects}
    startSession={startSession} openSession={openSession} prepareDraft={prepareDraft} initial={navigationTarget(sessionId, params)} sessionId={sessionId} useResource={useResource} refresh={refresh}
    retryPage={retryPage} appendFeedback={appendFeedback} t={t} />
}

type WorkspaceProps = Pick<Props, 'sessionId' | 'useResource' | 'useInput' | 'useSessions' | 't'> & TrainingInjected & { directory: string }
type Selection = EidolonTrainingTarget | undefined

function TrainingWorkspace({ initial, ...props }: WorkspaceProps & { initial: Selection | null }) {
  const [target, select] = useState(initial)
  const current = () => { select(undefined) }
  if (target === null) return <Mismatch t={props.t} current={current} />
  if (target && !isProjectId(target.projectId)) return <RecordView {...props} target={target} choose={select} current={current} />
  const id = initial?.projectId
  return <ProjectBrowser {...props} initial={id && isProjectId(id) ? id : undefined}
    record={(project, commitId) => <RecordView {...props} key={JSON.stringify([project?.projectId, commitId])}
      project={project} commitId={commitId} target={!commitId && target?.projectId === project?.projectId ? target : undefined}
      current={current} choose={select} />} />
}

function Mismatch({ t, current, planVersion }: Copy & { current(): void; planVersion?: number | undefined }) {
  return <div className={css.center}>
    <FailureNotice message={planVersion ? t('planChanged', { version: planVersion }) : t('mismatch')} role="status" />
    <Button size="sm" variant="outline" onClick={current}>{t('current')}</Button>
  </div>
}

/** Resolve the matching brief and run together. Never fall back across projects or versions. */
function RecordView({ directory, target, sessionId, useResource, refresh, retryPage, appendFeedback,
  prepareDraft: edit, t, current, choose, project, commitId }:
  WorkspaceProps & {
    project?: PlaygroundProject | undefined; commitId?: string | undefined
    target: Selection; current(): void; choose(target: EidolonTrainingTarget): void
  }) {
  const address = trainingAddress(sessionId, directory, target, project && { ...project, commitId })
  const writable = !project || (!commitId && project.linkedSessionIds.includes(sessionId) && !project.archived)
  const prepareDraft: PrepareDraft = (text, selection) => edit(text, selection, project)
  const { value, status } = useResource<'eidolon-training'>(address)
  const reload = () => { refresh(address) }
  if (status === 'loading') return <div className={css.center} role="status" aria-label={t('loading')}>
    <IconLoadingOutlineRegular className={css.spinner} size={20} />
  </div>
  const available = value?.state === 'ready' || value?.state === 'empty'
  if (value?.state === 'mismatch' || (target && available && !matchesTarget(target, value))) {
    return <Mismatch t={t} current={current} planVersion={target?.plan ? target.version : undefined} />
  }
  if (!available || (status === 'failed' && value.state === 'empty' && !value.plan)) {
    const message = value && !available && status !== 'failed' ? t(value.state) : t('failed')
    return <div className={css.center}>
      <FailureNotice message={message} retryLabel={t('retry')} onRetry={reload}
        retryDisabled={value?.state === 'disconnected'} />
      {target && <Button size="sm" onClick={current}>{t('current')}</Button>}
    </div>
  }
  const showPlan = !target || target.plan || target.itemId
  const plan = showPlan && value.plan
  const empty = value.state === 'empty' && !plan
  if (project && ((value.state === 'ready' && value.project.id !== project.projectId)
    || (value.plan && value.plan.projectId !== project.projectId))) return <FailureNotice message={t('mismatch')} />
  return <div className={project ? css.record : css.pane}>
    <header className={css.row}>
      <h2 className={css.heading}>{t(project ? 'projectRecord' : 'workspace')}</h2>
      <div className={css.actions}>
        {writable && !empty && <StartMenu t={t} prepareDraft={prepareDraft} />}
        <Button size="sm" icon={<IconRefreshOutlineRegular size={14} />} onClick={reload}>{t('refresh')}</Button>
      </div>
    </header>
    {status === 'failed' && <FailureNotice message={t('stale')} retryLabel={t('retry')} onRetry={reload} />}
    {target && <div><Button size="sm" variant="outline" onClick={current}>{t('current')}</Button></div>}
    {empty && !writable && <span className={css.label}>{t('noRecords')}</span>}
    {empty && writable && <Starters t={t} prepareDraft={prepareDraft} />}
    {plan && <Plan key={JSON.stringify([plan.projectId, plan.revision, target?.itemId, target?.version])}
      plan={plan} address={address} live={writable && status === 'live'} target={target} t={t}
      choose={choose} prepareDraft={prepareDraft} />}
    {writable && !target?.itemId && <Preferences t={t} prepareDraft={prepareDraft} />}
    {value.state === 'ready' && !target?.plan && !target?.itemId &&
      <TrainingHistory value={value} address={address} target={target} choose={choose} live={writable && status === 'live'} prepareDraft={prepareDraft}
        linked={project}
        t={t} sessionId={sessionId} useResource={useResource} retryPage={retryPage} appendFeedback={appendFeedback} />}
  </div>
}

function TrainingHistory({ value, address, target, choose, live, t, sessionId, useResource, retryPage, appendFeedback, prepareDraft, linked }:
  Pick<WorkspaceProps, 'sessionId' | 'useResource' | 't'> & ReviewActions & {
    prepareDraft: PrepareDraft
    linked: PlaygroundProject | undefined
    value: Extract<EidolonTrainingSnapshot, { state: 'ready' }>
    address: string
    target: Selection
    choose(target: EidolonTrainingTarget): void
    live: boolean
  }) {
  const { project, runs, selected } = value
  const sample = linked && live && project.version === project.latestVersion && project.train > 0
    ? reviewAddress({ sessionId, projectId: linked.projectId, revision: linked.revision, version: project.version }) : undefined
  const review = live && selected?.selfTest
    ? { projectId: project.id, version: selected.version, runId: selected.id }
    : undefined
  return <>
    <section className={css.group}>
      <h3 className={css.heading}>{t('runs')}</h3>
      {runs.length > 0 && <div className={css.row}>
        <RunMenu runs={runs} selected={selected} t={t}
          choose={run => { choose({ projectId: project.id, runId: run.id, version: run.version }) }} />
      </div>}
      {value.learning && <Learning key={address} data={value.learning} project={project} t={t}
        useResource={useResource} sample={sample}
        completed={selected?.version === project.version && selected.status === 'done'}
        prepareDraft={live && project.version === project.latestVersion ? prepareDraft : undefined} />}
      {selected && <RunDetails run={selected} t={t} synthetic={!!value.learning && selected.version === project.version} />}
      {review && <ErrorReview key={targetKey(review)} recordAddress={address} sessionId={sessionId} target={review} useResource={useResource}
        retryPage={retryPage} appendFeedback={appendFeedback} t={t} />}
      {!selected && <div className={css.label} role="status">{t(target ? 'noVersionRun' : 'noRuns')}</div>}
    </section>
    <Brief project={project} t={t} learning={!!value.learning} />
  </>
}
