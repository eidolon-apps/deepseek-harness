/** Browse projects without changing the current chat, pending approvals, or draft destination. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Button, FailureNotice, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconFolderOpenOutlineRegular,
  IconLayersOutlineRegular, Modal, Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonTrainingTarget, PlaygroundFailure, PlaygroundProject, PlaygroundProjectId, PlaygroundVersion } from '../shared/training.ts'
import { projectReference } from '../shared/project-target.ts'
import { draftTarget, singleLinkedProject, type PrepareDraft } from './draft.ts'
import type { ExplorationAction } from './exploration-draft.ts'
import type { NS } from './locales.ts'
import { DraftReview, Preferences, Starters, type StarterHint } from './Playground.tsx'
import { CiteVersion, CompareVersions, LegacyImport } from './ProjectDecisions.tsx'
import { directoryAddress, historyAddress, type ProjectActions, type WorkspaceDirectory } from './projects.ts'
import { readTarget } from './target.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
type Session = Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'useResource' | 'sessionId' | 'useSessions' | 'useInput'>
type Props = Session & Copy & ProjectActions & ExplorationAction & {
  initial: PlaygroundProjectId | undefined
  autoTarget?: boolean
  prepareDraft: PrepareDraft
  reset(target?: EidolonTrainingTarget): void
  record(project?: PlaygroundProject, commitId?: string, hint?: StarterHint): ReactNode
}
type Change = { action: 'create' } | { action: 'link' | 'unlink' | 'newSession'; project: PlaygroundProject }
type State = PlaygroundFailure['state'] | 'sessionFailed' | 'linkFailed'

function short(id: string): string {
  return id.startsWith('session-') ? id.slice(-8) : id.slice(0, 8)
}

function name(project: PlaygroundProject): string {
  return project.title + ' · ' + short(project.projectId)
}

function duplicateTitles(rows: readonly { title: string }[]) {
  const seen = new Set<string>()
  const repeats = new Set<string>()
  for (const { title } of rows) {
    if (seen.has(title)) repeats.add(title)
    seen.add(title)
  }
  return repeats
}

/**
 * @param props - retained Session, navigation, editable drafts and the existing training record view.
 * @returns the authorized workspace directory or the directory-based view for unassigned Sessions.
 */
export function ProjectBrowser(props: Props) {
  const { sessionId, useResource, t, refreshProjects, record } = props
  const { status, value } = useResource<'eidolon-projects'>(directoryAddress(sessionId))
  if (status === 'loading') return <div className={css.center} role="status">{t('loadingProjects')}</div>
  if (status === 'live' && value?.state === 'unassigned' && !props.initial) return record()
  if (status !== 'live' || value?.state !== 'ready') return <div className={css.center}>
    <FailureNotice message={t(value && value.state !== 'ready' ? value.state : 'projectsUnavailable')}
      onRetry={refreshProjects} retryLabel={t('retry')} />
  </div>
  return <Projects key={value.workspaceId} {...props} workspace={value} />
}

