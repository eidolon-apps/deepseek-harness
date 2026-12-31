/** The right tab follows its main Session. Inspecting a card never changes the draft target. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  Button, FailureNotice, IconChevronLeftOutlineRegular, IconFolderOpenOutlineRegular, IconLayersOutlineRegular, IconRefreshOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { artifactReference, type ArtifactKind, type ArtifactOccurrence } from '../shared/artifacts.ts'
import type { EidolonTrainingTarget, PlaygroundFailure, TrainingHead } from '../shared/training.ts'
import { artifactAddress, boardAddress, type CanvasActions } from './canvas.ts'
import { cardKey, collectCards, reportCompletion, selectionKey, type Card, type ResultCard } from './canvas-layout.ts'
import { type AssetActions, draftMaterial } from './Assets.tsx'
import { hasDraftText, materialHint } from './guidance.ts'
import { Evidence, referenceGroups } from './Evidence.tsx'
import { ExploreMenu } from './Playground.tsx'
import { PriorEvidence } from './PriorEvidence.tsx'
import { Receipt } from './Receipt.tsx'
import { cardPoint } from './research-graph.ts'
import { ResearchTrail, type ResearchSelection, type ResearchView } from './ResearchTrail.tsx'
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
  const [selection, select] = useState<ResearchSelection>()
  const [first, compare] = useState<ResearchSelection>()
  const [view, setView] = useState<ResearchView>('map')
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
    </> : <Board {...props} selection={selection} select={select} first={first} compare={compare} view={view} setView={setView}
      canTrain={resource.value.canTrain} head={resource.value.head} browse={() => { show(true) }} />}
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

const noInteraction = { subscribe: () => () => {}, getSnapshot: () => undefined }

function Starters({ t, prepareDraft, chooseAsset, beginExploration, useInput, useSession, placement }: Props & {
  placement: 'welcome' | 'materials' | 'tools'
}) {
  const files = useInput(state => state.attachmentIds.length)
  const references = useInput(state => state.occurrences)
  const writing = useInput(hasDraftText)
  const plain = useInput(state => state.phase === 'plain' && !('hasQuotes' in state && state.hasQuotes))
  const busy = useSession(state => state.running)
  const ongoing = useSession(state => !state.blank)
  const interaction = prepareDraft.interaction ?? noInteraction
  const pending = useSyncExternalStore(interaction.subscribe, interaction.getSnapshot)
  const available = plain && !busy && !pending
  const canReview = available && !files && !references.length && (ongoing || writing)
  const review = canReview && <PriorEvidence t={t} prepareDraft={prepareDraft} useInput={useInput} toolbar={placement === 'tools'} />
  if (placement === 'tools') return review
  const chips = references.filter(row => !row.invalid && row.source.startsWith('eidolon-'))
  const kinds = chips.map(draftMaterial).filter(kind => !!kind)
  if (placement === 'materials' && !kinds.length && !files) return null
  const hasMaterials = chips.length > 0 || files > 0
  const canPreview = available && hasMaterials && kinds.length === references.length
  const emptyHeadingKey = writing || busy || ongoing || pending ? 'guideResumeChat' : 'canvasEmpty'
  const hint = () => {
    if (pending === 'approval') return 'approvalInChat'
    if (pending === 'question') return 'guideQuestion'
    if (pending || busy) return 'guidePending'
    if (files) return 'guideFiles'
    if (writing && chips.length) return 'guideWritten'
    if (chips.length) return materialHint(kinds)
    if (writing) return 'guideDraft'
    return ongoing ? 'guideChat' : 'canvasIntro'
  }
  const body = <>
    {hasMaterials && <ul className={css.materials}>
      {chips.map(chip => <li key={chip.occurrenceId}>{chip.label}</li>)}
      {files > 0 && <li>{t('fileCount', { count: files })}</li>}
    </ul>}
    <span>{t(hint())}</span>
    {canPreview && <span className={css.materialReturn}>{t('materialReturn')}</span>}
  </>
  if (placement === 'materials') return <details className={css.materialPanel}>
    <summary>{t(chips.length ? 'materialSummary' : 'fileCount', { count: chips.length || files })}</summary>
    <div>{body}</div>
  </details>
  return <>
    <h2 className={css.welcome}>{t(hasMaterials ? 'draftMaterials' : emptyHeadingKey)}</h2>
    {hasMaterials ? <div className={css.materialCard}>{body}</div> : body}
    <div className={css.inline}>
      <Button size="sm" variant="outline" aria-haspopup="dialog" icon={<IconLayersOutlineRegular size={15} />}
        onClick={chooseAsset}>{t('reuse')}</Button>
      <ExploreMenu t={t} prepareDraft={prepareDraft} beginExploration={beginExploration} />
      {review}
    </div>
  </>
}

function Board(props: Props & {
  canTrain: boolean; head: TrainingHead; browse(): void
  view: ResearchView; setView(view: ResearchView): void
  first: ResearchSelection | undefined; compare(selection?: ResearchSelection): void
  selection: ResearchSelection | undefined; select(selection?: ResearchSelection): void
}) {
  const { sessionId, useResource, request, head, browse, t, prepareDraft, beginExploration } = props
  const [records, showRecords] = useState(false)
  const [location, locate] = useState<string>()
  const [follow, resume] = useState(false)
  const [depth, earlier] = useState(1)
  const [showSource, original] = useState(false)
  const [opened, read] = useState<{ id: string; target: EidolonTrainingTarget; stamp: number | undefined } | null>()
  const [warning, warn] = useState<'canvasRevealError'>()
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
  const link = request && 'research' in request ? request.research : undefined
  const token = link && 'token' in link ? link : undefined
  const initialRow = opened === undefined && request && 'error' in request && request.error
  const stamp = initialRow ? wanted?.citation?.messageSeq : board?.artifactSeq
  const index = (seq?: number) => artifactAddress(sessionId, depth, token?.resultSeq ?? wanted?.citation?.messageSeq ?? wanted?.resultSeq, seq)
  const address = index(opened ? opened.stamp : stamp)
  const source = useResource<'eidolon-artifacts'>(address)
  const listing = source.status === 'live' && source.value?.state === 'ready' ? source.value : undefined
  const { cards, focus } = useMemo(() => {
    const occurrences = listing?.occurrences ?? []
    const entry = token && request && 'research' in request && token.resultSeq < request.citation.turnSeq
      && occurrences.find(row => !row.citation && row.resultSeq === token.resultSeq && row.kinds.includes(token.kind)
        && artifactReference(row, token.kind) === token.token)
    return collectCards(board?.versions ?? [], head, occurrences, entry && token
      ? { sessionId, occurrence: entry, kind: token.kind } : request)
  }, [board?.versions, head, listing?.occurrences, request, sessionId, token])
  const displayEvidence = count > 0 && (readingEvidence || (!cards.length && !head.revision && !request))
  const destination = location ?? (follow ? undefined : focus)
  const pinned = cards.find(card => cardKey(card.address) === destination)
  const selected = props.selection?.key ?? (pinned && cardPoint(pinned))
  const choose = (card: Card) => {
    props.setView('map')
    locate(cardKey(card.address))
    props.select(card.address.kind === 'plan' && !card.address.itemId ? undefined : { key: cardPoint(card) })
  }
  const requestedRow = request && 'occurrence' in request && (request.kind === 'evaluation' || request.kind === 'run') && request.occurrence.citation
    ? request.error : undefined
  const cited = requestedRow && focus && cards.find(card => cardKey(card.address) === focus)
  const fromChat = cited && cited.type === 'result' && !cited.independent && cited.occurrence.citation
    ? { id: cardKey(cited.address), target: { ...cited.occurrence.target, focus: 'evaluation' as const }, stamp } : undefined
  const reading = opened === undefined ? fromChat : opened
  const current = reading && cards.find(card => cardKey(card.address) === reading.id)
  const sameRun = current?.type === 'result' && reading?.target.runId === current.address.runId
    && reading?.target.version === current.address.version
  const internal = sameRun && current.address.kind === 'evaluation' && !current.independent
  const followRun = internal || (sameRun && current.address.kind === 'run')
  const assessment = sameRun && current.address.runId && (current.address.kind === 'run' || current.address.kind === 'evaluation')
    ? current : undefined
  const peer = assessment && assessmentPeer(assessment, cards)
  const openAssessment = (card: ResultCard, stamp: number | undefined) => {
    choose(card)
    read({ id: cardKey(card.address), target: detailTarget(card.occurrence, 'evaluation'), stamp })
  }
  const openStep = (card: ResultCard, requested?: 'evaluation' | 'models') => {
    const target = detailTarget(card.occurrence, card.address.kind, requested)
    const id = cardKey(card.address)
    choose(card)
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
    choose(next)
    read({ id: cardKey(next.address), target, stamp: reading.stamp })
  }
  const mode = sameRun && !reading?.target.plan && !reading?.target.itemId ? 'source' : 'history'
  const close = () => { read(null); original(false) }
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
  const showRequest = (citation: Parameters<typeof props.revealCitation>[0]) => {
    const signal = controller.current?.signal
    if (!signal || signal.aborted) return
    void props.revealCitation(citation, signal).then(result => {
      if (!signal.aborted && result !== 'cancelled') warn(result === 'landed' ? undefined : 'canvasRevealError')
    })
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
      {(sameRun || !reading.target.runId) && <Button size="sm" onClick={() => { void reveal(current) }}>{t('canvasReveal')}</Button>}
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
  const hasRecords = cards.length > 0 || head.revision > 0 || count > 0
  const tools = <div className={css.inline}>
    {head.revision > 0 && <Tooltip label={t('currentTaskHint')} side="top" portal>
      <Button size="sm" icon={<IconFolderOpenOutlineRegular size={15} />} onClick={browse}>{t('trainingRecord')}</Button>
    </Tooltip>}
    {props.canTrain && hasRecords && <>
      <Tooltip label={t('reuseDescription')} side="top" portal>
        <Button size="sm" icon={<IconLayersOutlineRegular size={15} />} onClick={props.chooseAsset}>{t('reuse')}</Button>
      </Tooltip>
      <Starters {...props} placement="tools" />
    </>}
    {count > 0 && (cards.length > 0 || head.revision > 0) && <Button size="sm" variant="outline" onClick={() => { setReadingEvidence(!readingEvidence) }}>
      {displayEvidence ? t('canvasBack') : t('evidenceCount', { count })}
    </Button>}
    {listing?.more && <Button size="sm" onClick={() => { earlier(depth + 1) }}>{t('canvasOlder')}</Button>}
  </div>
  const refreshButton = <Button size="sm" icon={<IconRefreshOutlineRegular size={15} />} aria-label={t('canvasRefresh')} onClick={refresh} />
  const receipt = (card: Card, list = false) => <Receipt key={selectionKey(card)} t={t} card={card}
    selected={cardPoint(card) === selected}
    {...list && { locate: () => { choose(card); showRecords(false) } }}
    render={(title, deliveryHeader) => card.type === 'proposal' ? <div className={css.content}>
      <ProposalControls t={t} version={card.version} versions={board?.versions ?? []} prepareDraft={prepareDraft}
        beginExploration={beginExploration} onEdit={() => choose(card)} />
      {(card.version.citation || (request && 'versionId' in request && request.versionId === card.version.versionId && request.citation))
        && <Button size="sm" onClick={() => { void reveal(card) }}>{t('canvasReveal')}</Button>}
    </div> : record(card, completion => <CanvasResult key={cardKey(card.address)} completion={completion}
      compactPlan={!request && !card.historical && !card.occurrence.citation}
      t={t} card={card} title={title} sessionId={sessionId} directory={props.directory} deliveryHeader={deliveryHeader}
      useResource={useResource} refresh={props.refresh} prepareDraft={prepareDraft}
      reveal={part => { void reveal(card, part) }} detail={requested => { openStep(card, requested) }} />)} />
  return <>
    {warning && <FailureNotice message={t(warning)} onRetry={refresh} retryLabel={t('retry')} />}
    {!loading && (!board || !listing) && <PlaygroundNotice board t={t} retry={refresh}
      state={!board ? status === 'live' ? value?.state : undefined : source.status === 'live' ? source.value?.state : undefined} />}
    {board && listing && ((evidence && !count) || (reading && !current)) && <FailureNotice message={t('canvasMissing')} />}
    {displayEvidence && board ? <div className={css.detail}>{props.canTrain && <Starters {...props} placement="materials" />}<Evidence {...props} groups={groups} board={board} target={evidence} /></div>
      : board && listing && (cards.length || head.revision || request || listing.more) ? <>
          <div className={css.detail}>
            {props.canTrain && <Starters {...props} placement="materials" />}
            {records ? <section className={css.receipts} aria-label={t('inspectRecords')}>
              {cards.map(card => receipt(card, true))}
            </section> : <ResearchTrail selected={props.selection} select={props.select} first={props.first} compare={props.compare}
              view={props.view} setView={props.setView}
              occurrences={listing.occurrences} cards={cards} pinned={pinned}
              requested={!!location || (!follow && !!request && !evidence)}
              resume={() => { resume(true); locate(undefined); props.select() }}
              linked={!follow && !location && link && 'key' in link ? link : undefined}
              showRequest={showRequest}
              back={request && 'research' in request && !follow && !location ? () => showRequest(request.citation) : undefined}
              receipt={receipt} fallback={props.children}
              reveal={(occurrence, kind) => { void reveal({ type: 'result', occurrence, address: { kind } }) }}
              t={t} head={head} sessionId={sessionId} directory={props.directory} useResource={useResource} prepareDraft={prepareDraft} />}
          </div>
          <div className={css.tools}>{tools}
            {!!cards.length && <Button size="sm" onClick={() => showRecords(!records)}>{t(records ? 'returnGraph' : 'inspectRecords')}</Button>}
            {refreshButton}
          </div>
        </>
      : loading ? <div role="status" className={css.empty}>{t('loading')}</div>
      : !board || !listing ? null : <div className={css.detail}>
        <div className={css.empty}>
          {props.canTrain ? <Starters {...props} placement="welcome" /> : <span>{t('unavailablePreset')}</span>}
        </div>
      </div>}
    {displayEvidence && board && listing && <div className={css.tools}>{tools}{refreshButton}</div>}
  </>
}
