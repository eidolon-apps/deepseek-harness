/** The right tab follows its main Session. Inspecting a card never changes the draft target. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Button, FailureNotice, IconChevronLeftOutlineRegular, IconChevronDownOutlineRegular, IconFolderOpenOutlineRegular, IconLayersOutlineRegular, IconRefreshOutlineRegular, Menu, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import type { LayoutInput, SavedProposal } from '../shared/board.ts'
import type { EidolonTrainingTarget, PlaygroundFailure, TrainingHead } from '../shared/training.ts'
import { artifactAddress, boardAddress, type CanvasActions } from './canvas.ts'
import { cardKey, collectCards, groupKey, reportCompletion, selectionKey, type Card, type ResultCard } from './canvas-layout.ts'
import { type AssetActions, draftMaterial } from './Assets.tsx'
import { materialHint } from './guidance.ts'
import { Evidence, referenceGroups } from './Evidence.tsx'
import { ExploreMenu } from './Playground.tsx'
import { IterationAction } from './Iteration.tsx'
import { SessionCanvas, useCanvasView } from './SessionCanvas.tsx'
import { CanvasResult } from './CanvasResult.tsx'
import type { ErrorOrigin } from './feedback.ts'
import type { PrepareDraft } from './draft.ts'
import type { ExplorationAction } from './exploration-draft.ts'
import type { NS } from './locales.ts'
import { type FeedStatus, stateAddress, historyAddress } from './training-state.ts'
import { ProposalControls } from './Proposal.tsx'
import type { CanvasTarget } from './target.ts'
import css from './Canvas.module.css'

type Copy = PropsLocale<typeof NS>
type Props = Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'useInput' | 'useSession'> & Copy & CanvasActions & ExplorationAction & AssetActions & {
  chooseAsset(): void
  children: ReactNode; sessionId: SessionId; directory: string; request: CanvasTarget | undefined
  useResource: UseResource; prepareDraft: PrepareDraft; refresh(address: string): void; refreshTraining(): void
  detail(record: TrainingHead, commit: string, target: EidolonTrainingTarget, review: ErrorOrigin | undefined, close: () => void,
    choose: (target: EidolonTrainingTarget) => void, mode: 'history' | 'source' | 'follow'): ReactNode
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

/** @param props - state of the read that blocked the view and its read-only retry.
 * @returns connection progress, a confirmed denial or an actionable read error.
 */
export function PlaygroundNotice({ t, state, retry, board }: Copy & {
  state: FeedStatus['state'] | PlaygroundFailure['state'] | 'ready' | undefined; retry(): void; board?: boolean
}) {
  if (state === 'reconnecting' || state === 'disconnected') {
    return <div role="status" className={css.empty}>{t(state)}</div>
  }
  const message = state === 'forbidden' || state === 'mismatch' ? t(state) : t(board ? 'canvasFailure' : 'playgroundUnavailable')
  return <FailureNotice message={message} onRetry={retry} retryLabel={t('retry')} />
}

/**
 * @param props - active main Session and existing record and record views.
 * @returns the Session board.
 */
export function BoardPanel(props: Props) {
  const { t, sessionId, useResource, children } = props
  const [browse, show] = useState(false)
  const resource = useResource<'eidolon-playgrounds'>(stateAddress(sessionId))
  if (resource.status !== 'live' || resource.value?.state !== 'ready') {
    if (resource.status === 'loading') return <div role="status" className={css.empty}>{t('loading')}</div>
    return <PlaygroundNotice t={t} state={resource.status === 'live' ? resource.value?.state : undefined} retry={props.refreshTraining} />
  }
  return <div className={css.panel}>
    {browse ? <>
      <div className={css.toolbar}>
        <Button size="sm" icon={<IconChevronLeftOutlineRegular size={16} />} onClick={() => { show(false) }}>{t('canvasBack')}</Button>
      </div>
      <div className={css.detail}>{children}</div>
    </> : <Board {...props} canTrain={resource.value.canTrain} head={resource.value.head} browse={() => { show(true) }} />}
  </div>
}

