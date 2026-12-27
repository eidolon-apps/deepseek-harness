/** Session workspace for training records and user-authored draft feedback. */
import { type ComponentProps, type ReactNode, useEffect, useId, useState } from 'react'
import {
  Button, FailureNotice, IconChevronDownOutlineRegular, IconGaugeOutlineRegular, IconLoadingOutlineRegular,
  IconRefreshOutlineRegular, Menu, SegmentedTabs, Tag, type SegmentedTab, type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonTrainingProject, EidolonTrainingRun, EidolonTrainingRunDetail, EidolonTrainingSnapshot, EidolonTrainingTarget, PlaygroundProject } from '../shared/training.ts'
import type {} from '@deepseek-ai/dsh-working-directory/types'
import { DraftReview, StartMenu, Starters, Preferences, type StarterHint } from './Playground.tsx'
import { Plan } from './Plan.tsx'
import { Scores } from './Scores.tsx'
import { TrainingLoss } from './TrainingLoss.tsx'
import { Comparison, EvaluationSummary, Learning, ModelRecord } from './Learning.tsx'
import { ReportReference } from './ReportReference.tsx'
import { historyAddress, reviewAddress } from './projects.ts'
import { completedRun } from './ErrorReference.ts'
import type { PrepareDraft } from './draft.ts'
import type { ExplorationAction } from './exploration-draft.ts'
import type { NS } from './locales.ts'
import type { ErrorOrigin } from './feedback.ts'
import { ErrorReview, type ReviewActions } from './ErrorReview.tsx'
import { ProjectBrowser } from './ProjectBrowser.tsx'
import { CompareRuns } from './ProjectDecisions.tsx'
import { RunActions, Receipt } from './ModelDelivery.tsx'
import { BoardPanel } from './BoardPanel.tsx'
import type { CanvasActions } from './canvas.ts'
import type { ProjectActions } from './projects.ts'
import { isProjectId } from '../shared/project-target.ts'
import { matchesTarget, navigationTarget, targetKey } from './target.ts'
import { trainingAddress } from './resource.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
/** Requests another snapshot of an already-held address. */
export interface TrainingInjected extends ReviewActions, ProjectActions, ExplorationAction, CanvasActions {
  autoTarget?: boolean
  prepareDraft: PrepareDraft
  refresh(address: string): void
}

type Props = PropsRuntime<'sidebar.right.pane.tab'> & Copy & InjectFace<TrainingInjected>
const STATUS: Record<EidolonTrainingRun['status'], TagTone> = {
  pending: 'warning', active: 'info', done: 'neutral', stopped: 'neutral', failed: 'danger',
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

function Brief({ project, t, run }: Copy & { project: EidolonTrainingProject; run?: EidolonTrainingRunDetail | undefined }) {
  const { version, standardVersion, goal, method, train, dev, test } = project
  return <section className={css.group}>
    <h3 className={css.heading}>{t(version === project.latestVersion ? 'brief' : 'historical', { version })}</h3>
    <div className={css.goal}>{goal}</div>
    {method && <div><span className={css.label}>{t('method')}</span> {method}</div>}
    <div className={css.label}>{t('standard', { version: standardVersion })}</div>
    <div>{t('counts', { train, dev, test })}</div>
    {(!run || run.minutes !== project.minutes || run.gpus !== project.gpus || run.memoryGiB !== project.memoryGiB)
      && <Limits limits={project} t={t} />}
  </section>
}

function CheckProgress({ t, run, projectId, address, prepareDraft }: Copy & {
  run: EidolonTrainingRun; projectId: PlaygroundProject['projectId']; address: string; prepareDraft: PrepareDraft
}) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const target = { projectId, version: run.version, runId: run.id }
  return <>
    <div className={css.actions}>
      <Button size="sm" variant="outline" onClick={() => {
        report(prepareDraft(t('askProgressPrompt', { run: run.id, version: run.version }), { address, projectId, target }))
      }}>{t('askProgress')}</Button>
    </div>
    <DraftReview draft={draft} report={report} t={t} />
  </>
}