function Projects({ workspace, sessionId, useSessions, useInput, t, initial, autoTarget, prepareDraft, record, reset, ...actions }:
  Props & { workspace: WorkspaceDirectory }) {
  const [picker, setPicker] = useState<'closed' | 'linked' | 'all'>('closed')
  const manage = picker === 'all'
  const [importing, inspect] = useState(false)
  const [query, search] = useState('')
  const [change, confirm] = useState<Change>()
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const marker = useInput(input => draftTarget(input.draft))
  const linked = useMemo(() => workspace.projects.filter(row => row.linkedSessionIds.includes(sessionId)), [workspace, sessionId])
  const duplicates = useMemo(() => duplicateTitles(workspace.projects), [workspace])
  const target = marker === undefined ? undefined : linked.find(row => !row.archived && projectReference(row) === marker)
  const single = marker === undefined ? singleLinkedProject(linked, sessionId) : undefined
  const only = linked.length === 1 ? linked[0] : undefined
  const [view, select] = useState(initial ?? target?.projectId ?? single?.projectId ?? only?.projectId)
  const [commit, setCommit] = useState<string>()
  const pin = (id?: string, target?: EidolonTrainingTarget) => {
    setCommit(id)
    reset(target)
  }
  const selected = workspace.projects.find(row => row.projectId === view)
  const browse = (id?: PlaygroundProjectId) => {
    select(id)
    pin(undefined)
    report(undefined)
    search('')
    setPicker('closed')
  }
  const rows = manage ? workspace.projects : linked
  const index = useMemo(() => new TextSearchIndex(rows, row => ({ fuzzy: [row.title], substring: [row.projectId] })), [rows])
  const results = query.trim() ? index.search(query) : rows
  const writable = selected && linked.includes(selected) && !selected.archived && !commit
  let hint: StarterHint = 'chooseHint'
  if (autoTarget && single === selected) hint = 'defaultHint'
  if (marker !== undefined) hint = target === selected ? 'selectedHint' : 'switchHint'
  const linkHint = t(autoTarget ? 'autoLinkHint' : 'linkHint')
  const sessionName = useSessions(list => list.byId[sessionId]?.title ?? t('newSession') + ' · ' + short(sessionId))
  const expanded = picker !== 'closed' || !selected
  const emptyList = manage || !workspace.projects.length ? 'noProjects' : 'noLinks'
  const togglePicker = () => {
    search('')
    setPicker(expanded ? 'closed' : 'linked')
  }
  return <div className={css.pane}>
    <section className={css.projectHeader}>
      <header className={css.row}>
        {selected ? <>
          <h2 className={css.projectTitle}>
            <Button className={css.picker} aria-expanded={expanded} onClick={togglePicker}>
              <span>{selected.title}</span>
              <IconChevronDownOutlineRegular size={16} />
            </Button>
          </h2>
          <div className={css.actions}>
            {selected.archived || commit ? <span className={css.label}>{t(commit ? 'pinnedVersion' : 'archived')}</span>
              : <TargetControl t={t} writable={!!writable} hint={hint}
                onLink={() => { confirm({ action: 'link', project: selected }) }}
                onSelect={() => { report(prepareDraft('', undefined, selected)) }} />}
            <Versions key={selected.projectId} sessionId={sessionId} project={selected} useResource={actions.useResource}
              t={t} commit={commit} pin={pin} workspace={workspace} manageProject={actions.manageProject}
              view={(id, version) => { browse(id); pin(version) }} />
          </div>
        </> : <h2 className={css.title}>{t(workspace.projects.length ? 'pickProject' : 'firstProject')}</h2>}
      </header>
      {expanded && <div className={css.directory}>
        <div className={css.row}>
          <span className={css.meta}><IconFolderOpenOutlineRegular size={15} />{workspace.workspaceName}</span>
          <div className={css.actions}>
            <Button size="sm" aria-expanded={manage} onClick={() => { setPicker(manage ? 'linked' : 'all'); search('') }}>
              {t(manage ? 'doneManaging' : 'manageLinks')}
            </Button>
            <Button size="sm" variant={workspace.projects.length ? 'outline' : 'primary'}
              onClick={() => { confirm({ action: 'create' }) }}>{t('newProject')}</Button>
          </div>
        </div>
        {rows.length > 0 && <h2 className={css.heading}>{t(manage ? 'allProjects' : 'linkedProjects', { count: rows.length })}</h2>}
        {(manage || rows.length > 4) && <div className={css.editor}>
          <input type="search" aria-label={t('findProject')} placeholder={t('findProject')} value={query}
            onChange={event => { search(event.currentTarget.value) }} />
        </div>}
        {results.length > 0 && <div className={css.list}>
          {results.map(row => {
            const included = linked.includes(row)
            return <div key={row.projectId} className={css.entry} data-selected={view === row.projectId}>
              <Button className={css.project} aria-pressed={view === row.projectId} onClick={() => { browse(row.projectId) }}>
                <span className={css.name}>{row.title}</span>
                {duplicates.has(row.title) && <span className={css.code}>{short(row.projectId)}</span>}
                {row.archived && <span>{t('archivedLabel')}</span>}
                {!row.archived && target === row && <Tag tone="info">{t('writeTarget')}</Tag>}
                {!row.archived && target !== row && !manage && <IconChevronRightOutlineRegular size={14} />}
              </Button>
              {manage && !row.archived && <Button size="sm" aria-label={t(included ? 'unlinkNamed' : 'linkNamed', { name: name(row) })}
                onClick={() => { confirm({ action: included ? 'unlink' : 'link', project: row }) }}>
                {t(included ? 'unlink' : 'link')}
              </Button>}
            </div>
          })}
        </div>}
        {!results.length && <div className={css.label}>{t(query.trim() ? 'noMatches' : emptyList)}</div>}
        {manage && <div className={css.row}>
          <div className={css.label}>{linkHint}</div>
          <Button size="sm" variant="outline" onClick={() => { inspect(true) }}>{t('importRecord')}</Button>
        </div>}
        {selected && <LinkedSessions key={selected.projectId} t={t} sessionId={sessionId} project={selected} useSessions={useSessions}
          openSession={actions.openSession} start={() => { confirm({ action: 'newSession', project: selected }) }} />}
      </div>}
      {marker !== undefined && !target && <div className={css.warning} role="status">{t('targetExpired')}</div>}
      {target && target !== selected && <span className={css.label}>{t('draftDestination', { title: duplicates.has(target.title) ? name(target) : target.title })}</span>}
      {selected && draft !== 'added' && <DraftReview t={t} draft={draft} report={report} />}
    </section>
    {selected && record(selected, commit, hint)}
    {!selected && view && <FailureNotice message={t('mismatch')} retryLabel={t('showProjects')}
      onRetry={() => { browse(); setPicker('all') }} />}
    {!view && <>
      <Starters t={t} prepareDraft={prepareDraft} hint="discussHint" />
      <Preferences t={t} prepareDraft={prepareDraft} beginExploration={actions.beginExploration} />
    </>}
    {importing && <LegacyImport t={t} sessionId={sessionId} workspace={workspace} useResource={actions.useResource}
      legacyProject={actions.legacyProject} manageProject={actions.manageProject}
      cancel={() => { inspect(false) }} done={id => { inspect(false); browse(id) }} />}
    {change && <ConfirmChange change={change} workspace={workspace} sessionId={sessionId} sessionName={sessionName} linkHint={linkHint}
      t={t} {...actions} cancel={() => { confirm(undefined) }} done={id => { confirm(undefined); browse(id) }} />}
  </div>
}