function ReportRecord({ card, sessionId, useResource, render }: Pick<Props, 'sessionId' | 'useResource'> & {
  card: ResultCard; render(completion?: string): ReactNode
}) {
  const history = useResource<'eidolon-history'>(historyAddress(sessionId, card.record))
  return render(history.status === 'live' ? reportCompletion(card, history.value) : undefined)
}

function detailTarget({ target }: ArtifactOccurrence, kind: ArtifactKind, requested?: EidolonTrainingTarget['focus']): EidolonTrainingTarget {
  if (requested || kind === 'delivery') return { ...target, focus: requested ?? 'models' }
  let focus: EidolonTrainingTarget['focus'] = 'overview'
  if (kind === 'run') focus = 'experiments'
  if (kind === 'evaluation' || kind === 'baseline') focus = 'evaluation'
  if (kind === 'data' || kind === 'review') focus = 'data'
  return { ...target, focus }
}

function assessmentPeer(source: ResultCard, cards: readonly Card[]) {
  return cards.find((card): card is ResultCard => card.type === 'result' && card.address.kind === 'evaluation'
    && card.independent !== source.independent && card.address.ownerId === source.address.ownerId
    && card.address.runId === source.address.runId && card.address.version === source.address.version)
}

/** A new publication may add a retest while a reader is selecting errors on the pinned page. */
function PublishedRetest({ t, useResource, address, source, open }: Pick<Props, 't' | 'useResource'> & {
  address: string; source: ResultCard; open(peer: ResultCard): void
}) {
  const { status, value } = useResource<'eidolon-artifacts'>(address)
  if (status !== 'live' || value?.state !== 'ready') return null
  const peer = assessmentPeer(source, collectCards([], source.record, value.occurrences).cards)
  return peer && <Button size="sm" onClick={() => { open(peer) }}>{t('openRetest')}</Button>
}

function Starters({ t, prepareDraft, chooseAsset, beginExploration, useInput, useSession }: Props) {
  const files = useInput(state => state.attachmentIds.length)
  const references = useInput(state => state.occurrences)
  const writing = useInput(state => !!state.draft.trim())
  const busy = useSession(state => state.running)
  const ongoing = useSession(state => !state.blank)
  const chips = references.filter(row => !row.invalid && row.source.startsWith('eidolon-'))
  const kinds = chips.map(draftMaterial).filter(kind => !!kind)
  const hint = chips.length ? materialHint(kinds) : files ? 'guideFiles' : writing ? 'guideDraft'
    : busy ? 'guidePending' : ongoing ? 'guideChat' : 'canvasIntro'
  return <>
    <h2 className={css.welcome}>{t(chips.length || files ? 'draftMaterials' : 'canvasEmpty')}</h2>
    {(chips.length > 0 || files > 0) && <ul className={css.materials}>
      {chips.map(chip => <li key={chip.occurrenceId}>{chip.label}</li>)}
      {files > 0 && <li>{t('fileCount', { count: files })}</li>}
    </ul>}
    <span>{t(hint)}</span>
    <div className={css.inline}>
      <Button size="sm" variant="outline" aria-haspopup="dialog" icon={<IconLayersOutlineRegular size={15} />}
        onClick={chooseAsset}>{t('reuse')}</Button>
      <ExploreMenu t={t} prepareDraft={prepareDraft} beginExploration={beginExploration} />
    </div>
  </>
}

