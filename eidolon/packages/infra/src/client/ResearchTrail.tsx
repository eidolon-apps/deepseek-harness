/** Navigation across published work in the active conversation. Historical cards stay pinned. */
import { useMemo, useState, type ReactNode } from 'react'
import { Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { historyAddress } from './training-state.ts'
import { cardPoint, type ResearchPoint, researchGraph } from './research-graph.ts'
import { ResearchMap, pointLabel } from './ResearchMap.tsx'
import { cardKey, type Card, researchOrigin } from './canvas-layout.ts'
import { artifactReference, type ArtifactKind, type ArtifactOccurrence } from '../shared/artifacts.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { citedAttempt, researchIndex, researchKey } from '../shared/research.ts'
import type { EidolonTrainingTarget, EidolonPlan, EidolonPlanSource, ResearchObservation, EidolonWorkItem, TrainingHead } from '../shared/training.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { CheckSummary, CitedWork, Judgment, Plan, relations, reverse } from './Plan.tsx'
import { matchesSelection } from './target.ts'
import { trainingAddress } from './resource.ts'
import css from './Canvas.module.css'

type Copy = PropsLocale<typeof NS>
type RecordItem = EidolonWorkItem | ResearchObservation
/** Kept by the Session tab across resource refreshes. Never retains record content. */
export type ResearchSelection = { key: string; run?: string; receipt?: string }

type Props = Copy & {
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
  const { t, select, first, compare, pinned, requested, resume, linked } = props
  const selected = props.selected ?? linked
  const request = pinned?.type === 'result' && pinned.occurrence.target.plan ? pinned.occurrence : undefined
  const origins = request && plan?.origins?.filter(row => row.revision === request.target.version)
  const origin = origins?.length === 1 ? origins[0] : undefined
  const latest = plan?.items.find(item => plan.changedIds?.includes(item.id)) ?? plan?.items[0]
  const recent = props.cards.find(card => card.type === 'result' && !card.occurrence.citation)
  const initial = request ? origin && researchKey(origin) : pinned && cardPoint(pinned)
  const next = recent?.type === 'result' && !recent.occurrence.target.plan ? cardPoint(recent)
    : latest ? researchKey(latest) : graph.points.keys().next().value
  const key = selected?.key ?? (requested ? initial : next)
  const active = key && graph.resolve(key)
  if (!plan && !graph.points.size && !requested && head.revision && !props.cards.length && status === 'live' && value?.state === 'ready') {
    return <>{props.fallback}</>
  }
  const onlyReceipt = active && 'card' in active && active.card.type === 'result' && active.card.address.itemId
  if ((!active || onlyReceipt) && status === 'loading') return <div role="status">{t('loading')}</div>
  const unresolved = onlyReceipt && (selected?.run || (linked && !props.selected))
  if (request && origins && origins.length > 1 && !selected) return <div className={css.trailLinks}>
    <strong>{t('researchSwitch')}</strong>
    {origins.map(row => {
      const point = graph.points.get(researchKey(row))
      return point && <Button key={point.key} onClick={() => select({ key: point.key })}>{pointLabel(point, t).title}</Button>
    })}
    <Button onClick={resume}>{t('researchLatest')}</Button>
  </div>
  if (!active || unresolved) return <div role="status">{t('canvasMissing')}<Button size="sm" onClick={resume}>{t('researchLatest')}</Button></div>
  const choose = (id?: string) => { select(id ? { key: id } : undefined); open(false) }
  const candidate = first && graph.resolve(first.key)
  const peer = candidate && ('item' in candidate ? !first?.receipt : cardKey(candidate.card.address) === first?.receipt) ? candidate : undefined
  const source = (point: ResearchPoint, run?: string) => {
    if ('item' in point) {
      const { item } = point
      if (run && (!('deliverable' in item) || !citedAttempt(item, run))) return
      return { key: point.key, title: run ? item.title + ' · ' + run : item.title, address, ...run && { attempt: run }, target: { ownerId: sessionId, itemId: item.id, version: item.version },
        quote: '[train_plan ' + researchKey(item) + (run ? ' run ' + run : '') + ']' }
    }
    const { card } = point
    if (card.type !== 'result' || card.address.ownerId !== sessionId) return
    const target = card.occurrence.target
    const name = pointLabel(point, t).title
    return { key: cardPoint(card), receipt: cardKey(card.address), ...card.address.kind === 'delivery' && { delivery: true as const },
      title: target.runId ? name + ' · ' + target.runId : name, target,
      address: trainingAddress(sessionId, directory, target, { ...card.record, commitId: card.address.commitId }),
      quote: artifactReference(card.occurrence, card.address.kind) }
  }
  const current = source(active, selected?.run)
  const other = peer && source(peer, first?.run)
  return <section className={css.trail} aria-label={t('researchProgress')}>
    <div className={css.header}>
      <strong>{t('researchProgress')}</strong>
      <div className={css.inline}>
        {(selected || requested) && <Button size="sm" onClick={resume}>{t('researchLatest')}</Button>}
        <Menu portal autoFocus compact open={menu} onClose={() => open(false)} selectedId={active.key}
          items={[...graph.points.values()].map(row => {
            const { title, detail } = pointLabel(row, t)
            return { id: row.key, label: title + ' · ' + detail }
          })}
          onSelect={choose} anchor={<Button size="sm" aria-haspopup="menu" aria-expanded={menu} onClick={() => open(!menu)}>
            {t('researchSwitch')}<IconChevronDownOutlineRegular size={14} />
          </Button>} />
      </div>
    </div>
    {!props.occurrences.length && !!plan && <span className={css.metadata}>{t('recordWithoutMessage')}</span>}
    <ResearchMap graph={graph} selected={active.key} choose={choose} t={t} />
    {props.back && (linked?.key === active.key || initial === key)
      && <Button size="sm" onClick={props.back}>{t('linkedMessage')}</Button>}
    {graph.missing.has(active.key) && <div role="status" className={css.metadata}>{t('missingSource')}</div>}
    {first && (!other || !current) && <div role="status" className={css.inline}>
      {other ? other.title : t('canvasMissing')}
      <Button size="sm" onClick={() => compare()}>{t('cancelCompare')}</Button>
    </div>}
    {current && (!first || other) && <Actions key={JSON.stringify([active.key, selected?.run])} t={t} useResource={useResource}
      prepareDraft={props.prepareDraft} current={current} run={selected?.run} other={other} compare={compare} />}
    {'card' in active ? props.receipt(active.card) : plan && <>
      <Trail key={active.key} {...props} history={published} selected={selected ?? { key: active.key }} plan={plan} address={address} />
    </>}
  </section>
}

type Source = { key: string; receipt?: string; attempt?: string; delivery?: true; title: string; address: string; target: EidolonTrainingTarget; quote: string }

function Actions({ t, useResource, prepareDraft, current, run, other, compare }: Copy & {
  useResource: UseResource; prepareDraft: PrepareDraft
  current: Source; run: string | undefined; other: Source | undefined
  compare(selection?: ResearchSelection): void
}) {
  const [notice, setNotice] = useState<Extract<ReturnType<PrepareDraft>, string>>()
  const snapshot = useResource<'eidolon-training'>(current.address)
  const pinned = useResource<'eidolon-training'>(other?.address ?? current.address)
  const ready = (resource: typeof snapshot, source: Source) => resource.status === 'live'
    && !!resource.value && resource.value.state !== 'disconnected' && matchesSelection(source, resource.value)
  if (!ready(snapshot, current)) return <span role="status">{t(snapshot.status === 'loading' ? 'loading' : 'canvasMissing')}</span>
  const draft = (operation: 'branchDraft' | 'redoDraft' | 'compareDraft') => {
    const peer = operation === 'compareDraft' ? other : undefined
    const prompt = peer ? t('compareDraft', { first: peer.title, second: current.title }) : t(operation, { name: current.title })
    const pin = ({ address, target, attempt, delivery }: Source) => ({
      address, target, ...attempt && { attempt }, ...delivery && { delivery },
    })
    const preview = prepareDraft(prompt, {
      ownerId: current.target.ownerId, ...pin(current),
      ...peer && { compare: pin(peer) },
      quote: [peer?.quote, current.quote].filter(Boolean).join('\n'),
      quoteSummary: { label: t('researchFrom'), body: [peer?.title, current.title].filter(Boolean).join(' · '), detail: t('pinnedEvidence') },
    })
    const result = typeof preview === 'string' ? preview : preview.confirm()
    setNotice(result)
    if (peer && result === 'added') compare()
  }
  return <>
    <div className={css.inline}>
      <Button size="sm" variant="outline" onClick={() => draft('branchDraft')}>{t('branchHere')}</Button>
      <Button size="sm" onClick={() => draft('redoDraft')}>{t('redoHere')}</Button>
      {!other ? <Button size="sm" onClick={() => compare({ key: current.key, ...current.receipt && { receipt: current.receipt }, ...run && { run } })}>{t('compareHere')}</Button>
        : <>
          {!ready(pinned, other) && <span role="status">{t(pinned.status === 'loading' ? 'loading' : 'canvasMissing')}</span>}
          {(other.key !== current.key || other.attempt !== current.attempt) && ready(pinned, other) && <Button size="sm" onClick={() => draft('compareDraft')}>{t('compareWith', { name: other.title })}</Button>}
          <Button size="sm" onClick={() => compare()}>{t('cancelCompare')}</Button>
        </>}
    </div>
    {notice && <span role="status">{t(notice)}</span>}
  </>
}

function Trail({ t, plan, prepareDraft, address, history, occurrences, pinned, reveal, selected, select }: Props & {
  plan: EidolonPlan; address: string; history: import('../shared/training.ts').PlaygroundHistory | undefined
}) {
  const [expanded, expand] = useState(false)
  const { records, successors } = useMemo(() => researchIndex(plan), [plan])
  const changed = new Set(plan.changedIds)
  const latest = plan.items.find(item => changed.has(item.id)) ?? plan.items[0]!
  const current = selected ? records.get(selected.key) : latest ?? plan.observations?.[0]
  const run = selected?.run
  if (!current) return <Button size="sm" onClick={() => select(undefined)}>{t('researchLatest')}</Button>
  const original = researchOrigin(plan, current, history, occurrences, run)
  const key = researchKey(current)
  const message = pinned?.type === 'result' && !run && (cardPoint(pinned) === key
    || (pinned.occurrence.target.plan && plan.origins?.some(row => researchKey(row) === key && row.revision === pinned.address.version)))
    ? pinned : undefined
  const related = (successors.get(key) ?? []).filter(row => !run || row.source.run === run)
  const label = (item: RecordItem) => item.title
  const choose = (id: string | undefined) => { select(id ? { key: id } : undefined); expand(false) }
  const links = (title: string | undefined, rows: { item: RecordItem; ref?: EidolonPlanSource }[]) => {
    if (!rows.length) return null
    return <div className={css.trailLinks}>
      {title && <span className={css.metadata}>{title}</span>}
      {rows.map(({ item, ref }) => {
        const cited = ref && records.get(researchKey(ref))
        const outgoing = cited === current
        const attempt = ref?.run && cited && 'deliverable' in cited ? citedAttempt(cited, ref.run) : undefined
        return <Button key={JSON.stringify([researchKey(item), ref?.role])} size="sm" className={css.trailLink}
          disabled={!!ref?.run && !attempt}
          onClick={() => {
            select({ key: researchKey(item), ...!outgoing && ref?.run && { run: ref.run } })
            expand(false)
          }}>
          <span className={css.linkRole}>{ref ? t((outgoing ? reverse : relations)[ref.relation]) + ' · ' + ref.role : item.title}</span>
          <span>{ref ? label(item) : item.title}{ref?.run && <span className={css.metadata}> · {attempt
            ? t('runId') + ' ' + attempt.run : t('canvasMissing')}</span>}</span>
          <IconChevronRightOutlineRegular size={14} />
        </Button>
      })}
    </div>
  }
  const attempts = 'deliverable' in current && current.attempts?.length ? [
    ...current.attempts,
    ...current.run && citedAttempt(current, current.run) ? [{ run: current.run, status: current.status }] : [],
  ] : []
  const incoming = 'sources' in current ? current.sources?.flatMap(ref => {
    const item = records.get(researchKey(ref))
    return item ? [{ item, ref }] : []
  }) : undefined
  return (
    <div className={css.trailBody}>
      <div className={css.header}>
        <strong aria-live="polite">{label(current)}</strong>
        <div className={css.inline}>
          {message && message.occurrence !== original && <Button size="sm"
            onClick={() => reveal(message.occurrence, message.address.kind)}>{t('linkedMessage')}</Button>}
          {original && <Button size="sm" onClick={() => reveal(original, original.kinds.includes('report') ? 'report' : 'plan')}>{t('researchOrigin')}</Button>}
          {run ? <Button size="sm" variant="outline" onClick={() => choose(key)}>{t('researchVersion')}</Button>
            : <Button size="sm" variant="outline" aria-expanded={expanded} onClick={() => expand(!expanded)}>
              {t(expanded ? 'researchClose' : 'canvasDetail')}
            </Button>}
        </div>
      </div>
      {attempts.length > 0 && !run && <div className={css.inline}>
        <span className={css.metadata}>{t('attempts')}</span>
        {attempts.map(attempt => <Button key={attempt.run} size="sm" onClick={() => {
          select({ key, run: attempt.run })
          expand(false)
        }}>{t('attemptLabel', { state: t(attempt.status === 'done' ? 'done' : attempt.status === 'failed' ? 'runFailed' : 'stopped'),
          id: attempt.run })}</Button>)}
      </div>}
      {expanded ? <Plan key={key} plan={plan} address={address} t={t} live prepareDraft={prepareDraft}
        target={{ ownerId: plan.ownerId, itemId: current.id, version: current.version }}
        choose={target => { if (target.itemId) choose(researchKey({ id: target.itemId, version: target.version })) }} /> : <>
        {run && 'deliverable' in current
          ? <CitedWork t={t} item={current} run={run} names={new Map(plan.items.map(item => [item.id, item.title]))} />
          : 'measurements' in current ? <CheckSummary t={t} check={current} compact />
          : current.decision ? <>
            <Judgment t={t} decision={current.decision} />
            {current.why && <div className={css.trailTerms}>{current.why}</div>}
          </> : <>
            <div>{current.question}</div>
            {current.criteria && <div className={css.trailTerms}>{current.criteria}</div>}
            {current.missing.length > 0 && <div>{t('guideGap', { items: current.missing.join(' · ') })}</div>}
          </>}
        {links(t('researchFrom'), incoming ?? [])}
        {links(t('researchAfter'), related.map(({ item, source }) => ({ item, ref: source })))}
      </>}
    </div>
  )
}