function TargetControl({ t, writable, hint, onLink, onSelect }: Copy & {
  hint: StarterHint
  writable: boolean
  onLink(): void
  onSelect(): void
}) {
  if (!writable) return <Button size="sm" variant="outline" onClick={onLink}>{t('linkCurrent')}</Button>
  if (hint === 'defaultHint') return null
  if (hint === 'selectedHint') return <Tag tone="info">{t('destinationSet')}</Tag>
  return <Button size="sm" variant="outline" onClick={onSelect}>
    {t(hint === 'switchHint' ? 'replaceTarget' : 'chooseTarget')}
  </Button>
}

type ProjectProps = Copy & { sessionId: SessionId; project: PlaygroundProject }

function LinkedSessions({ sessionId, project, t, useSessions, openSession, start }:
  ProjectProps & Pick<Session, 'useSessions'> & Pick<ProjectActions, 'openSession'> & { start(): void }) {
  const [preview, inspect] = useState<SessionId>()
  const [query, search] = useState('')
  const sessions = useSessions(list => list.byId)
  const rows = useMemo(() => project.linkedSessionIds.map(id => ({
    id, title: sessions[id]?.title ?? (sessions[id]?.blank ? t('newSession') : t('untitledSession')),
  })).sort((a, b) => Number(b.id === sessionId) - Number(a.id === sessionId)), [project, sessions, sessionId, t])
  const index = useMemo(() => new TextSearchIndex(rows, row => ({ fuzzy: [row.title], substring: [row.id] })), [rows])
  const selected = rows.find(row => row.id === preview)
  const updated = selected && sessions[selected.id]?.updatedAt
  const duplicates = useMemo(() => duplicateTitles(rows), [rows])
  const matches = query.trim() ? index.search(query) : rows
  return <section className={css.group}>
    <div className={css.row}>
      <h3 className={css.heading}>{t('linkedSessions', { count: rows.length })}</h3>
      {!project.archived && <Button size="sm" onClick={start}>{t('newSession')}</Button>}
    </div>
    {(rows.length > 4 || query) && <div className={css.editor}>
      <input type="search" placeholder={t('findSession')} aria-label={t('findSession')} value={query}
        onChange={event => { search(event.currentTarget.value) }} />
    </div>}
    <div className={css.list}>
      {matches.map(({ id, title }) => <div key={id} className={css.session}>
        <span className={css.name}>{title}</span>
        {duplicates.has(title) && <span className={css.code}>{short(id)}</span>}
        {id === sessionId ? <span className={css.label}>{t('here')}</span>
          : <Button size="sm" onClick={() => { inspect(id) }}>{t('previewSession')}</Button>}
      </div>)}
    </div>
    {!matches.length && <div className={css.label}>{t(rows.length ? 'noMatches' : 'noSessions')}</div>}
    {selected && <Modal open title={t('previewSession')} closeLabel={t('cancel')} onClose={() => { inspect(undefined) }}
      description={t('previewHint')} footer={<>
        <Button data-modal-autofocus onClick={() => { inspect(undefined) }}>{t('cancel')}</Button>
        <Button variant="primary" onClick={() => { openSession(selected.id, project) }}>{t('switchSession')}</Button>
      </>}>
      <div className={css.prompt}>
        <div>{selected.title} · {short(selected.id)}</div>
        <div className={css.label}>{name(project)}</div>
        {updated !== undefined && <time>{new Date(updated).toLocaleString()}</time>}
      </div>
    </Modal>}
  </section>
}