function Board(props: Props & { canTrain: boolean; head: TrainingHead; browse(): void }) {
  const view = useCanvasView()
  const { sessionId, useResource, request, head, browse, t, prepareDraft, beginExploration, openVersion } = props
  const [depth, earlier] = useState(1)
  const [showSource, original] = useState(false)
  const [editing, edit] = useState<SavedProposal['versionId']>()
  const [opened, read] = useState<{ id: string; originId?: string; target: EidolonTrainingTarget; stamp: number | undefined } | null>()
  const [warning, warn] = useState<'canvasRevealError' | 'canvasConflict' | 'canvasUnconfirmed'>()
  const controller = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    const scope = new AbortController()
    controller.current = scope
    return () => { scope.abort() }
  }, [])
  const { value, status } = useResource<'eidolon-board'>(boardAddress(sessionId))
  const board = status === 'live' && value?.state === 'ready' ? value : undefined
  const evidence = request && 'evidence' in request ? request.evidence : undefined
  const [readingEvidence, setReadingEvidence] = useState(!!evidence)
  const groups = referenceGroups(board?.references)
  const count = (board?.archive?.length ?? 0) + groups.length
  const wanted = request && 'occurrence' in request ? request.occurrence : undefined
  const initialRow = opened === undefined && request && 'error' in request && request.error
  const stamp = initialRow ? wanted?.citation?.messageSeq : board?.artifactSeq
  const index = (seq?: number) => artifactAddress(sessionId, depth, wanted?.citation?.messageSeq ?? wanted?.resultSeq, seq)
  const address = index(opened ? opened.stamp : stamp)
  const source = useResource<'eidolon-artifacts'>(address)
  const listing = source.status === 'live' && source.value?.state === 'ready' ? source.value : undefined
  const { cards, focus } = collectCards(board?.versions ?? [], head, listing?.occurrences ?? [], request, editing)
  const displayEvidence = count > 0 && (readingEvidence || !cards.length)
  const requestedRow = request && 'occurrence' in request && (request.kind === 'evaluation' || request.kind === 'run') && request.occurrence.citation
    ? request.error : undefined
  const cited = requestedRow && focus && cards.find(card => cardKey(card.address) === focus)
  const fromChat = cited && cited.type === 'result' && !cited.independent && cited.occurrence.citation
    ? { id: cardKey(cited.address), target: { ...cited.occurrence.target, focus: 'evaluation' as const }, stamp } : undefined
  const reading = opened === undefined ? fromChat : opened
  const current = reading && cards.find(card => cardKey(card.address) === reading.id)
  const origin = opened?.originId && cards.find(card => cardKey(card.address) === opened.originId)
  const sameRun = current?.type === 'result' && reading?.target.runId === current.address.runId
    && reading?.target.version === current.address.version
  const internal = sameRun && current.address.kind === 'evaluation' && !current.independent
  const followRun = internal || (sameRun && current.address.kind === 'run')
  const assessment = sameRun && current.address.runId && (current.address.kind === 'run' || current.address.kind === 'evaluation')
    ? current : undefined
  const peer = assessment && assessmentPeer(assessment, cards)
  const openAssessment = (card: ResultCard, stamp: number | undefined) => {
    read({ id: cardKey(card.address), target: detailTarget(card.occurrence, 'evaluation'), stamp })
  }
  const openStep = (card: ResultCard, requested?: 'evaluation' | 'models') => {
    const target = detailTarget(card.occurrence, card.address.kind, requested)
    const id = cardKey(card.address)
    // Brief and data snapshots predate execution. Only an unambiguous run can supply this version’s progress.
    if ((!listing?.more || target.runId) && !card.historical && !card.occurrence.citation && (card.address.kind === 'brief' || card.address.kind === 'data')) {
      const runs = cards.filter((row): row is ResultCard => row.type === 'result' && row.address.kind === 'run'
        && row.address.ownerId === target.ownerId && row.address.version === target.version
        && !row.historical && !row.occurrence.citation && !!row.address.runId && (!target.runId || row.address.runId === target.runId))
      const [run] = runs
      if (runs.length === 1 && run) {
        read({ id: cardKey(run.address), originId: id, target: detailTarget(run.occurrence, card.address.kind, requested), stamp })
        return
      }
    }
    read({ id, target, stamp })
  }
  const chooseRun = (target: EidolonTrainingTarget) => {
    if (!reading || current?.type !== 'result') return
    const matching = cards.filter((card): card is ResultCard => card.type === 'result' && !!target.runId
      && card.address.ownerId === target.ownerId && card.address.version === target.version
      && card.address.runId === target.runId)
    const assessment = current.address.kind === 'evaluation'
      ? matching.find(card => card.address.kind === 'evaluation' && card.independent === current.independent) : undefined
    const next = assessment ?? matching.find(card => card.address.kind === 'run')
    if (!next) {
      read({ id: reading.id, stamp: reading.stamp, target })
      return
    }
    original(false)
    const expanded = new Set(view.collapsed)
    expanded.delete(groupKey(next))
    view.fold(expanded)
    view.select(selectionKey(next))
    read({ id: cardKey(next.address), target, stamp: reading.stamp })
  }
  const mode = sameRun && !reading?.target.plan && !reading?.target.itemId ? 'source' : 'history'
  const close = () => { view.focusOnEntry.current = true; read(null); original(false) }
  const record = (card: ResultCard, render: (completion?: string) => ReactNode) => {
    if (card.address.kind !== 'report' || card.historical) return render()
    return <ReportRecord card={card} sessionId={sessionId} useResource={useResource} render={render} />
  }
  const refresh = () => {
    warn(undefined)
    if (board && !listing && (source.status === 'failed' || source.status === 'live')) return props.refreshBoard(address)
    props.refreshBoard()
    props.refreshTraining()
  }
  const change = async (changes: LayoutInput['changes']) => {
    const signal = controller.current?.signal
    if (!board?.layout || !signal || signal.aborted) return false
    const outcome = await props.saveLayout({ sessionId, revision: board.layout.revision, changes }, signal)
    if (signal.aborted) return false
    warn(outcome.state === 'ready' ? undefined : outcome.state === 'conflict' ? 'canvasConflict' : 'canvasUnconfirmed')
    return outcome.state === 'ready'
  }
  const reveal = async (card: Extract<Card, { type: 'proposal' }> | {
    type: 'result'; occurrence: ArtifactOccurrence; address: { kind: ArtifactKind }
  }, part?: 'predictions') => {
    const signal = controller.current?.signal
    if (!signal || signal.aborted) return
    const citation = request && 'versionId' in request && request.versionId === (card.type === 'proposal' && card.version.versionId)
      ? request.citation : undefined
    const origin = citation ?? (card.type === 'proposal' ? card.version.citation : undefined)
    const result = card.type === 'result'
      ? await props.revealResult(card.occurrence, part ?? card.address.kind, signal)
      : origin && await props.revealCitation(origin, signal)
    if (!signal.aborted && result !== 'cancelled') warn(result === 'landed' ? undefined : 'canvasRevealError')
  }
  const loading = status === 'loading' || source.status === 'loading'
  if (board && reading && current?.type === 'result') return record(current, completion => <>
    <div className={css.toolbar}>
      <Button size="sm" icon={<IconChevronLeftOutlineRegular size={16} />} onClick={close}>{t('canvasBack')}</Button>
      <span className={css.context} title={current.record.title}>{current.record.title}</span>
      {peer && <Button size="sm" onClick={() => { openAssessment(peer, reading.stamp) }}>
        {t(peer.independent ? 'openRetest' : 'openAcceptance')}
      </Button>}
      {!peer && assessment && !assessment.independent && board.artifactSeq !== undefined && board.artifactSeq !== reading.stamp &&
        <PublishedRetest t={t} useResource={useResource} address={index(board.artifactSeq)} source={assessment}
          open={card => { openAssessment(card, board.artifactSeq) }} />}
      {completion && <Button size="sm" onClick={() => { original(!showSource) }}>
        {t(showSource ? 'canvasFinished' : 'canvasOriginal')}
      </Button>}
      {(sameRun || !reading.target.runId) && <Button size="sm" onClick={() => { void reveal(origin && origin.type === 'result' ? origin : current) }}>{t('canvasReveal')}</Button>}
    </div>
    {warning && <FailureNotice message={t(warning)} />}
    <div key={reading.id} className={css.detail}>
      {!sameRun && reading.target.runId && <p className={css.metadata} role="status">{t('runReadOnly')}</p>}
      {props.detail(current.record, completion && !showSource ? completion : current.address.commitId, reading.target,
        followRun
          ? { occurrence: current.occurrence, record: current.record, kind: internal ? 'evaluation' : 'run',
            ...reading === fromChat && requestedRow && { row: requestedRow } }
          : undefined,
        close, chooseRun, followRun ? 'follow' : mode)}
    </div>
  </>)
  const tools = <div className={css.inline}>
    {head.revision > 0 && <Tooltip label={t('currentTaskHint')} side="top" portal>
      <Button size="sm" icon={<IconFolderOpenOutlineRegular size={15} />} onClick={browse}>{t('trainingRecord')}</Button>
    </Tooltip>}
    {props.canTrain && (cards.length > 0 || head.revision > 0 || count > 0) && <Tooltip label={t('reuseDescription')} side="top" portal>
      <Button size="sm" icon={<IconLayersOutlineRegular size={15} />} onClick={props.chooseAsset}>{t('reuse')}</Button>
    </Tooltip>}
    {count > 0 && cards.length > 0 && <Button size="sm" variant="outline" onClick={() => { setReadingEvidence(!readingEvidence) }}>
      {displayEvidence ? t('canvasBack') : t('evidenceCount', { count })}
    </Button>}
    {listing?.more && <Button size="sm" onClick={() => { earlier(depth + 1) }}>{t('canvasOlder')}</Button>}
  </div>
  const refreshButton = <Button size="sm" icon={<IconRefreshOutlineRegular size={15} />} aria-label={t('canvasRefresh')} onClick={refresh} />
  return <>
    {warning && <FailureNotice message={t(warning)} onRetry={refresh} retryLabel={t('retry')} />}
    {!loading && (!board || !listing) && <PlaygroundNotice board t={t} retry={refresh}
      state={!board ? status === 'live' ? value?.state : undefined : source.status === 'live' ? source.value?.state : undefined} />}
    {board && listing && ((request && (evidence ? !count : !focus)) || (reading && !current)) && <FailureNotice message={t('canvasMissing')} />}
    {board?.layout === null && <FailureNotice message={t('canvasLayout')} />}
    {displayEvidence && board ? <div className={css.detail}><Evidence {...props} groups={groups} board={board} target={evidence} /></div>
      : cards.length && board ? <SessionCanvas t={t} tools={<>{tools}{refreshButton}</>} cards={cards} focus={focus} layout={board.layout} change={change} view={view}
      planAction={card => <IterationAction key={cardKey(card.address)} whole t={t} card={card} useResource={useResource} sessionId={sessionId}
        directory={props.directory} prepareDraft={prepareDraft} beginExploration={beginExploration} />}
      version={card => card.type === 'result' ? <span className={css.version} title={card.address.runId}>
        {t(card.historical && card.address.kind !== 'run' ? 'canvasHistory' : 'canvasVersion', { version: card.address.version })}
      </span>
        : <Version t={t} version={card.version} versions={board.versions} openVersion={openVersion} />}
      body={(card, title, overview, deliveryHeader) => card.type === 'proposal' ? <div className={css.content}>
        <ProposalControls t={t} version={card.version} versions={board.versions} prepareDraft={prepareDraft} beginExploration={beginExploration}
          onEdit={edit} />
        {(card.version.citation || (request && 'versionId' in request && request.versionId === card.version.versionId && request.citation))
          && <Button size="sm" onClick={() => { void reveal(card) }}>{t('canvasReveal')}</Button>}
      </div> : record(card, completion => <CanvasResult key={cardKey(card.address)} completion={completion} overview={overview}
        t={t} card={card} title={title} sessionId={sessionId} directory={props.directory} deliveryHeader={deliveryHeader}
        useResource={useResource} refresh={props.refresh} prepareDraft={prepareDraft}
        reveal={part => { void reveal(card, part) }} detail={requested => { openStep(card, requested) }} />)} />
      : loading ? <div role="status" className={css.empty}>{t('loading')}</div>
      : !board || !listing ? null
      : head.revision > 0 && !request && !listing.more ? <div className={css.detail}>
        <p role="status" className={css.metadata}>{t('recordWithoutMessage')}</p>
        {props.children}
      </div> : <div className={css.detail}>
        <div className={css.empty}>
          {props.canTrain ? <Starters {...props} /> : <span>{t('unavailablePreset')}</span>}
        </div>
      </div>}
    {(displayEvidence || (!cards.length && head.revision > 0)) && board && listing && <div className={css.tools}>{tools}{refreshButton}</div>}
  </>
}