function Progress({ run, t, children }: Copy & { run: EidolonTrainingRunDetail; children?: ReactNode }) {
  const { stage, status, seconds, created } = run
  const waiting = status === 'active' && (stage === 'preparing' || stage === 'checking' || stage === 'submitting')
  const showStage = stage !== undefined && stage !== 'unreachable'
  const date = new Date(created)
  return <>
    <div className={css.row}>
      {!waiting && <Tag tone={STATUS[status]}>{statusLabel(status, t)}</Tag>}
      {showStage && <span>{t(stage === 'acceptance' ? 'evaluating' : stage)}</span>}
      {seconds !== undefined && <span>{t('elapsed', { count: seconds })}</span>}
    </div>
    {run.curve && <TrainingLoss t={t} curve={run.curve} />}
    {!run.curve && status === 'done' && <div className={css.label}>{t('trainingNoSamples')}</div>}
    {status === 'active' && !waiting && <div>{t('activeHint')}</div>}
    {status === 'pending' && stage !== 'unreachable' && <div className={css.label}>{t('pendingHint')}</div>}
    {stage === 'unreachable' && <FailureNotice message={t('unreachable')} role="status" />}
    {children}
    <time className={css.label} dateTime={created}>{Number.isNaN(date.valueOf()) ? created : date.toLocaleString()}</time>
    <Limits limits={run} t={t} />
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
export function TrainingTab({ useTabInfo, useProjection, ...props }: Props) {
  const { sessionId } = props
  const { tab } = useTabInfo()
  const directory = useProjection('workingDirectory')
  const host = useProjection('workingDirectoryHost')
  if (!tab.visible) return null
  const scope = JSON.stringify([directory, host])
  const { params, revision } = tab.navigation
  const key = JSON.stringify([sessionId, scope, revision])
  const initial = navigationTarget(sessionId, params)
  const request = params && ('occurrence' in params || 'versionId' in params) && params.sessionId === sessionId ? params : undefined
  if (!request && initial !== undefined) {
    return <TrainingWorkspace key={key} {...props} directory={scope} initial={initial} />
  }
  return <BoardPanel key={key} {...props} directory={scope} request={request}
    detail={(project, commitId, target, reviewSource, close, choose, mode) => {
      const followRun = mode === 'follow'
      const record = { ...props, directory: scope, project, commitId, target, current: close, choose, followRun, source: mode !== 'history' }
      return followRun && reviewSource ? <RunRecord key={commitId} {...record} reviewSource={reviewSource} />
        : <RecordView {...record} reviewSource={reviewSource} />
    }}>
    <TrainingWorkspace {...props} directory={scope} initial={undefined} />
  </BoardPanel>
}

type WorkspaceProps = Pick<Props, 'sessionId' | 'useResource' | 'useInput' | 'useSessions' | 't'> & TrainingInjected & { directory: string }
type Selection = EidolonTrainingTarget | undefined
type Focus = NonNullable<EidolonTrainingTarget['focus']>
type Training = Extract<EidolonTrainingSnapshot, { state: 'ready' }>

function TrainingWorkspace({ initial, ...props }: WorkspaceProps & { initial: Selection | null }) {
  const [target, select] = useState(initial)
  const current = () => { select(undefined) }
  if (target === null) return <Mismatch t={props.t} current={current} />
  if (target && !isProjectId(target.projectId)) return <RecordView {...props} target={target} choose={select} current={current} />
  const id = initial?.projectId
  return <ProjectBrowser {...props} reset={select} initial={id && isProjectId(id) ? id : undefined}
    record={(project, commitId, hint) => {
      const record = target?.projectId === project?.projectId ? target : undefined
      return <RecordView {...props} key={JSON.stringify([project?.projectId, commitId, record && targetKey(record)])}
        project={project} commitId={commitId} hint={hint} target={record} current={current} choose={select} />
    }} />
}

function Mismatch({ t, current, planVersion }: Copy & { current(): void; planVersion?: number | undefined }) {
  return <div className={css.center}>
    <FailureNotice message={planVersion ? t('planChanged', { version: planVersion }) : t('mismatch')} role="status" />
    <Button size="sm" variant="outline" onClick={current}>{t('current')}</Button>
  </div>
}

/** Resolve the matching brief and run together. Never fall back across projects or versions. */
function RunRecord(props: ComponentProps<typeof RecordView> & { reviewSource: ErrorOrigin }) {
  const { sessionId, reviewSource, useResource, t } = props
  const [pinned, pin] = useState<string>()
  const address = pinned ?? historyAddress(sessionId, reviewSource.project)
  const history = useResource<'eidolon-history'>(address)
  const end = history.status === 'live' ? completedRun(reviewSource.occurrence, history.value) : undefined
  useEffect(() => { if (end) pin(address) }, [end, address])
  if (!end && (reviewSource.row || props.target?.focus === 'evaluation')) return history.status === 'loading' ? <div role="status">{t('loading')}</div>
    : <FailureNotice message={t('errorExpired')} />
  return <RecordView {...props} commitId={end ?? props.commitId} followRun={!end}
    reviewSource={end ? { ...reviewSource, runEnd: end } : undefined} />
}

function RecordView({ directory, target, sessionId, useResource, refresh, retryPage, appendFeedback,
  prepareDraft: edit, beginExploration, t, current, choose, project, commitId, hint, reviewSource, followRun, source }:
  WorkspaceProps & {
    project?: PlaygroundProject | undefined; commitId?: string | undefined
    reviewSource?: ErrorOrigin | undefined
    followRun?: boolean
    source?: boolean
    hint?: StarterHint | undefined
    target: Selection; current(): void; choose(target: EidolonTrainingTarget): void
  }) {
  const [section, change] = useState<Focus>(target?.focus ?? (target?.runId ? 'experiments' : 'overview'))
  const address = trainingAddress(sessionId, directory, target, project && !followRun ? { ...project, commitId } : project)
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
  const live = writable && status === 'live'
  const training = value.state === 'ready' && !target?.plan && !target?.itemId ? value : undefined
  const focus = training ? section : 'overview'
  const back = () => {
    change('overview')
    current()
  }
  return <div className={project ? css.record : css.pane}>
    {!empty && <header className={css.row}>
      {target && <Button size="sm" onClick={back}>{t(commitId ? 'backToVersion' : 'current')}</Button>}
      {training && training.runs.length > 0 && <RunMenu runs={training.runs} selected={training.selected} t={t}
        choose={run => { choose({ projectId: training.project.id, runId: run.id, version: run.version }) }} />}
      {!target && !training?.runs.length && <h2 className={css.heading}>{t(project ? 'projectRecord' : 'workspace')}</h2>}
      <div className={css.actions}>
        {writable && <StartMenu t={t} prepareDraft={prepareDraft} />}
        <Button size="sm" icon={<IconRefreshOutlineRegular size={14} />} onClick={reload}>{t('refresh')}</Button>
      </div>
    </header>}
    {status === 'failed' && <FailureNotice message={t('stale')} retryLabel={t('retry')} onRetry={reload} />}
    {empty && !writable && <span className={css.label}>{t('noRecords')}</span>}
    {empty && writable && <Starters t={t} prepareDraft={prepareDraft}
      hint={hint ?? 'emptyHint'} />}
    {training && <TrainingHistory value={training} address={address} target={target} focus={focus} change={change} choose={choose}
      directory={directory} refresh={refresh} commitId={commitId} followUp={!!project && status === 'live' && (writable || !!source)}
      live={live} prepareDraft={prepareDraft} linked={project} reviewSource={status === 'live' ? reviewSource : undefined}
      t={t} sessionId={sessionId} useResource={useResource} retryPage={retryPage} appendFeedback={appendFeedback} />}
    {plan && <div hidden={focus !== 'overview'}>
      <Plan key={JSON.stringify([plan.projectId, plan.revision, target?.itemId, target?.version])}
        plan={plan} address={address} live={live} target={target} t={t}
        choose={choose} prepareDraft={prepareDraft} />
    </div>}
    {writable && !target?.itemId && <div hidden={focus !== 'overview'}>
      <Preferences t={t} prepareDraft={prepareDraft} beginExploration={beginExploration} />
    </div>}
  </div>
}

const sections = {
  overview: 'sectionOverview', data: 'sectionData', experiments: 'sectionExperiments',
  evaluation: 'sectionEvaluation', models: 'sectionModels',
} as const satisfies Record<Focus, keyof typeof import('./locales.ts').zh>

type Navigation = { focus: Focus; change(focus: Focus): void }

function TrainingHistory({ value, address, target, focus, change, choose, live, t, sessionId, useResource, retryPage, appendFeedback, prepareDraft, linked, reviewSource,
  directory, refresh, commitId, followUp }:
  Pick<WorkspaceProps, 'sessionId' | 'useResource' | 't' | 'directory' | 'refresh'> & ReviewActions & Navigation & {
    commitId: string | undefined
    followUp: boolean
    prepareDraft: PrepareDraft
    linked: PlaygroundProject | undefined
    reviewSource: ErrorOrigin | undefined
    choose(target: EidolonTrainingTarget): void
    value: Training
    address: string
    target: Selection
    live: boolean
  }) {
  const id = useId()
  const { selected: latest, ...brief } = value
  const previous = latest && latest.version !== value.project.version ? latest : undefined
  const matching = previous ? brief : value
  const { project, selected, learning }: Training = matching
  const { train, dev, test } = project
  const current = live && project.version === project.latestVersion
  const sample = linked && current && project.train > 0
    ? reviewAddress({ sessionId, projectId: linked.projectId, revision: linked.revision, version: project.version }) : undefined
  const review = (live || (reviewSource && selected?.status === 'done' && !learning?.evaluation)) && selected?.selfTest
    ? { projectId: project.id, version: selected.version, runId: selected.id, ...reviewSource && { commitId: reviewSource.runEnd ?? reviewSource.occurrence.commitId } }
    : undefined
  const completed = selected?.status === 'done'
  const progress = selected && <Progress run={selected} t={t}>
    {selected.canCheckProgress && followUp && linked && !linked.archived && linked.linkedSessionIds.includes(sessionId) &&
      <CheckProgress key={address} t={t} run={selected} projectId={linked.projectId} address={address} prepareDraft={prepareDraft} />}
  </Progress>
  const evaluation = completed && learning?.evaluation?.run === selected.id ? learning.evaluation : undefined
  const delivery = completed && learning?.delivery?.run === selected.id ? learning.delivery : undefined
  const runActions = (record: Training, section: 'models' | 'evaluation') =>
    record.selected?.status === 'done' && linked && followUp && record.learning &&
      <RunActions t={t} sessionId={sessionId} directory={directory} project={linked} run={record.selected} focus={section}
        initial={record.learning} useResource={useResource} prepareDraft={prepareDraft} refresh={refresh} openModel={() => { change('models') }} />
  const actions = (focus === 'models' || focus === 'evaluation') && runActions(matching, focus)
  const tab = (value: Focus): SegmentedTab<Focus> => ({
    value, label: t(sections[value]), id: id + value, panelId: id + value + '-panel',
  })
  const tabs: [SegmentedTab<Focus>, ...SegmentedTab<Focus>[]] = [tab('overview'), tab('data'), tab('experiments')]
  if (selected?.acceptance || selected?.selfTest || evaluation || focus === 'evaluation') tabs.push(tab('evaluation'))
  if (evaluation || focus === 'models') tabs.push(tab('models'))
  const active = tab(focus)
  const reference = current && selected?.acceptance &&
    <ReportReference t={t} address={address} prepareDraft={prepareDraft} value={value} />
  return <>
    <div className={css.tabStrip}>
      <SegmentedTabs items={tabs} value={focus} label={t('projectRecord')} size="sm" onChange={change} />
    </div>
    <div className={css.group} role="tabpanel" tabIndex={0} id={active.panelId} aria-labelledby={active.id}>
      {!live && linked && followUp && !selected && learning && (focus === 'overview' || focus === 'data') &&
        <BriefStep t={t} version={project.version} linked={linked} directory={directory} sessionId={sessionId}
          useResource={useResource} prepareDraft={prepareDraft} />}
      {previous && <section className={css.group}>
        <div className={css.row}>
          <span className={css.warning}>{t('runMismatch', { version: previous.version })}</span>
          <Button size="sm" variant="outline" onClick={() => {
            choose({ projectId: project.id, runId: previous.id, version: previous.version })
          }}>{t('openRun')}</Button>
        </div>
        {(previous.status === 'active' || previous.status === 'pending') && <Progress t={t} run={previous} />}
      </section>}
      {focus === 'overview' && <>
        <section className={css.group}>
          <h3 className={css.heading}>{t('trainingGoal')}</h3>
          <div className={css.goal}>{project.goal}</div>
          <div className={css.facts}>
            <span>{t(project.version === project.latestVersion ? 'brief' : 'historical', { version: project.version })}</span>
            {project.method && <span>{project.method}</span>}
          </div>
        </section>
        <section className={css.highlight}>
          {evaluation && <EvaluationSummary t={t} evaluation={evaluation} />}
          {!evaluation && <Summary value={matching} progress={progress} target={target} t={t} />}
          <NextAction key={address} value={matching} t={t} change={change}
            prepareDraft={current && previous?.status !== 'active' && previous?.status !== 'pending' ? prepareDraft : undefined} />
        </section>
        <div className={css.row}>
          <span className={css.label}>{t('counts', { train, dev, test })}</span>
          {learning?.comparison && learning.comparison.compared > 0 && <Button size="sm" onClick={() => { change('data') }}>
            {t('reviewDifferences', { count: learning.comparison.disagreements })}
          </Button>}
        </div>
      </>}
      {focus === 'data' && <>
        {learning && <Learning key={address} data={learning} project={project} t={t}
          useResource={useResource} sample={sample} completed={completed}
          prepareDraft={current && !selected ? prepareDraft : undefined} />}
        {learning && <div className={css.row}>
          <h3 className={css.heading}>{t('sampleSplit')}</h3>
          <span>{t('counts', { train, dev, test })}</span>
        </div>}
        {!learning && <Brief project={project} t={t} />}
      </>}
      {focus === 'experiments' && <>
        <h3 className={css.heading}>{t('runSummary')}</h3>
        {progress}
        {!selected && <div className={css.label}>{t(target || value.runs.length ? 'noVersionRun' : 'noRuns')}</div>}
        <Brief project={project} t={t} run={selected} />
        {selected?.acceptance && <div>
          <Button size="sm" variant="outline" onClick={() => { change('evaluation') }}>{t('reviewResults')}</Button>
        </div>}
      </>}
      {focus === 'evaluation' && <>
        {completed && linked && <CompareRuns key={'compare:' + address} value={value} project={linked} sessionId={sessionId} commitId={commitId}
          referenceActions={record => runActions(record, 'models')} directory={directory} useResource={useResource} refresh={refresh} t={t} />}
        {evaluation && <Comparison t={t} evaluation={evaluation} gate={learning?.gate} />}
        {actions}
        {evaluation && reference}
        {selected && <Scores run={selected} t={t} synthetic={!!learning} actions={!evaluation && reference} />}
        {!selected && <div className={css.label}>{t('noSnapshot')}</div>}
        {review && <ErrorReview key={targetKey(review)} origin={reviewSource} recordAddress={address} sessionId={sessionId} target={review} useResource={useResource}
          retryPage={retryPage} appendFeedback={appendFeedback} t={t} />}
        {completed && learning && !evaluation && <AssessmentRequest key={address} t={t} value={value}
          prepareDraft={current && !actions ? prepareDraft : undefined} />}
      </>}
      {focus === 'models' && (evaluation ? <>
        {delivery && <Receipt t={t} receipt={delivery} />}
        {actions}
        <ModelRecord project={project} evaluation={evaluation} t={t} />
      </>
        : <div className={css.label}>{t('noSnapshot')}</div>)}
    </div>
  </>
}

/** A version card can open the next confirmation only while the same brief is still untrained. */
function BriefStep({ version, linked, t, directory, sessionId, useResource, prepareDraft }:
  Pick<WorkspaceProps, 'sessionId' | 'directory' | 'useResource' | 't' | 'prepareDraft'> & { version: number; linked: PlaygroundProject }) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const target = { projectId: linked.projectId, version }
  const address = trainingAddress(sessionId, directory, target, linked)
  const { value, status } = useResource<'eidolon-training'>(address)
  if (status !== 'live' || value?.state !== 'ready' || !matchesTarget(target, value)
    || value.selected || value.project.latestVersion !== version || !value.learning) return null
  const decision = value.learning.review?.decision
  if (decision === 'reject') return null
  const reviewed = decision === 'accept'
  const request = () => report(prepareDraft(t(reviewed ? 'prepareRunPrompt' : 'learningAllowPrompt', { version }),
    { address, target, projectId: linked.projectId }))
  return <section className={css.highlight}>
    <div className={css.row}>
      <span>{t(reviewed ? 'learningReady' : 'reviewHint')}</span>
      <Button size="sm" variant="primary" onClick={request}>{t(reviewed ? 'requestTraining' : 'learningAllow')}</Button>
    </div>
    <DraftReview t={t} draft={draft} report={report} />
  </section>
}

