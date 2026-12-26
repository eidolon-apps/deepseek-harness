/** Read-only Session workspace for local training records. */
import { useState } from 'react'
import {
  Button, FailureNotice, IconChevronDownOutlineRegular, IconGaugeOutlineRegular, IconLoadingOutlineRegular,
  IconRefreshOutlineRegular, Menu, Tag, type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonTrainingProject, EidolonTrainingReport, EidolonTrainingRun, EidolonTrainingRunDetail } from '../shared/training.ts'
import type {} from '@deepseek-ai/dsh-working-directory/types'
import type { NS } from './locales.ts'
import { trainingAddress } from './resource.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
/** Requests another snapshot of an already-held address. */
export interface TrainingInjected {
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

function Brief({ project, t }: Copy & { project: EidolonTrainingProject }) {
  const { version, standardVersion, goal, method, train, dev, test } = project
  return <section className={css.group}>
    <h3 className={css.heading}>{t('brief', { version })}</h3>
    <div className={css.goal}>{goal}</div>
    {method && <div><span className={css.label}>{t('method')}</span> {method}</div>}
    <div className={css.label}>{t('standard', { version: standardVersion })}</div>
    <div>{t('counts', { train, dev, test })}</div>
    <Limits limits={project} t={t} />
  </section>
}

function Report({ label, report, t }: Copy & { label: string; report: EidolonTrainingReport }) {
  const { rows, verdict, metric, value, errors, of, limits } = report
  const [only] = limits
  const sameMeasure = limits.length === 1 && only?.isMain === true && only.metric === metric
    && only.value === value && only.verdict === verdict
  return <section className={css.report}>
    <div className={css.row}>
      <h4 className={css.heading}>{label}</h4>
      <Tag tone={VERDICT[verdict]}>{t('verdict', { verdict: t(verdict) })}</Tag>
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

function RunDetails({ run, t }: Copy & { run: EidolonTrainingRunDetail }) {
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
    {acceptance && <Report label={t('acceptance')} report={acceptance} t={t} />}
    {!acceptance && <div className={css.label}>{t('noReport')}</div>}
    {acceptanceUse !== undefined && <div className={css.label}>{t('acceptanceUse', { count: acceptanceUse })}</div>}
    {selfTest && <Report label={t('selfTest')} report={selfTest} t={t} />}
    {baseline && <Report label={t('baseline')} report={baseline} t={t} />}
  </>
}

function RunMenu({ runs, selected, choose, t }: Copy & {
  runs: readonly EidolonTrainingRun[]
  selected: EidolonTrainingRun | undefined
  choose: (runId: string | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const label = selected ? t('run', { id: selected.id, version: selected.version }) : t('select')
  return <Menu portal autoFocus compact open={open} onClose={() => { setOpen(false) }}
    selectedId={selected?.id} items={runs.map(({ id, version, status }) => ({
      id, label: t('choice', { id, version, status: statusLabel(status, t) }),
    }))}
    onSelect={id => { setOpen(false); choose(id === runs[0]?.id ? undefined : id) }}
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
export function TrainingTab({ useTabInfo, useProjection, sessionId, useResource, refresh, t }: Props) {
  const { tab } = useTabInfo()
  const directory = useProjection('workingDirectory')
  const host = useProjection('workingDirectoryHost')
  if (!tab.visible) return null
  const scope = JSON.stringify([directory, host])
  return <TrainingWorkspace key={JSON.stringify([sessionId, scope])} directory={scope} revision={tab.navigation.revision}
    sessionId={sessionId} useResource={useResource} refresh={refresh} t={t} />
}

/**
 * Resolve the brief and the selected run from a single Session-scoped snapshot.
 * @param props - framework hooks and the action bound by the tab.
 * @returns the current read state or the project records.
 */
function TrainingWorkspace({ directory, revision, sessionId, useResource, refresh, t }:
  Pick<Props, 'sessionId' | 'useResource' | 'refresh' | 't'> & { directory: string; revision: number }) {
  const [selection, select] = useState<{ runId: string | undefined; revision: number }>()
  const runId = selection?.revision === revision ? selection.runId : undefined
  const choose = (id: string | undefined) => { select({ runId: id, revision }) }
  const address = trainingAddress(sessionId, directory, runId)
  const { value, status } = useResource<'eidolon-training'>(address)
  const reload = () => { refresh(address) }
  if (status === 'loading') return <div className={css.center} role="status" aria-label={t('loading')}>
    <IconLoadingOutlineRegular className={css.spinner} size={20} />
  </div>
  if (!value || (status === 'failed' && value.state !== 'ready') || value.state === 'unavailable' || value.state === 'forbidden' || value.state === 'disconnected') {
    const message = value && status !== 'failed' ? t(value.state) : t('failed')
    return <div className={css.center}>
      <FailureNotice message={message} retryLabel={t('retry')} onRetry={reload}
        retryDisabled={value?.state === 'disconnected'} />
      {runId !== undefined && <Button size="sm" onClick={() => { choose(undefined) }}>{t('latest')}</Button>}
    </div>
  }
  if (value.state !== 'ready') return <div className={css.center}>
    <IconGaugeOutlineRegular size={28} />
    <h3 className={css.heading}>{t('empty')}</h3>
    <div className={css.label}>{t('emptyHint')}</div>
    <Button size="sm" variant="outline" onClick={reload}>{t('refresh')}</Button>
  </div>
  const { project, runs, selected } = value
  return <div className={css.pane}>
    {status === 'failed' && <FailureNotice message={t('stale')} retryLabel={t('retry')} onRetry={reload} />}
    <section className={css.group}>
      <div className={css.row}>
        <h3 className={css.heading}>{t('runs')}</h3>
        <Button size="sm" icon={<IconRefreshOutlineRegular size={14} />} onClick={reload}>{t('refresh')}</Button>
      </div>
      {runs.length === 0 && <div className={css.label}>{t('noRuns')}</div>}
      {runs.length > 0 && <div className={css.row}>
        <RunMenu runs={runs} selected={selected} choose={choose} t={t} />
        {runId !== undefined && <Button size="sm" onClick={() => { choose(undefined) }}>{t('latest')}</Button>}
      </div>}
      {selected && <RunDetails run={selected} t={t} />}
      {!selected && runs.length > 0 && <div role="status">{t('missing')}</div>}
    </section>
    <Brief project={project} t={t} />
  </div>
}
