/** The right tab follows its main Session. Inspecting a card never changes the draft target. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Button, FailureNotice, IconChevronDownOutlineRegular, IconFolderOpenOutlineRegular, IconRefreshOutlineRegular, Menu,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LayoutInput, SavedProposal } from '../shared/board.ts'
import type { EidolonTrainingTarget, PlaygroundProject } from '../shared/training.ts'
import { artifactAddress, boardAddress, type CanvasActions } from './canvas.ts'
import { cardKey, collectCards, type Card } from './canvas-layout.ts'
import { SessionCanvas } from './SessionCanvas.tsx'
import { CanvasResult } from './CanvasResult.tsx'
import type { ErrorOrigin } from './feedback.ts'
import type { PrepareDraft } from './draft.ts'
import type { ExplorationAction } from './exploration-draft.ts'
import type { NS } from './locales.ts'
import { Preferences, Starters } from './Playground.tsx'
import { directoryAddress } from './projects.ts'
import { ProposalControls } from './Proposal.tsx'
import type { CanvasTarget } from './target.ts'
import css from './Canvas.module.css'

type Copy = PropsLocale<typeof NS>
type Props = Copy & CanvasActions & ExplorationAction & {
  children: ReactNode; sessionId: SessionId; directory: string; request: CanvasTarget | undefined
  useResource: UseResource; prepareDraft: PrepareDraft; refresh(address: string): void; refreshProjects(): void
  detail(project: PlaygroundProject, commit: string, target: EidolonTrainingTarget, review: ErrorOrigin | undefined, close: () => void,
    choose: (target: EidolonTrainingTarget) => void, followRun: boolean): ReactNode
}

function Version({ t, version, versions, openVersion }: Copy & Pick<CanvasActions, 'openVersion'> & {
  version: SavedProposal; versions: readonly SavedProposal[]
}) {
  const [open, show] = useState(false)
  const items = versions.filter(row => row.proposalId === version.proposalId)
  const label = t('canvasVersion', { version: version.revision })
  if (items.length < 2) return <span className={css.version}>{label}</span>
  return <Menu portal autoFocus compact open={open} onClose={() => { show(false) }}
    selectedId={version.versionId} items={items.map(row => ({ id: row.versionId, label: t('canvasVersion', { version: row.revision }) }))}
    onSelect={id => {
      show(false)
      const next = items.find(row => row.versionId === id)
      if (next) openVersion(next.versionId)
    }}
    anchor={<Button size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => { show(!open) }}>
      {label}<IconChevronDownOutlineRegular size={14} />
    </Button>} />
}

/**
 * @param props - active main Session and existing project and record views.
 * @returns the board, with legacy browsing still available for unassigned directories.
 */
export function BoardPanel(props: Props) {
  const { t, sessionId, useResource, children } = props
  const [browse, show] = useState(false)
  const resource = useResource<'eidolon-projects'>(directoryAddress(sessionId))
  if (resource.status !== 'live' || resource.value?.state !== 'ready') return children
  return <div className={css.panel}>
    {browse ? <>
      <div className={css.toolbar}>
        <Button size="sm" variant="outline" onClick={() => { show(false) }}>{t('canvasBack')}</Button>
      </div>
      {children}
    </> : <Board {...props} key={resource.value.workspaceId}
      projects={resource.value.projects.filter(project => !project.archived && project.linkedSessionIds.includes(sessionId))}
      browse={() => { show(true) }} />}
  </div>
}