function AssessmentRequest({ value, prepareDraft, t }: Copy & { value: Training; prepareDraft: PrepareDraft | undefined }) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const gate = value.learning?.gate
  const run = value.selected
  return <section className={css.group}>
    <h3 className={css.heading}>{t('independentAssessment')}</h3>
    <span className={css.label}>{t(gate ? 'learningPending' : 'learningUnregistered')}</span>
    {gate && <div>{t('learningGate', { field: gate.field, value: gate.falsePositive, limit: gate.maxErrors })}</div>}
    {gate && run && prepareDraft && <div>
      <Button size="sm" variant="outline" onClick={() => {
        report(prepareDraft(t('verifyPrompt', { version: run.version, run: run.id })))
      }}>{t('checkVerification')}</Button>
    </div>}
    <DraftReview t={t} draft={draft} report={report} />
  </section>
}

function Summary({ value, progress, target, t }: Copy & { value: Training; progress: ReactNode; target: Selection }) {
  const { selected, learning } = value
  if (selected) return <>
    <h3 className={css.heading}>{t('runSummary')}</h3>
    {progress}
    <Scores run={selected} t={t} synthetic={!!learning} summary />
    {learning && selected.status === 'done' && <span className={css.label}>
      {t(learning.gate ? 'learningPending' : 'learningUnregistered')}
    </span>}
  </>
  const rejected = learning?.review?.decision === 'reject'
  if (learning && learning.review?.decision !== 'accept') return <>
    <h3 className={css.heading}>{t(rejected ? 'learningRejected' : 'learningReview')}</h3>
    <span>{t(rejected ? 'rejectedHint' : 'reviewHint')}</span>
  </>
  return <>
    <h3 className={css.heading}>{t(target || value.runs.length ? 'noVersionRun' : 'noRuns')}</h3>
    <span>{t(learning ? 'learningReady' : 'noDecision')}</span>
  </>
}

function NextAction({ value, t, change, prepareDraft }: Copy & Pick<Navigation, 'change'> & {
  value: Training; prepareDraft: PrepareDraft | undefined
}) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const { selected, project, learning } = value
  const checkLabels = learning && learning.review?.decision !== 'accept'
  const canReview = selected?.acceptance || selected?.selfTest
  const prepare = !selected && !checkLabels
  return <>
    <div className={css.actions}>
      {canReview && <Button size="sm" variant="primary" onClick={() => { change('evaluation') }}>
        {t(learning?.evaluation ? 'viewEvaluation' : 'reviewResults')}
      </Button>}
      {checkLabels && <Button size="sm" variant="primary" onClick={() => { change('data') }}>{t('inspectLabels')}</Button>}
      {prepare && prepareDraft && <Button size="sm" variant="primary" onClick={() => {
        report(prepareDraft(t('prepareRunPrompt', { version: project.version })))
      }}>{t('requestTraining')}</Button>}
      <Button size="sm" onClick={() => { change('experiments') }}>{t('viewExperiment')}</Button>
    </div>
    <DraftReview draft={draft} report={report} t={t} />
  </>
}
