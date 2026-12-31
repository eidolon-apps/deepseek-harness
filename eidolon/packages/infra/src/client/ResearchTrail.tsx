/** Navigation across published work in the active conversation. Historical cards stay pinned. */
import { useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, Menu, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { historyAddress } from './training-state.ts'
import { cardPoint, type ResearchLink, type ResearchPoint, researchGraph } from './research-graph.ts'
import { ResearchMap, pointLabel } from './ResearchMap.tsx'
import { FactLinks, StudyReview, type StudyReading } from './StudyReview.tsx'
import { OriginActions } from './StudyChecks.tsx'
import { cardKey, type Card, researchOrigin } from './canvas-layout.ts'
import { artifactReference, type ArtifactCitation, type ArtifactKind, type ArtifactOccurrence } from '../shared/artifacts.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { citedAttempt, researchIndex, researchKey } from '../shared/research.ts'
import type { EidolonTrainingTarget, EidolonPlan, EidolonWorkItem, ResearchObservation, TrainingHead } from '../shared/training.ts'
import { observationDirections } from './directions.ts'
import { DirectionDialog } from './DirectionDialog.tsx'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { CheckSummary, CitedWork, Judgment, TrailWork, relations, reverse } from './Plan.tsx'
import { attemptName, receiptTitle, workTitles } from './ResearchReference.ts'
import { DraftReview } from './Playground.tsx'
import { matchesSelection } from './target.ts'
import { trainingAddress } from './resource.ts'
import css from './Canvas.module.css'
import tab from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>

function finishedRuns(item: EidolonWorkItem) {
  const runs = item.attempts?.map(row => row.run) ?? []
  if (item.run && citedAttempt(item, item.run)) runs.push(item.run)
  return runs
}

/** Kept by the Session tab across resource refreshes. Never retains record content. */
export type ResearchSelection = { key: string; run?: string; receipt?: string }

/** View choice within one Session tab navigation, independent of the current publication. */
export type ResearchView = 'map' | { review: StudyReading }

type Props = Copy & {
  view: ResearchView
  setView(view: ResearchView): void
  pinned: Card | undefined
  requested: boolean
  linked: ResearchSelection | undefined
  back: (() => void) | undefined
  resume(): void
  first: ResearchSelection | undefined
  compare(selection?: ResearchSelection): void
  fallback: ReactNode
  cards: readonly Card[]
  receipt(card: Card): ReactNode
  selected: ResearchSelection | undefined
  select(position?: ResearchSelection): void
  prepareDraft: PrepareDraft
  occurrences: readonly ArtifactOccurrence[]
  showRequest(request: ArtifactCitation): void
  reveal(row: ArtifactOccurrence, kind: ArtifactKind): void
  useResource: UseResource
  head: TrainingHead
}

/**
 * @param props - current authorized record head. No historical snapshot is expanded in place.
 * @returns the research navigator only for the active Session and a live plan.
 */
export function ResearchTrail({ sessionId, directory, ...props }: Props & {
  sessionId: SessionId; directory: string
}) {
  const { useResource, head } = props
  const address = trainingAddress(sessionId, directory, undefined, head)
  const { value, status } = useResource<'eidolon-training'>(address)
  const plan = status === 'live' && (value?.state === 'empty' || value?.state === 'ready') && value.plan?.ownerId === sessionId ? value.plan : undefined
  const history = useResource<'eidolon-history'>(historyAddress(head.ownerId, head))
  const published = history.status === 'live' ? history.value : undefined
  const graph = useMemo(() => researchGraph(plan, props.cards, published), [plan, props.cards, published])
  const [menu, open] = useState(false)
  const trail = useRef<HTMLElement>(null)
  const id = useId()
  const { t, select, first, compare, pinned, requested, resume, linked, view, setView } = props
  const titles = useMemo(() => workTitles(plan, t), [plan, t])
  const selected = props.selected ?? linked
  const request = pinned?.type === 'result' && pinned.occurrence.target.plan ? pinned.occurrence : undefined
  const origins = request && plan?.origins?.filter(row => row.revision === request.target.version)
  const origin = origins?.length === 1 ? origins[0] : undefined
  const latest = plan?.items.find(item => plan.changedIds?.includes(item.id)) ?? plan?.items[0]
  const recent = props.cards.find(card => card.type === 'result' && !card.occurrence.citation)
  const initial = request ? origin && researchKey(origin) : pinned && cardPoint(pinned)
  // A blocked check has a publication but no successful tool card. Reopen its exact work before older receipts.
  const last = published?.state === 'ready' && published.versions[0]
  const checked = last && last.kind === 'report-check' && plan?.items.find(item =>
    item.id === last.taskId && item.version === last.version && item.inputBlock)
  const next = checked ? researchKey(checked)
    : recent?.type === 'result' && !recent.occurrence.target.plan ? cardPoint(recent)
      : latest ? researchKey(latest) : graph.points.keys().next().value
  const key = selected?.key ?? (requested ? initial : next)
  const active = key && graph.resolve(key)
  if (!plan && !graph.points.size && !requested && head.revision && !props.cards.length && status === 'live' && value?.state === 'ready') {
    return <>{props.fallback}</>
  }
  const onlyReceipt = active && 'card' in active && active.card.type === 'result' && active.card.address.itemId
  if ((!active || onlyReceipt || view !== 'map') && status === 'loading') return <div role="status">{t('loading')}</div>
  const unresolved = onlyReceipt && (selected?.run || (linked && !props.selected))
  const describe = (point: ResearchPoint) => {
    if ('card' in point && point.card.type === 'result') {
      const { occurrence, address } = point.card
      return receiptTitle(occurrence, address.kind, published, t)
    }
    const { title, detail } = pointLabel(point, t)
    const name = titles.get(point.key) ?? title
    if ('item' in point && 'measurements' in point.item && point.item.inspection) return name
    return name + ' · ' + detail
  }
  if (request && origins && origins.length > 1 && !selected) return <div className={css.trailLinks}>
    <strong>{t('researchSwitch')}</strong>
    {origins.map(row => {
      const point = graph.points.get(researchKey(row))
      return point && <Button key={point.key} onClick={() => select({ key: point.key })}>{describe(point)}</Button>
    })}
    <Button onClick={resume}>{t('researchLatest')}</Button>
  </div>
  const attemptMissing = selected?.run && (!active || !('item' in active) || !('deliverable' in active.item)
    || !attemptName(active.item, selected.run, t))
  if (!active || unresolved || attemptMissing) return <div role="status" className={css.inline}>
    {t('canvasMissing')}
    {first && <Button size="sm" onClick={() => compare()}>{t('cancelCompare')}</Button>}
    <Button size="sm" onClick={resume}>{t('researchLatest')}</Button>
  </div>
  const choose = (id?: string) => { select(id ? { key: id } : undefined); open(false); setView('map') }
  const candidate = first && graph.resolve(first.key)
  const peer = candidate && ('item' in candidate ? !first?.receipt : cardKey(candidate.card.address) === first?.receipt) ? candidate : undefined
  const source = (point: ResearchPoint, run?: string): Source | undefined => {
    if ('item' in point) {
      const { item } = point
      if (run && (!('deliverable' in item) || !citedAttempt(item, run))) return
      const name = titles.get(point.key) ?? item.title
      const attempt = run && 'deliverable' in item && attemptName(item, run, t)
      const title = attempt ? name + ' · ' + attempt : name
      return { key: point.key, title, address, ...run && { attempt: run }, target: { ownerId: sessionId, itemId: item.id, version: item.version },
        quote: '[train_plan ' + researchKey(item) + (run ? ' run ' + run : '') + ']' }
    }
    const { card } = point
    if (card.type !== 'result' || card.address.ownerId !== sessionId) return
    const target = card.occurrence.target
    return { key: cardPoint(card), receipt: cardKey(card.address), ...card.address.kind === 'delivery' && { delivery: true as const },
      title: describe(point), target,
      address: trainingAddress(sessionId, directory, target, { ...card.record, commitId: card.address.commitId }),
      quote: artifactReference(card.occurrence, card.address.kind) }
  }
  const current = source(active, selected?.run)
  const other = peer && source(peer, first?.run)
  const anchor = other ?? current
  let hint: ActionProps['hint']
  if (anchor && anchor.key === current?.key) {
    if (anchor.attempt && 'item' in active && 'deliverable' in active.item
      && finishedRuns(active.item).some(run => run !== anchor.attempt)) hint = 'compareChooseAttempt'
    else if ([...graph.points.values()].some(point => point.key !== active.key && source(point))) hint = 'compareChooseNode'
  }
  const atCitation = linked ? linked.key === active.key && linked.run === selected?.run : initial === key && !selected?.run
  const studies = plan?.items.length || plan?.observations?.length ? plan : undefined
  const reviewing = !!studies && view !== 'map'
  const map = { value: 'map', label: t('studyMap'), id: id + 'map', panelId: id + 'map-panel' } as const
  const count = studies?.items.filter(item => item.decision).length ?? 0
  const total = t('studyJudgmentCount', { count })
  const reviewLabel = count > 1 ? <>{t('studyReview')}<span className={css.judgmentCount}
    role="img" aria-label={total} title={total}>{count}</span></> : t('studyReview')
  const review = { value: 'review', label: reviewLabel, id: id + 'review', panelId: id + 'review-panel' } as const
  const openRecord = (key: string, run?: string) => {
    select({ key, ...run && { run } })
    setView('map')
    trail.current?.ownerDocument.getElementById(map.id)?.focus()
  }
  return <section className={css.trail} aria-label={t('researchProgress')} ref={trail}>
    <div className={css.header}>
      <strong>{t('researchProgress')}</strong>
      <div className={css.inline}>
        {(selected || requested) && <Button size="sm" onClick={() => { setView('map'); resume() }}>{t('researchLatest')}</Button>}
        <Menu portal autoFocus compact open={menu} onClose={() => open(false)} selectedId={active.key}
          items={[...graph.points.values()].map(row => ({ id: row.key, label: describe(row) }))}
          onSelect={choose} anchor={<Button size="sm" aria-haspopup="menu" aria-expanded={menu} onClick={() => open(!menu)}>
            {t('researchSwitch')}<IconChevronDownOutlineRegular size={14} />
          </Button>} />
      </div>
    </div>
    {!props.occurrences.length && !!plan && <span className={css.metadata}>{t('recordWithoutMessage')}</span>}
    {studies && <SegmentedTabs size="sm" items={[map, review]} label={t('researchProgress')} value={reviewing ? 'review' : 'map'}
      onChange={value => {
        if (value === 'map') setView('map')
        else if (view === 'map') setView({ review: {} })
      }} />}
    {studies && <div role="tabpanel" id={review.panelId} aria-labelledby={review.id} hidden={!reviewing}>
      {reviewing && <StudyReview plan={studies} titles={titles} t={t} showRequest={props.showRequest} openRecord={openRecord}
        reading={view.review} change={reading => setView({ review: reading })}
        locations={{ history: published, occurrences: props.occurrences, reveal: props.reveal }} />}
    </div>}
    <div hidden={reviewing} className={reviewing ? undefined : css.trail}
      {...studies && { role: 'tabpanel', id: map.panelId, 'aria-labelledby': map.id }}>
      <ResearchMap graph={graph} selected={active.key} choose={choose} t={t} titles={titles} />
      {props.back && atCitation
        && <Button size="sm" onClick={props.back}>{t('linkedMessage')}</Button>}
      {graph.missing.has(active.key) && <div role="status" className={css.metadata}>{t('missingSource')}</div>}
      {first && (!other || !current) && <div role="status" className={css.inline}>
        {t(other ? 'compareUnavailable' : 'canvasMissing')}
        <Button size="sm" onClick={() => compare()}>{t('cancelCompare')}</Button>
      </div>}
      {current && (!first || other) && <Actions t={t} useResource={useResource} hint={hint}
        prepareDraft={props.prepareDraft} current={current} other={other} compare={compare} />}
      {'card' in active ? props.receipt(active.card) : plan && <>
        <Trail key={active.key} {...props} history={published} selected={selected ?? { key: active.key }} plan={plan} address={address}
          titles={titles} connections={graph.relations} source={first ? undefined : current} />
      </>}
    </div>
  </section>
}

type Source = { key: string; receipt?: string; attempt?: string; delivery?: true; title: string; address: string; target: EidolonTrainingTarget; quote: string }

function researchSelection(t: Copy['t'], current: Source, body = current.title, peer?: Source) {
  const pin = ({ address, target, attempt, delivery }: Source) => ({
    address, target, ...attempt && { attempt }, ...delivery && { delivery },
  })
  return {
    ownerId: current.target.ownerId, ...pin(current),
    ...peer && { compare: pin(peer) },
    research: true as const, quote: [peer?.quote, current.quote].filter(Boolean).join('\n'),
    quoteSummary: { label: t('researchFrom'), body, detail: t('pinnedEvidence') },
  }
}

type ActionProps = Pick<Props, 't' | 'prepareDraft' | 'compare'> & {
  current: Source
  other: Source | undefined
  hint: 'compareChooseNode' | 'compareChooseAttempt' | undefined
}

function Actions({ useResource, ...props }: ActionProps & { useResource: UseResource }) {
  const { t, current, other, compare } = props
  const snapshot = useResource<'eidolon-training'>(current.address)
  const pinned = useResource<'eidolon-training'>(other?.address ?? current.address)
  const ready = (resource: typeof snapshot, source: Source) => resource.status === 'live'
    && !!resource.value && resource.value.state !== 'disconnected' && matchesSelection(source, resource.value)
  const unavailable = !ready(snapshot, current) ? snapshot : undefined
  const blocked = unavailable ?? (other && !ready(pinned, other) ? pinned : undefined)
  if (blocked) return <div className={css.inline}>
    <span role="status">{t(blocked.status === 'loading' ? 'loading' : 'canvasMissing')}</span>
    {other && <Button size="sm" onClick={() => compare()}>{t('cancelCompare')}</Button>}
  </div>
  return <DraftActions key={JSON.stringify([current.quote, other?.quote])} {...props} />
}

const purposes = ['compareOpen', 'compareRead', 'compareDesign', 'compareRetest'] as const
const materialChanges = ['changeBatch', 'changeEvidence', 'changeUndecided', 'changeOwnWords'] as const
type DraftAction = 'branchDraft' | 'redoDraft' | 'compareDraft' | typeof materialChanges[number]

function DraftActions({ t, prepareDraft, current, other, compare, hint }: ActionProps) {
  const [review, setReview] = useState<{ draft: ReturnType<PrepareDraft>; action: DraftAction }>()
  const [purpose, choose] = useState<typeof purposes[number]>('compareOpen')
  const paired = other && other.quote !== current.quote
    && (current.key !== other.key || (!!current.attempt && !!other.attempt))
  const report = (value: ReturnType<PrepareDraft> | undefined, action: DraftAction) => {
    setReview(value && { draft: value, action })
    if (action === 'compareDraft' && value === 'added') compare()
  }
  const draft = (operation: DraftAction) => {
    const name = current.title
    let peer: Source | undefined
    let prompt: string
    let body = name
    if (operation === 'compareDraft') {
      if (!other || !paired) return
      peer = other
      const names = { first: peer.title, second: name }
      if (purpose === 'compareOpen') prompt = peer.title === name ? t('comparePinned') : t('compareDraft', names)
      else prompt = t(`${purpose}Prompt`)
      body = t('researchPair', names)
    } else if (operation === 'branchDraft' || operation === 'redoDraft') {
      prompt = t(operation, { name })
    } else {
      prompt = operation === 'changeOwnWords' ? '' : t(`${operation}Prompt`)
    }
    report(prepareDraft(prompt, researchSelection(t, current, body, peer)), operation)
  }
  return <>
    <div className={css.inline}>
      <Button size="sm" variant="outline" onClick={() => draft('branchDraft')}>{t('branchHere')}</Button>
      <Button size="sm" onClick={() => draft('redoDraft')}>{t('redoHere')}</Button>
      {!other && hint && <Button size="sm" onClick={() => compare({
        key: current.key, ...current.receipt && { receipt: current.receipt }, ...current.attempt && { run: current.attempt },
      })}>{t('compareHere')}</Button>}
      {!other && <Button size="sm" aria-haspopup="dialog" onClick={() => draft('changeUndecided')}>{t('changeMaterials')}</Button>}
      {other && !paired && <span className={css.metadata} role="status">{t(hint ?? 'compareNoOther', { name: other.title })}</span>}
      {other && !paired && <Button size="sm" onClick={() => compare()}>{t('cancelCompare')}</Button>}
    </div>
    {other && paired && <section className={css.comparison}>
      <div className={css.header}>
        <strong>{t('comparePurpose')}</strong>
        <Button size="sm" onClick={() => compare()}>{t('cancelCompare')}</Button>
      </div>
      <div className={css.sources}>
        <span>{other.title}</span>
        <span>{current.title}</span>
      </div>
      <div className={css.compareActions}>
        <label className={tab.field}>
          <select aria-label={t('comparePurpose')} value={purpose}
            onChange={event => { choose(purposes[event.currentTarget.selectedIndex]!) }}>
            {purposes.map(key => <option key={key} value={key}>{t(key)}</option>)}
          </select>
        </label>
        <Button variant="outline" onClick={() => draft('compareDraft')}>
          {t('comparePreview')}
        </Button>
      </div>
    </section>}
    {review && <DraftReview t={t} draft={review.draft} report={value => report(value, review.action)}
      {...materialChanges.some(key => key === review.action) && { choices: materialChanges.map(key => ({
        key, label: t(key), selected: review.action === key, onSelect: () => draft(key),
      })) }} />}
  </>
}

type Destination = { key: string; role?: string; run?: string | undefined; citedRun?: string | undefined }

function CheckDirections({ t, prepareDraft, source, check, plan }: Pick<Props, 't' | 'prepareDraft'> & {
  source: Source; check: ResearchObservation; plan: EidolonPlan
}) {
  const [open, show] = useState(false)
  const directions = observationDirections(t, check)
  if (!directions) return null
  // Keep the citation's own ordinal. The evidence line already gives the scope and count.
  const label = workTitles({ ...plan, items: [], observations: [check] }, t).get(source.key)!
  const title = source.title.replace(label, () => check.title)
  const prepare = (prompt: string) => prepareDraft(prompt, { ...researchSelection(t, source), checkDirection: true })
  return <div className={css.inline}>
    <Button size="sm" variant="outline" aria-haspopup="dialog" onClick={() => show(true)}>{t('checkDirections')}</Button>
    {open && <DirectionDialog t={t} source={title} directions={directions} prepare={prepare} close={() => show(false)} />}
  </div>
}

const noInteraction = { subscribe: () => () => {}, getSnapshot: () => undefined }

function Trail({ t, plan, prepareDraft, address, history, occurrences, pinned, reveal, showRequest, selected, select, titles, connections, first, source }: Props & {
  plan: EidolonPlan; address: string; history: import('../shared/training.ts').PlaygroundHistory | undefined
  titles: ReadonlyMap<string, string>; connections: readonly ResearchLink[]; source: Source | undefined
}) {
  const [expanded, expand] = useState(false)
  const { records, corrections } = useMemo(() => researchIndex(plan), [plan])
  const current = selected && records.get(selected.key)
  const interaction = prepareDraft.interaction ?? noInteraction
  const pending = useSyncExternalStore(interaction.subscribe, interaction.getSnapshot)
  const run = selected?.run
  if (!current) return <Button size="sm" onClick={() => select(undefined)}>{t('researchLatest')}</Button>
  const original = researchOrigin(plan, current, history, occurrences, run)
  const key = researchKey(current)
  const message = pinned?.type === 'result' && !run && (cardPoint(pinned) === key
    || (pinned.occurrence.target.plan && plan.origins?.some(row => researchKey(row) === key && row.revision === pinned.address.version)))
    ? pinned : undefined
  const corrected = new Set(corrections.get(key)?.map(researchKey))
  const attempt = (id: string, runId: string) => {
    const item = records.get(id)
    if (item && 'deliverable' in item) return attemptName(item, runId, t)
  }
  const choose = (id: string | undefined) => { select(id ? { key: id } : undefined); expand(false) }
  const links = (title: string, rows: Destination[]) => {
    if (!rows.length) return null
    return <div className={css.trailLinks}>
      <span className={css.metadata}>{title}</span>
      {rows.map(({ key: destination, role, run: targetRun, citedRun }) => {
        const subject = citedRun && attempt(key, citedRun)
        const result = targetRun && attempt(destination, targetRun)
        return <Button key={JSON.stringify([destination, role, targetRun, citedRun])} size="sm" className={css.trailLink}
          onClick={() => {
            select({ key: destination, ...targetRun && { run: targetRun } })
            expand(false)
          }}>
          {role && <span className={css.linkRole}>{[role, subject].filter(Boolean).join(' · ')}</span>}
          <span>{[titles.get(destination), result].filter(Boolean).join(' · ')}</span>
          <IconChevronRightOutlineRegular size={14} />
        </Button>
      })}
    </div>
  }
  const work = 'deliverable' in current ? current : undefined
  let attempts = work ? finishedRuns(work) : []
  if (first?.key === key && first.run && attempts.includes(first.run) && (!run || run === first.run)) {
    attempts = attempts.filter(id => id !== first.run)
  } else if (run) attempts = []
  else if (work?.run && !attempts.includes(work.run) && attemptName(work, work.run, t)) attempts.push(work.run)
  const incoming: Destination[] = []
  const related: Destination[] = []
  const prerequisites: Destination[] = []
  const branches: Destination[] = []
  const edits: Destination[] = []
  const origin = t(work?.branch?.intent === 'alternative' ? 'researchAlternative' : 'researchContinuation')
  for (const { source, target, branch, citations, prerequisite } of connections) {
    if (target === key) {
      const evidence = Map.groupBy(citations ?? [], ref => ref.run)
      if (branch && !evidence.has(branch.from.run)) branches.push({
        key: source, run: branch.from.run, ...prerequisite && !branch.from.run && { role: t('researchPrerequisite') },
      })
      if (prerequisite && !evidence.has(undefined) && (!branch || branch.from.run)) prerequisites.push({ key: source })
      for (const [attempt, refs] of evidence) {
        const roles = refs.map(ref => t(relations[ref.relation]) + ' · ' + ref.role)
        if (prerequisite && !attempt) roles.unshift(t('researchPrerequisite'))
        if (branch && branch.from.run === attempt) roles.unshift(origin)
        incoming.push({ key: source, role: [...new Set(roles)].join(' / '), run: attempt })
      }
    }
    if (source !== key) continue
    for (const ref of citations ?? []) {
      if (run && ref.run !== run) continue
      const group = ref.relation === 'revise' && corrected.has(target) ? edits : related
      group.push({ key: target, role: t(reverse[ref.relation]) + ' · ' + ref.role, citedRun: ref.run })
    }
  }
  const approved = work && run && citedAttempt(work, run)?.approvedInputs
  const title = [titles.get(key), run && attempt(key, run)].filter(Boolean).join(' · ')
  return (
    <div className={css.trailBody}>
      <div className={css.header}>
        <strong aria-live="polite">{title}</strong>
        <div className={css.inline}>
          {message && message.occurrence !== original && <Button size="sm"
            onClick={() => reveal(message.occurrence, message.address.kind)}>{t('linkedMessage')}</Button>}
          {original && <OriginActions t={t} original={original} showRequest={showRequest} reveal={reveal} />}
          {run ? <Button size="sm" variant="outline" onClick={() => choose(key)}>{t('researchVersion')}</Button>
            : <Button size="sm" variant="outline" aria-expanded={expanded} onClick={() => expand(!expanded)}>
              {t(expanded ? 'researchClose' : 'canvasDetail')}
            </Button>}
        </div>
      </div>
      {work && <FactLinks item={work} t={t} showRequest={showRequest} />}
      {attempts.length > 0 && <div className={css.inline}>
        <span className={css.metadata}>{t('attempts')}</span>
        {attempts.map(id => <Button key={id} size="sm" onClick={() => {
          select({ key, run: id })
          expand(false)
        }}>{attempt(key, id)}</Button>)}
      </div>}
      {approved && <div className={css.metadata}>{t('researchApproval', { count: approved.length })}</div>}
      {run && work ? <CitedWork t={t} plan={plan} item={work} run={run} names={titles} titled />
        : 'measurements' in current ? <CheckSummary t={t} check={current} compact={!expanded} />
          : expanded || current.deliverable !== 'proposal'
            ? <TrailWork key={key} t={t} item={current} names={titles} expanded={expanded}
              plan={plan} address={address} prepareDraft={prepareDraft} />
          : current.decision ? <>
            <Judgment t={t} decision={current.decision} />
            {current.why && <div className={css.trailTerms}>{current.why}</div>}
          </> : <>
            <div>{current.question}</div>
            {current.criteria && <div className={css.trailTerms}>{current.criteria}</div>}
            {current.missing.length > 0 && <div>{t('guideGap', { items: current.missing.join(' · ') })}</div>}
          </>}
      {source && !pending && 'measurements' in current && current.inspection &&
        <CheckDirections key={address} source={source} check={current} plan={plan} t={t} prepareDraft={prepareDraft} />}
      {links(origin, branches)}
      {links(t('researchPrerequisite'), prerequisites)}
      {links(t('researchFrom'), incoming)}
      {links(t('researchCorrections'), edits)}
      {links(t('researchAfter'), related)}
    </div>
  )
}
