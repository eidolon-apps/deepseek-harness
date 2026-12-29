/** Session workspace for training records and user-authored draft feedback. */
import { type ComponentProps, type ReactNode, useEffect, useId, useState } from 'react'
import {
  Button, FailureNotice, IconChevronDownOutlineRegular, IconThinkOutlineRegular, IconLoadingOutlineRegular,
  IconRefreshOutlineRegular, Menu, SegmentedTabs, Tag, type SegmentedTab, type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TrainingBriefView, EidolonTrainingRun, EidolonTrainingRunDetail, EidolonTrainingSnapshot, EidolonTrainingTarget, TrainingHead } from '../shared/training.ts'
import type {} from '@deepseek-ai/dsh-working-directory/types'
import type { AssetActions } from './Assets.tsx'
import { DraftReview } from './Playground.tsx'
import { Plan } from './Plan.tsx'
import { Scores } from './Scores.tsx'
import { TrainingLoss } from './TrainingLoss.tsx'
import { Comparison, EvaluationSummary, Learning, ModelRecord } from './Learning.tsx'
import { ReportReference } from './ReportReference.tsx'
import { stateAddress, historyAddress, reviewAddress } from './training-state.ts'
import { completedRun } from './ErrorReference.ts'
import type { PrepareDraft } from './draft.ts'
import type { ExplorationAction } from './exploration-draft.ts'
import type { NS } from './locales.ts'
import { AnalyzeScores } from './Iteration.tsx'
import type { ErrorOrigin } from './feedback.ts'
import { ErrorReview, type ReviewActions } from './ErrorReview.tsx'
import { CompareRuns } from './CompareRuns.tsx'
import { RunActions, Receipt } from './ModelDelivery.tsx'
import { BoardPanel, PlaygroundNotice } from './BoardPanel.tsx'
import type { CanvasActions } from './canvas.ts'
import { matchesTarget, navigationTarget, targetKey } from './target.ts'
import { trainingAddress } from './resource.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
/** Requests another snapshot of an already-held address. */
export interface TrainingInjected extends ReviewActions, ExplorationAction, CanvasActions, AssetActions {
  chooseAsset(): void
  refreshTraining(): void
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

function Limits({ limits, t }: Copy & { limits: Pick<TrainingBriefView, 'minutes' | 'gpus' | 'memoryGiB'> }) {
  const { minutes, gpus, memoryGiB } = limits
  if (minutes === undefined && gpus === undefined && memoryGiB === undefined) return null
  return <div className={css.facts}>
    {minutes !== undefined && <span>{t('minutes', { count: minutes })}</span>}
    {gpus !== undefined && <span>{gpus === 0 ? t('cpu') : t('gpu', { count: gpus })}</span>}
    {memoryGiB !== undefined && <span>{t('memory', { count: memoryGiB })}</span>}
  </div>
}

function Brief({ record, t, run }: Copy & { record: TrainingBriefView; run?: EidolonTrainingRunDetail | undefined }) {
  const { version, standardVersion, goal, method, train, dev, test } = record
  return <section className={css.report}>
    <h3 className={css.heading}>{t(version === record.latestVersion ? 'brief' : 'historical', { version })}</h3>
    <div className={css.goal}>{goal}</div>
    {method && <div><span className={css.label}>{t('method')}</span> {method}</div>}
    <div className={css.label}>{t('standard', { version: standardVersion })}</div>
    <div>{t('counts', { train, dev, test })}</div>
    {(!run || run.minutes !== record.minutes || run.gpus !== record.gpus || run.memoryGiB !== record.memoryGiB)
      && <Limits limits={record} t={t} />}
  </section>
}

function CheckProgress({ t, run, ownerId, address, prepareDraft }: Copy & {
  run: EidolonTrainingRun; ownerId: TrainingHead['ownerId']; address: string; prepareDraft: PrepareDraft
}) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const target = { ownerId, version: run.version, runId: run.id }
  return <>
    <div className={css.actions}>
      <Button size="sm" variant="outline" onClick={() => {
        report(prepareDraft(t('askProgressPrompt', { run: run.id, version: run.version }), { address, ownerId, target }))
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
    <div className={css.reportTitle}>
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
  const repeated = selected && runs.some(run => run.version === selected.version && run.id !== selected.id)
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
      aria-label={label} aria-haspopup="menu" aria-expanded={open}>
      {selected && !repeated ? t('canvasVersion', { version: selected.version }) : label}<IconChevronDownOutlineRegular size={14} />
    </Button>} />
}

/**
 * Give the guide entry and the live tab chip the same localized title.
 * @param props - dictionary bound by the title slot.
 * @returns the icon and current label.
 */
export function TrainingTitle({ t }: PropsRuntime<'sidebar.right.pane.tab.title'> & Copy) {
  return <><IconThinkOutlineRegular size={16} />{t('title')}</>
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
  const request = params && ('occurrence' in params || 'versionId' in params || 'evidence' in params) && params.sessionId === sessionId ? params : undefined
  if (!request && initial !== undefined) {
    return <TrainingWorkspace key={key} {...props} directory={scope} initial={initial} />
  }
  return <BoardPanel key={key} {...props} directory={scope} request={request}
    detail={(record, commitId, target, reviewSource, close, choose, mode) => {
      const followRun = mode === 'follow'
      const detail = { ...props, directory: scope, record, commitId, target, current: close, choose, followRun, source: mode !== 'history' }
      return followRun && reviewSource ? <RunRecord key={commitId} {...detail} reviewSource={reviewSource} />
        : <RecordView {...detail} reviewSource={reviewSource} />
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
  const resource = props.useResource<'eidolon-playgrounds'>(stateAddress(props.sessionId))
  if (target === null) return <Mismatch t={props.t} current={current} />
  if (resource.status === 'loading') return <div role="status">{props.t('loading')}</div>
  if (resource.status !== 'live' || resource.value?.state !== 'ready') {
    return <PlaygroundNotice t={props.t} state={resource.status === 'live' ? resource.value?.state : undefined} retry={props.refreshTraining} />
  }
  return <RecordView {...props} key={target && targetKey(target)} record={resource.value.head}
    target={target} choose={select} current={current} />
}

function Mismatch({ t, current, planVersion }: Copy & { current(): void; planVersion?: number | undefined }) {
  return <div className={css.center}>
    <FailureNotice message={planVersion ? t('planChanged', { version: planVersion }) : t('mismatch')} role="status" />
    <Button size="sm" variant="outline" onClick={current}>{t('current')}</Button>
  </div>
}

/** Resolve the matching brief and run together. Never fall back across playgrounds or versions. */
function RunRecord(props: ComponentProps<typeof RecordView> & { reviewSource: ErrorOrigin }) {
  const { sessionId, reviewSource, useResource, t } = props
  const [pinned, pin] = useState<string>()
  const address = pinned ?? historyAddress(sessionId, reviewSource.record)
  const history = useResource<'eidolon-history'>(address)
  const end = history.status === 'live' ? completedRun(reviewSource.occurrence, history.value) : undefined
  useEffect(() => { if (end) pin(address) }, [end, address])
  if (!end && (reviewSource.row || props.target?.focus === 'evaluation')) return history.status === 'loading' ? <div role="status">{t('loading')}</div>
    : <FailureNotice message={t('errorExpired')} />
  return <RecordView {...props} commitId={end ?? props.commitId} followRun={!end}
    reviewSource={end ? { ...reviewSource, runEnd: end } : undefined} />
}

function RecordView({ directory, target, sessionId, useResource, refresh, retryPage, appendFeedback,
  prepareDraft: edit, t, current, choose, record, commitId, reviewSource, followRun, source }:
  WorkspaceProps & {
    record: TrainingHead; commitId?: string | undefined
    reviewSource?: ErrorOrigin | undefined
    followRun?: boolean
    source?: boolean
    target: Selection; current(): void; choose(target: EidolonTrainingTarget): void
  }) {
  const [section, change] = useState<Focus>(target?.focus ?? (target?.runId ? 'experiments' : 'overview'))
  const address = trainingAddress(sessionId, directory, target, !followRun ? { ...record, commitId } : record)
  const writable = !commitId && record.ownerId === sessionId
  const prepareDraft: PrepareDraft = (text, selection) => edit(text, selection)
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
  if (record && ((value.state === 'ready' && value.record.id !== record.ownerId)
    || (value.plan && value.plan.ownerId !== record.ownerId))) return <FailureNotice message={t('mismatch')} />
  const live = writable && status === 'live'
  const training = value.state === 'ready' && !target?.plan && !target?.itemId ? value : undefined
  const focus = training ? section : 'overview'
  const back = () => {
    change('overview')
    current()
  }
  return <div className={css.record}>
    {!empty && <header className={css.recordTools}>
      {target && !commitId && <Button size="sm" onClick={back}>{t('current')}</Button>}
      {training && training.runs.length > 0 && <RunMenu runs={training.runs} selected={training.selected} t={t}
        choose={run => {
          if (run.id === target?.runId && run.version === target.version) return
          choose({ ownerId: training.record.id, runId: run.id, version: run.version,
            ...run.status === 'done' && (target?.runId || focus !== 'overview') && { focus } })
        }} />}
      {target && !training?.runs.length && <h2 className={css.heading}>{t('canvasVersion', { version: target.version })}</h2>}
      {!target && !training?.runs.length && <h2 className={css.heading}>{t('trainingRecord')}</h2>}
      <div className={css.actions}>
        <Button size="sm" icon={<IconRefreshOutlineRegular size={14} />} onClick={reload}>{t('refresh')}</Button>
      </div>
    </header>}
    {status === 'failed' && <FailureNotice message={t('stale')} retryLabel={t('retry')} onRetry={reload} />}
    {empty && <span className={css.label}>{t('noRecords')}</span>}
    {training && <TrainingHistory value={training} address={address} target={target} focus={focus} change={change} choose={choose}
      directory={directory} refresh={refresh} commitId={commitId} followUp={status === 'live' && (writable || !!source)}
      live={live} prepareDraft={prepareDraft} head={record} reviewSource={status === 'live' ? reviewSource : undefined}
      t={t} sessionId={sessionId} useResource={useResource} retryPage={retryPage} appendFeedback={appendFeedback} />}
    {plan && <div hidden={focus !== 'overview'}>
      <Plan key={JSON.stringify([plan.ownerId, plan.revision, target?.itemId, target?.version])}
        plan={plan} address={address} live={live} target={target} t={t}
        choose={choose} prepareDraft={prepareDraft} />
    </div>}
  </div>
}

const sections = {
  overview: 'sectionOverview', data: 'sectionData', experiments: 'sectionExperiments',
  evaluation: 'sectionEvaluation', models: 'sectionModels',
} as const satisfies Record<Focus, keyof typeof import('./locales.ts').zh>

type Navigation = { focus: Focus; change(focus: Focus): void }

function TrainingHistory({ value, address, target, focus, change, choose, live, t, sessionId, useResource, retryPage, appendFeedback, prepareDraft, head, reviewSource,
  directory, refresh, commitId, followUp }:
  Pick<WorkspaceProps, 'sessionId' | 'useResource' | 't' | 'directory' | 'refresh'> & ReviewActions & Navigation & {
    commitId: string | undefined
    followUp: boolean
    prepareDraft: PrepareDraft
    head: TrainingHead
    reviewSource: ErrorOrigin | undefined
    choose(target: EidolonTrainingTarget): void
    value: Training
    address: string
    target: Selection
    live: boolean
  }) {
  const id = useId()
  const { selected: latest, ...brief } = value
  const previous = latest && latest.version !== value.record.version ? latest : undefined
  const matching = previous ? brief : value
  const { record, selected, learning }: Training = matching
  const { train, dev, test } = record
  const current = live && record.version === record.latestVersion
  const sample = (current || (followUp && !selected && record.version === record.latestVersion)) && record.train > 0
    ? reviewAddress({ sessionId, revision: head.revision, version: record.version }) : undefined
  const review = (live || (reviewSource && selected?.status === 'done' && !learning?.evaluation)) && selected?.selfTest
    ? { ownerId: record.id, version: selected.version, runId: selected.id, ...reviewSource && { commitId: reviewSource.runEnd ?? reviewSource.occurrence.commitId } }
    : undefined
  const completed = selected?.status === 'done'
  const progress = selected && <Progress run={selected} t={t}>
    {selected.canCheckProgress && followUp &&
      <CheckProgress key={address} t={t} run={selected} ownerId={head.ownerId} address={address} prepareDraft={prepareDraft} />}
  </Progress>
  const evaluation = completed && learning?.evaluation?.run === selected.id ? learning.evaluation : undefined
  const text = completed && matching.textRelease?.run === selected.id ? matching.textRelease : undefined
  const delivery = completed && learning?.delivery?.run === selected.id ? learning.delivery : text?.delivery
  const runActions = (record: Training, section: 'models' | 'evaluation') =>
    record.selected?.status === 'done' && followUp && (record.learning || record.textRelease) &&
      <RunActions t={t} sessionId={sessionId} directory={directory} record={head} run={record.selected} focus={section}
        initial={record.learning ?? record.textRelease!} useResource={useResource} prepareDraft={prepareDraft} refresh={refresh} openModel={() => { change('models') }} />
  const actions = (focus === 'models' || focus === 'evaluation') && runActions(matching, focus)
  const tab = (value: Focus): SegmentedTab<Focus> => ({
    value, label: t(sections[value]), id: id + value, panelId: id + value + '-panel',
  })
  const tabs: [SegmentedTab<Focus>, ...SegmentedTab<Focus>[]] = [tab('overview'), tab('data'), tab('experiments')]
  if (selected?.acceptance || selected?.selfTest || evaluation || focus === 'evaluation') tabs.push(tab('evaluation'))
  if (evaluation || text || focus === 'models') tabs.push(tab('models'))
  const active = tab(focus)
  const reference = current && selected?.acceptance &&
    <ReportReference t={t} address={address} prepareDraft={prepareDraft} value={value} />
  return <>
    <div className={css.tabStrip}>
      <SegmentedTabs items={tabs} value={focus} label={t('trainingRecord')} size="sm" onChange={change} />
    </div>
    <div className={css.group} role="tabpanel" tabIndex={0} id={active.panelId} aria-labelledby={active.id}>
      {!live && followUp && !selected && learning && (focus === 'overview' || focus === 'data') &&
        <BriefStep t={t} version={record.version} head={head} directory={directory} sessionId={sessionId}
          useResource={useResource} prepareDraft={prepareDraft} />}
      {previous && <section className={css.group}>
        <div className={css.row}>
          <span className={css.warning}>{t('runMismatch', { version: previous.version })}</span>
          <Button size="sm" variant="outline" onClick={() => {
            choose({ ownerId: record.id, runId: previous.id, version: previous.version })
          }}>{t('openRun')}</Button>
        </div>
        {(previous.status === 'active' || previous.status === 'pending') && <Progress t={t} run={previous} />}
      </section>}
      {focus === 'overview' && <>
        <section className={css.group}>
          <h3 className={css.heading}>{t('trainingGoal')}</h3>
          <div className={css.goal}>{record.goal}</div>
          <div className={css.facts}>
            <span>{t(record.version === record.latestVersion ? 'brief' : 'historical', { version: record.version })}</span>
            {record.method && <span>{record.method}</span>}
          </div>
        </section>
        <section className={css.highlight}>
          {evaluation && <EvaluationSummary t={t} evaluation={evaluation} gate={learning?.gate} />}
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
        {learning && <Learning key={address} data={learning} record={record} t={t}
          useResource={useResource} sample={sample} completed={completed}
          prepareDraft={current && !selected ? prepareDraft : undefined} />}
        <section className={css.report}>
          <div className={css.reportTitle}>
            <h3 className={css.heading}>{t('sampleSplit')}</h3>
            <span className={css.label}>{t('splitSummary', { count: train + dev + test })}</span>
          </div>
          <dl className={css.split}>
            {([['canvasTrain', train, 'splitTrain'], ['canvasDev', dev, 'splitDev'], ['canvasTest', test, 'splitTest']] as const)
              .map(([label, count, hint]) => <div key={label}>
                <dt>{t(label)}</dt>
                <dd className={css.measure}>{count}</dd>
                <dd className={css.label}>{t(hint)}</dd>
              </div>)}
          </dl>
        </section>
      </>}
      {focus === 'experiments' && <>
        <section className={css.report}>
          <h3 className={css.heading}>{t('runSummary')}</h3>
          {progress}
          {!selected && <div className={css.label}>{t(target || value.runs.length ? 'noVersionRun' : 'noRuns')}</div>}
        </section>
        <Brief record={record} t={t} run={selected} />
        {selected?.acceptance && <div>
          <Button size="sm" variant="outline" onClick={() => { change('evaluation') }}>{t('reviewResults')}</Button>
        </div>}
      </>}
      {focus === 'evaluation' && <>
        {completed && <CompareRuns key={'compare:' + address} value={value} record={head} sessionId={sessionId} commitId={commitId}
          referenceActions={record => runActions(record, 'models')} directory={directory} useResource={useResource} refresh={refresh} t={t} />}
        {evaluation && <Comparison t={t} evaluation={evaluation} gate={learning?.gate} />}
        {evaluation && reference}
        {selected && <Scores run={selected} t={t} synthetic={!!learning} actions={!evaluation && <>
          {reference}
          {completed && selected.acceptance && reviewSource && <div className={css.actions}><AnalyzeScores t={t} address={address} kind={reviewSource.kind}
            occurrence={reviewSource.occurrence} useResource={useResource} prepareDraft={prepareDraft} /></div>}
        </>}
          review={review && <ErrorReview key={targetKey(review)} origin={reviewSource} recordAddress={address} sessionId={sessionId}
            target={review} useResource={useResource} retryPage={retryPage} appendFeedback={appendFeedback} t={t} />} />}
        {!selected && <div className={css.label}>{t('noSnapshot')}</div>}
        {actions}
        {completed && learning && !evaluation && <AssessmentRequest key={address} t={t} value={value}
          prepareDraft={current && !actions ? prepareDraft : undefined} />}
      </>}
      {focus === 'models' && (evaluation || text ? <>
        {actions || (delivery && <Receipt t={t} receipt={delivery} />)}
        {evaluation ? <ModelRecord record={record} evaluation={evaluation} t={t} />
          : <span className={css.label}>{t(text?.canDeliver ? 'internalReady' : 'internalBlocked')}</span>}
      </>
        : <div className={css.label}>{t('noSnapshot')}</div>)}
    </div>
  </>
}

/** A version card can open the next confirmation only while the same brief is still untrained. */
function BriefStep({ version, head, t, directory, sessionId, useResource, prepareDraft }:
  Pick<WorkspaceProps, 'sessionId' | 'directory' | 'useResource' | 't' | 'prepareDraft'> & { version: number; head: TrainingHead }) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const target = { ownerId: head.ownerId, version }
  const address = trainingAddress(sessionId, directory, target, head)
  const { value, status } = useResource<'eidolon-training'>(address)
  if (status !== 'live' || value?.state !== 'ready' || !matchesTarget(target, value)
    || value.selected || value.record.latestVersion !== version || !value.learning) return null
  const decision = value.learning.review?.decision
  if (decision === 'reject') return null
  const reviewed = decision === 'accept'
  const request = () => report(prepareDraft(t(reviewed ? 'prepareRunPrompt' : 'learningAllowPrompt', { version }),
    { address, target, ownerId: head.ownerId }))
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
  const { selected, record, learning } = value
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
        report(prepareDraft(t('prepareRunPrompt', { version: record.version })))
      }}>{t('requestTraining')}</Button>}
      <Button size="sm" onClick={() => { change('experiments') }}>{t('viewExperiment')}</Button>
    </div>
    <DraftReview draft={draft} report={report} t={t} />
  </>
}