type VersionProps = ProjectProps & Pick<Session, 'useResource'> & Pick<ProjectActions, 'manageProject'> & {
  commit: string | undefined; pin(id?: string, target?: EidolonTrainingTarget): void; workspace: WorkspaceDirectory
  view(project: PlaygroundProjectId, commit?: string): void
}

function Versions(props: VersionProps) {
  const { project, t, commit } = props
  const [open, show] = useState(false)
  return <>
    <Button size="sm" icon={<IconLayersOutlineRegular size={14} />} onClick={() => { show(true) }}>
      {commit ? t('versionId', { id: short(commit) }) : t('versions')}
    </Button>
    {open && <Modal open title={t('versions')} description={name(project)} closeLabel={t('cancel')} onClose={() => { show(false) }}>
      <History {...props} pin={(id, target) => { props.pin(id, target); show(false) }}
        view={(id, version) => { props.view(id, version); show(false) }} />
    </Modal>}
  </>
}

const changes = {
  imported: 'imported', reference: 'linkedEvidence', review: 'teacherReview', evaluation: 'independentAssessment',
  delivery: 'artifactDelivery',
  created: 'createdProject', plan: 'changedPlan', brief: 'changedBrief', baseline: 'changedBaseline', standard: 'changedStandard',
  report: 'startedReport', run: 'startedRun', submitted: 'submittedRun', end: 'finishedRun', 'report-end': 'finishedReport',
} as const satisfies Record<PlaygroundVersion['kind'], keyof typeof import('./locales.ts').zh>

function decision(row: PlaygroundVersion, t: Copy['t'], compact = false) {
  const status = !compact && row.status && t(row.status === 'failed' ? 'runFailed' : row.status)
  const run = !(compact && row.taskId) && row.runId && (row.runId.length > 16 ? '…' + row.runId.slice(-8) : row.runId)
  return [t(changes[row.kind]), row.taskId, row.version && t('decisionVersion', { version: row.version }), run, status]
    .filter(Boolean).join(' · ')
}

function versionTarget(projectId: PlaygroundProjectId, row: PlaygroundVersion, history: readonly PlaygroundVersion[]): EidolonTrainingTarget | undefined {
  const { runId, taskId, kind } = row
  const version = row.version ?? (runId && history.find(item => item.kind === 'run' && item.runId === runId)?.version)
  if (!version) return
  if (taskId) return readTarget({ projectId, version, itemId: taskId })
  if (kind === 'plan') return { projectId, version, plan: true }
  if (kind === 'review') return { projectId, version, focus: 'data' }
  if (kind === 'delivery' && runId) return { projectId, version, runId, focus: 'models' }
  if (runId) return { projectId, version, runId, focus: kind === 'evaluation' ? 'evaluation' : 'experiments' }
}