function Board(props: Props & { projects: readonly PlaygroundProject[]; browse(): void }) {
  const { sessionId, useResource, request, projects, browse, t, prepareDraft, beginExploration, openVersion } = props
  const [depth, earlier] = useState(1)
  const [editing, edit] = useState<SavedProposal['versionId']>()
  const [opened, read] = useState<{ id: string; target: EidolonTrainingTarget; stamp: number | undefined } | null>()
  const [warning, warn] = useState<'canvasRevealError' | 'canvasConflict' | 'canvasUnconfirmed'>()
  const controller = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    const scope = new AbortController()
    controller.current = scope
    return () => { scope.abort() }
  }, [])
  const { value, status } = useResource<'eidolon-board'>(boardAddress(sessionId))
  const board = status === 'live' && value?.state === 'ready' ? value : undefined
  const wanted = request && 'occurrence' in request ? request.occurrence : undefined
  // Hold the selected publication page while reading. Current membership and the Host binding still gate every render.
  const initialRow = opened === undefined && request && 'error' in request && request.error
  const stamp = initialRow ? wanted?.citation?.messageSeq : board?.artifactSeq
  const address = artifactAddress(sessionId, board ? projects : [], depth, wanted?.citation?.messageSeq ?? wanted?.resultSeq,
    opened ? opened.stamp : stamp)
  const source = useResource<'eidolon-artifacts'>(address)
  const listing = source.status === 'live' && source.value?.state === 'ready' ? source.value : undefined
  const { cards, focus } = collectCards(board?.versions ?? [], projects, listing?.occurrences ?? [], request, editing)
  const requestedRow = request && 'occurrence' in request && (request.kind === 'evaluation' || request.kind === 'run') && request.occurrence.citation
    ? request.error : undefined
  const cited = requestedRow && focus && cards.find(card => cardKey(card.address) === focus)
  const fromChat = cited && cited.type === 'result' && !cited.independent && cited.occurrence.citation
    ? { id: cardKey(cited.address), target: { ...cited.occurrence.target, focus: 'evaluation' as const }, stamp } : undefined
  const reading = opened === undefined ? fromChat : opened
  const current = reading && cards.find(card => cardKey(card.address) === reading.id)
  const readingProject = reading?.target.projectId ?? (initialRow && wanted?.target.projectId)
  const revoked = !!readingProject && !projects.some(project => project.projectId === readingProject)
  useEffect(() => {
    if (revoked) read(null)
  }, [revoked])
  const sameRun = current?.type === 'result' && reading?.target.runId === current.address.runId
    && reading?.target.version === current.address.version
  const followRun = sameRun && current.address.kind === 'run' && (!current.historical || reading?.target.focus === 'evaluation')
  const close = () => { read(null) }
  const refresh = () => { warn(undefined); props.refreshBoard(); props.refreshProjects() }
  const change = async (changes: LayoutInput['changes']) => {
    const signal = controller.current?.signal
    if (!board?.layout || !signal || signal.aborted) return false
    const outcome = await props.saveLayout({ sessionId, revision: board.layout.revision, changes }, signal)
    if (signal.aborted) return false
    warn(outcome.state === 'ready' ? undefined : outcome.state === 'conflict' ? 'canvasConflict' : 'canvasUnconfirmed')
    return outcome.state === 'ready'
  }
  const reveal = async (card: Card) => {
    const signal = controller.current?.signal
    if (!signal || signal.aborted) return
    const citation = request && 'versionId' in request && request.versionId === (card.type === 'proposal' && card.version.versionId)
      ? request.citation : undefined
    const origin = citation ?? (card.type === 'proposal' ? card.version.citation : undefined)
    const result = card.type === 'result'
      ? await props.revealResult(card.occurrence, card.address.kind, signal)
      : origin && await props.revealCitation(origin, signal)
    if (!signal.aborted && result !== 'cancelled') warn(result === 'landed' ? undefined : 'canvasRevealError')
  }
  const loading = status === 'loading' || source.status === 'loading'
  if (board && reading && !revoked && current?.type === 'result') return <>
    <div className={css.toolbar}>
      <Button size="sm" variant="outline" onClick={close}>{t('canvasBack')}</Button>
      <span className={css.context}>{current.project.title}</span>
      <Button size="sm" onClick={() => { void reveal(current) }}>{t('canvasReveal')}</Button>
    </div>
    {warning && <FailureNotice message={t(warning)} />}
    <div className={css.detail}>
      {props.detail(current.project, current.address.commitId, reading.target,
        (current.address.kind === 'evaluation' || followRun) && !current.independent && sameRun
          ? { occurrence: current.occurrence, project: current.project, ...reading === fromChat && requestedRow && { row: requestedRow } }
          : undefined,
        close, target => { read({ ...reading, target }) }, followRun)}
    </div>
  </>
  return <>
    <div className={css.toolbar}>
      <div className={css.inline}>
        <Button size="sm" icon={<IconFolderOpenOutlineRegular size={15} />} onClick={browse}>{t('canvasProjects')}</Button>
        {cards.length > 0 && <span className={css.version}>{t('canvasCount', { count: cards.length })}</span>}
        {listing?.more && <Button size="sm" onClick={() => { earlier(depth + 1) }}>{t('canvasOlder')}</Button>}
      </div>
      <div className={css.inline}>
        <Preferences t={t} prepareDraft={prepareDraft} beginExploration={beginExploration} />
        <Button size="sm" icon={<IconRefreshOutlineRegular size={15} />} aria-label={t('canvasRefresh')} onClick={refresh} />
      </div>
    </div>
    {warning && <FailureNotice message={t(warning)} onRetry={refresh} retryLabel={t('retry')} />}
    {!loading && (!board || !listing) && <FailureNotice message={t('canvasFailure')} onRetry={refresh} retryLabel={t('retry')} />}
    {!loading && ((request && !focus) || (reading && !current)) && <FailureNotice message={t('canvasMissing')} />}
    {board?.layout === null && <FailureNotice message={t('canvasLayout')} />}
    {cards.length && board ? <SessionCanvas t={t} cards={cards} focus={focus} layout={board.layout} change={change}
      version={card => card.type === 'result' ? <span className={css.version}>
        {t(card.historical ? 'canvasHistory' : 'canvasVersion', { version: card.address.version })}</span>
        : <Version t={t} version={card.version} versions={board.versions} openVersion={openVersion} />}
      body={(card, title) => card.type === 'proposal' ? <div className={css.content}>
        <ProposalControls t={t} version={card.version} versions={board.versions} prepareDraft={prepareDraft} beginExploration={beginExploration}
          onEdit={edit} />
        {(card.version.citation || (request && 'versionId' in request && request.versionId === card.version.versionId && request.citation))
          && <Button size="sm" onClick={() => { void reveal(card) }}>{t('canvasReveal')}</Button>}
      </div> : <CanvasResult t={t} card={card} title={title} sessionId={sessionId} directory={props.directory}
        useResource={useResource} refresh={props.refresh} prepareDraft={prepareDraft} beginExploration={beginExploration}
        reveal={() => { void reveal(card) }} detail={requested => {
          const { kind } = card.address
          const focus = kind === 'run' ? (requested ?? 'experiments') : kind === 'evaluation' || kind === 'baseline' ? 'evaluation'
            : kind === 'data' || kind === 'review' ? 'data' : 'overview'
          read({ id: cardKey(card.address), target: { ...card.occurrence.target, focus }, stamp })
        }} />} />
      : loading ? <div role="status" className={css.empty}>{t('loading')}</div>
      : !board || !listing ? null : <div className={css.detail}>
        <div className={css.empty}>
          <h2 className={css.welcome}>{t('canvasEmpty')}</h2>
          <span>{t('canvasIntro')}</span>
          <Starters t={t} prepareDraft={prepareDraft} hint="discussHint" />
        </div>
      </div>}
  </>
}