function History(props: VersionProps) {
  const { sessionId, project, t, useResource, commit, pin, workspace, view } = props
  const { status, value } = useResource<'eidolon-history'>(historyAddress(sessionId, project))
  const [mode, choose] = useState<'list' | 'compare' | 'cite'>('list')
  const versions = status === 'live' && value?.state === 'ready' ? value.versions : []
  const linked = project.linkedSessionIds.includes(sessionId) && !project.archived
  const assets = linked ? versions.filter(row => row.kind === 'standard' || (row.kind === 'report-end' && row.status === 'done')) : []
  const label = (row: PlaygroundVersion) => decision(row, t, true)
  if (mode !== 'list' && versions.length) return <div className={css.inventory}>
    <div><Button size="sm" onClick={() => { choose('list') }}>{t('compareBack')}</Button></div>
    {mode === 'compare' && versions.length > 1 && <CompareVersions {...props} versions={versions} label={label} />}
    {mode === 'cite' && (assets.length
      ? <CiteVersion {...props} versions={assets} label={label} done={view} />
      : <FailureNotice message={t('citeMissing')} />)}
  </div>
  return <div className={css.group}>
    {versions.length > 1 && <div className={css.row}>
      <Button size="sm" variant="outline" onClick={() => { choose('compare') }}>{t('compareVersions')}</Button>
      {assets.length > 0 && <Button size="sm" onClick={() => { choose('cite') }}>{t('citeVersion')}</Button>}
    </div>}
    <Button className={css.choice} aria-pressed={!commit} onClick={() => { pin() }}>{t('latestVersion')}</Button>
    {status === 'loading' ? <div role="status">{t('loading')}</div>
      : status !== 'live' || value?.state !== 'ready'
        ? <FailureNotice message={t(value && value.state !== 'ready' ? value.state : 'projectsUnavailable')} />
        : value.versions.length === 0 ? <div className={css.label}>{t('noVersions')}</div>
          : value.versions.map(row => {
            const ref = row.reference
            const source = linked && workspace.projects.find(item => item.projectId === ref?.sourceId
              && !item.archived && item.linkedSessionIds.includes(sessionId))
            return <div className={css.field} key={row.commitId}>
              <Button className={css.choice} title={row.runId} aria-pressed={row.commitId === commit} onClick={() => { pin(row.commitId, versionTarget(project.projectId, row, versions)) }}>
                <span className={css.choiceText}>
                  <span className={css.heading}>{decision(row, t)}</span>
                  <span className={css.label}>{new Date(row.created).toLocaleString()} · {short(row.commitId)}</span>
                </span>
              </Button>
              {row.kind === 'reference' && (ref && source
                ? <Button size="sm" variant="outline" onClick={() => { view(source.projectId, ref.sourceCommit) }}>
                  {t('citeOpen')} · {name(source)} · {t(ref.purpose === 'review' ? 'citeReview' : 'citeCompare')}
                </Button>
                : <div className={css.label}>{t('citeMissing')}</div>)}
            </div>
          })}
  </div>
}

function ConfirmChange({ change, workspace, sessionId, sessionName, linkHint, t, manageProject, startSession, cancel, done }:
  Copy & ProjectActions & {
    sessionId: SessionId; sessionName: string; workspace: WorkspaceDirectory; change: Change; linkHint: string
    cancel(): void; done(id?: PlaygroundProjectId): void
  }) {
  const [title, edit] = useState('')
  const [operationId] = useState(() => crypto.randomUUID())
  const [error, fail] = useState<State>()
  const [busy, wait] = useState(false)
  const active = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => { active.current?.abort() }, [])
  const action = change.action
  const creating = change.action === 'create'
  const changed = !creating && !workspace.projects.some(row => row.projectId === change.project.projectId
    && row.revision === change.project.revision && !row.archived)
  const disabled = busy || changed || (creating && !title.trim()) || (!!error && error !== 'unavailable')
  const submit = async () => {
    if (active.current || disabled) return
    const request = new AbortController()
    active.current = request
    wait(true)
    fail(undefined)
    try {
      if (change.action === 'newSession') {
        const result = await startSession(change.project, request.signal)
        if (!request.signal.aborted && result !== 'opened') fail(result)
        return
      }
      const scope = { sessionId, workspaceId: workspace.workspaceId }
      const result = await manageProject(change.action === 'create'
        ? { ...scope, action: 'create', title: title.trim(), operationId }
        : { ...scope, action: change.action, projectId: change.project.projectId, revision: change.project.revision }, request.signal)
      if (request.signal.aborted) return
      if (result.state === 'ready') done(change.action === 'unlink' ? undefined : result.projectId)
      else fail(result.state)
    } finally {
      active.current = undefined
      if (!request.signal.aborted) wait(false)
    }
  }
  const label = t(action === 'create' ? 'createAndLink' : action)
  const description = { create: t('createHint'), newSession: t('newSessionHint'), unlink: t('unlinkHint'), link: linkHint }
  return <Modal open title={label} closeLabel={t('cancel')} onClose={cancel}
    description={description[action]}
    footer={<>
      <Button onClick={cancel}>{t('cancel')}</Button>
      <Button variant="primary" disabled={disabled} onClick={() => { void submit() }}>{busy ? t('saving') : label}</Button>
    </>}>
    <div className={css.group}>
      <span className={css.label}>{workspace.workspaceName} · {sessionName}</span>
      {creating ? <label className={css.editor}>
        {t('projectName')}
        <input data-modal-autofocus value={title} maxLength={160} disabled={busy || !!error}
          onChange={event => { edit(event.currentTarget.value) }} />
      </label> : <div className={css.prompt}>{name(change.project)}</div>}
      {error ? <FailureNotice message={t(error === 'unavailable' ? 'changeUnknown' : error)} />
        : !busy && changed && <FailureNotice message={t('conflict')} />}
    </div>
  </Modal>
}
