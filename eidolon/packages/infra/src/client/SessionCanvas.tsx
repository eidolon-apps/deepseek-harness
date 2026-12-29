/** Version history and optional free arrangement share the same cards and navigation. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import {
  Button, DOCUMENT_ZOOM, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconCompareSplitOutlineRegular, IconGaugeOutlineRegular, IconLayersOutlineRegular,
  IconListPenOutlineRegular, Menu, ZoomControls,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BoardLayout, LayoutInput, Placement } from '../shared/board.ts'
import { arrange, cardKey, groupRecords, overviewColumns, tile, type Card } from './canvas-layout.ts'
import { deliveryActions, deliveryIcons, type Delivery } from './delivery.ts'
import { choiceLabel, fields } from './ProposalReference.ts'
import type { NS } from './locales.ts'
import css from './Canvas.module.css'

const titles = {
  proposal: 'canvasProposal', plan: 'canvasPlan', brief: 'trainingGoal', report: 'canvasReport', review: 'canvasReview',
  run: 'canvasRun', evaluation: 'canvasScore', baseline: 'baselineReport', data: 'canvasData', delivery: 'artifactDelivery',
} as const
type Position = ReturnType<typeof arrange>[number]
type Movement = { id: string; placement: Placement }
type Drag = {
  pointer: number; startX: number; startY: number
} & ({ mode: 'move'; origin: Position } | { mode: 'pan'; left: number; top: number })
type Props = PropsLocale<typeof NS> & {
  view: ReturnType<typeof useCanvasView>
  cards: Card[]
  tools: ReactNode
  focus: string | undefined
  layout: BoardLayout | null
  change(changes: LayoutInput['changes']): Promise<boolean>
  body(card: Card, title: string, overview: boolean, deliveryHeader?: (action?: Delivery['action']) => ReactNode): ReactNode
  version(card: Card): ReactNode
  planAction(card: Extract<Card, { type: 'result' }>): ReactNode
}

/** @returns per-window navigation, retained while this board shows a card's details. */
export function useCanvasView() {
  const [mode, toggle] = useState<'map' | 'list'>('list')
  const [collapsed, fold] = useState<ReadonlySet<string>>(() => new Set(['earlierPlans']))
  const [scale, zoomTo] = useState<number | 'fit'>()
  const [selection, setSelection] = useState<string>()
  const focusOnEntry = useRef(true)
  const select = (id: string) => { focusOnEntry.current = false; setSelection(id) }
  const scroll = useRef({ left: 0, top: 0 })
  return { mode, toggle, scale, zoomTo, selection, select, scroll, focusOnEntry, collapsed, fold }
}

function ProposalSummary({ t, card }: PropsLocale<typeof NS> & { card: Extract<Card, { type: 'proposal' }> }) {
  const { choices } = card.version
  const labels = fields.filter(key => choices[key] && key !== 'goal').map(key => choiceLabel(t, choices, key))
  return <div className={css.content}>
    {labels.length > 0 && <span className={css.summary}>{labels.join(' · ')}</span>}
    {choices.goal && <span className={css.summary}>{choices.goal}</span>}
  </div>
}

function TrainingLocator({ t, positions, selected, jump }: PropsLocale<typeof NS> & {
  positions: Position[]; selected: string | undefined; jump(id: string): void
}) {
  const [open, show] = useState(false)
  const runs = positions.flatMap(({ card, id }) => {
    if (card.type !== 'result' || card.address.kind !== 'run') return []
    const label = t(card.historical ? 'canvasHistory' : 'canvasVersion', { version: card.address.version })
    return [{ id, label: [card.record.title, card.address.runId, label].filter(Boolean).join(' · ') }]
  })
  if (!runs.length) return null
  if (runs.length === 1) return <Button size="sm" onClick={() => { jump(runs[0]!.id) }}>{t('canvasLocateRun')}</Button>
  return <Menu portal autoFocus compact side="top" open={open} onClose={() => { show(false) }}
    items={runs} selectedId={selected} onSelect={id => { show(false); jump(id) }}
    anchor={<Button size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => { show(!open) }}>
      {t('canvasLocateRun')}
    </Button>} />
}

function clamp(zoom: number) {
  return Math.min(DOCUMENT_ZOOM.maximum, Math.max(DOCUMENT_ZOOM.minimum, zoom))
}

function offset(position: Placement, dx: number, dy: number): Placement {
  return { ...position, x: Math.max(0, Math.round(position.x + dx)), y: Math.max(0, Math.round(position.y + dy)) }
}

/**
 * @param props - the current view and explicit layout writer.
 * @returns the Session’s recorded steps grouped by version, or the user’s manual arrangement.
 */
export function SessionCanvas({ t, layout, focus, cards, tools, change, body, version, planAction, view }: Props) {
  const headingPrefix = useId()
  const viewport = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const active = useRef<HTMLElement>(null)
  const visibleBeforeResize = useRef<HTMLElement | null>(null)
  const [size, resize] = useState({ width: 0, height: 0 })
  const { scroll, mode, toggle, scale, zoomTo, selection, select, focusOnEntry } = view
  const [visible, setVisible] = useState<ReadonlySet<string>>(() => new Set())
  const [destination, locate] = useState<string>()
  const anchor = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined)
  const [moving, move] = useState<Movement>()
  const [saving, save] = useState(false)
  const drag = useRef<Drag | undefined>(undefined)
  useLayoutEffect(() => {
    const root = viewport.current
    if (!root) return
    let previous = { width: 0, height: 0 }
    const measure = () => {
      const next = { width: root.clientWidth, height: root.clientHeight }
      if (previous.width === next.width && previous.height === next.height) return
      const card = active.current?.getBoundingClientRect()
      const bounds = root.getBoundingClientRect()
      visibleBeforeResize.current = previous.width && previous.height && card
        && card.left < bounds.left + previous.width && card.right > bounds.left
        && card.top < bounds.top + previous.height && card.bottom > bounds.top ? active.current : null
      previous = next
      resize(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => { observer.disconnect() }
  }, [])
  const list = mode === 'list'
  const { gap, width, height } = tile
  const normal = Math.max(1, Math.min(cards.length, Math.floor((size.width - gap) / ((width + gap) * 0.83))))
  let cols = normal
  if (!list && scale === 'fit' && !layout?.items.length) cols = overviewColumns(cards.length, size)
  const positions = arrange(cards, layout, cols, focus)
  const requested = positions.find(item => cardKey(item.card.address) === focus)
  const selected = selection ?? requested?.id
  const grouped = list ? groupRecords(positions) : []
  const selectedGroup = grouped.find(group => group.items.some(item => item.id === selected))?.key
  const order = JSON.stringify([mode, [...view.collapsed], positions.map(item => item.id)])
  useEffect(() => {
    const root = viewport.current
    if (!root || !world.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => {
      setVisible(previous => {
        const next = new Set(previous)
        for (const entry of entries) {
          const id = entry.target.getAttribute('data-position')
          if (!id) continue
          if (entry.isIntersecting) next.add(id)
          else next.delete(id)
        }
        return next
      })
    }, { root, rootMargin: height + 'px ' + width + 'px' })
    for (const element of world.current.querySelectorAll(':scope > article')) observer.observe(element)
    return () => { observer.disconnect() }
  }, [order, height, width])
  const right = positions.reduce((max, item) => Math.max(max, item.placement.x + item.placement.width), width)
  const bottom = positions.reduce((max, item) => Math.max(max, item.placement.y + item.placement.height), height)
  const fit = Math.min(1, Math.max(1, size.width - gap * 2) / right, Math.max(1, size.height - gap * 2) / bottom)
  const zoom = scale === 'fit' ? fit : scale ?? clamp(Math.min(1, (size.width - gap * 2) / (cols * (width + gap) - gap)))
  const overview = !list && scale === 'fit' && zoom < 0.7
  const center = Math.max(gap, (size.width - (scale === 'fit' ? right : cols * (width + gap) - gap) * zoom) / 2)
  const ready = size.width > 0
  useLayoutEffect(() => {
    if (!ready || !viewport.current) return
    viewport.current.scrollLeft = scroll.current.left
    viewport.current.scrollTop = scroll.current.top
  }, [ready, scroll])
  useLayoutEffect(() => {
    if (!ready || !focusOnEntry.current) return
    if (selectedGroup && view.collapsed.has(selectedGroup)) {
      const next = new Set(view.collapsed)
      next.delete(selectedGroup)
      view.fold(next)
      return
    }
    if (!active.current) return
    focusOnEntry.current = false
    active.current.focus({ preventScroll: true })
    active.current.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [ready, focusOnEntry, focus, selectedGroup, view.collapsed, view.fold])
  useLayoutEffect(() => {
    const card = visibleBeforeResize.current
    visibleBeforeResize.current = null
    if (card && card === active.current) card.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [size])
  useLayoutEffect(() => {
    const root = viewport.current
    const point = anchor.current
    if (!point || !root) return
    anchor.current = undefined
    root.scrollLeft = point.x * zoom + center - point.left
    root.scrollTop = point.y * zoom + gap - point.top
  }, [zoom, center, gap])
  useLayoutEffect(() => {
    if (!destination || !active.current) return
    active.current.focus({ preventScroll: true })
    active.current.scrollIntoView({ block: 'center', inline: 'center' })
    locate(undefined)
  }, [destination])
  const jump = (id: string) => {
    const group = grouped.find(row => row.items.some(item => item.id === id))
    if (group && view.collapsed.has(group.key)) {
      const next = new Set(view.collapsed)
      next.delete(group.key)
      view.fold(next)
    }
    select(id)
    if (!list && (scale === 'fit' || zoom < 0.83 || zoom > 1)) zoomTo(undefined)
    locate(id)
  }
  useEffect(() => {
    const root = viewport.current
    if (list || !root) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const next = clamp(zoom * Math.exp(-event.deltaY / 300))
      if (next === zoom) return
      const bounds = root.getBoundingClientRect()
      const left = event.clientX - bounds.left
      const top = event.clientY - bounds.top
      anchor.current = {
        x: (root.scrollLeft + left - center) / zoom, y: (root.scrollTop + top - gap) / zoom, left, top,
      }
      zoomTo(next)
    }
    root.addEventListener('wheel', wheel, { passive: false })
    return () => { root.removeEventListener('wheel', wheel) }
  }, [zoom, list, center, gap, zoomTo])
  const persist = async (origin: Position, placement: Placement) => {
    if (saving || (placement.x === origin.placement.x && placement.y === origin.placement.y)) {
      move(undefined)
      return
    }
    save(true)
    move({ id: origin.id, placement })
    try { await change([{ address: origin.address, previous: origin.previous, next: placement }]) }
    finally { move(undefined); save(false) }
  }
  const start = (event: PointerEvent, origin?: Position) => {
    if (list || event.button !== 0 || drag.current || (origin && (!layout || saving))) return
    const root = viewport.current
    if (!root) return
    const base = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY }
    drag.current = origin ? { mode: 'move', ...base, origin }
      : { mode: 'pan', ...base, left: root.scrollLeft, top: root.scrollTop }
    event.currentTarget.setPointerCapture(event.pointerId)
    if (origin) select(origin.id)
  }
  const update = (event: PointerEvent, end = false) => {
    const gesture = drag.current
    const root = viewport.current
    if (!gesture || !root || gesture.pointer !== event.pointerId) return
    if (end) drag.current = undefined
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY
    if (gesture.mode === 'pan') {
      root.scrollLeft = gesture.left - dx
      root.scrollTop = gesture.top - dy
      return
    }
    const { origin } = gesture
    const placement = offset(origin.placement, dx / zoom, dy / zoom)
    if (end) void persist(origin, placement)
    else move({ id: origin.id, placement })
  }
  const cancel = () => {
    if (drag.current) { drag.current = undefined; move(undefined) }
  }
  const fitAll = () => {
    zoomTo('fit')
    const root = viewport.current
    if (!root) return
    root.scrollTop = root.scrollLeft = 0
  }
  const reset = layout?.items.filter(item => positions.some(pos => pos.previous === item.placement))
  const renderPosition = (item: Position, group?: (typeof grouped)[number]) => {
    const { id, card } = item
    const { x, y, width, height } = moving?.id === id ? moving.placement : item.placement
    const left = x * zoom + center
    const top = y * zoom + gap
    const { kind } = card.address
    const title = t(card.type === 'result' && card.independent ? 'independentAssessment' : titles[kind])
    let Icon = IconListPenOutlineRegular
    if (kind === 'run') Icon = IconGaugeOutlineRegular
    if (kind === 'evaluation' || kind === 'baseline') Icon = IconCompareSplitOutlineRegular
    if (kind === 'data' || kind === 'report' || kind === 'delivery') Icon = IconLayersOutlineRegular
    const nearby = id === selected || visible.has(id) || typeof IntersectionObserver === 'undefined'
    const labelId = kind === 'delivery' ? headingPrefix + id : undefined
    const header = (action?: Delivery['action']) => {
      const name = action ? t(deliveryActions[action]) : title
      const Glyph = action ? deliveryIcons[action] : Icon
      const movable = !overview && !list && !!layout
      return <header className={css.header}>
        <h3 id={labelId} className={css.handle} data-movable={movable}
          tabIndex={movable ? 0 : undefined} title={movable ? t('canvasMove', { name }) : name}
          onPointerDown={event => { if (movable) start(event, item) }}
          onKeyDown={event => {
            if (!movable || saving) return
            if (event.key === 'Escape') { cancel(); return }
            const step = event.shiftKey ? 32 : 8
            const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
            const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
            if (!dx && !dy) return
            event.preventDefault()
            void persist(item, offset(item.placement, dx, dy))
          }}>
          <Glyph size={overview ? 20 : 16} />{name}
        </h3>
        {overview && card.type === 'proposal' ? <span className={css.version}>{t('canvasVersion', { version: card.version.revision })}</span>
          : !group || group.version === undefined || (card.type === 'result' && card.historical) ? version(card)
            : group.multipleRuns && card.type === 'result' && card.address.runId
              ? <span className={css.version}>{t('showRunId', { id: card.address.runId })}</span> : null}
        {overview && <Button className={css.expand} aria-label={t('canvasOpen', { title: name })} onClick={() => { jump(id) }}>
          {t('canvasInto')}
        </Button>}
      </header>
    }
    const deliveryHeader = kind === 'delivery' && nearby ? header : undefined
    return <article key={id} data-position={id} data-overview={overview} data-timeline={group?.version !== undefined} data-last={group?.items.at(-1) === item} ref={id === selected ? active : undefined}
      aria-label={labelId ? undefined : title} aria-labelledby={labelId} data-kind={kind}
      className={css.card} data-selected={id === selected} data-list={list}
      tabIndex={list && !nearby ? 0 : -1} onFocus={() => { select(id) }} onPointerDown={() => { select(id) }}
      style={list ? undefined : { width, height, transform: 'translate(' + left + 'px,' + top + 'px) scale(' + zoom + ')' }}>
      {!deliveryHeader && header()}
      {overview && card.type === 'proposal' ? <ProposalSummary t={t} card={card} />
        : nearby && body(card, title, overview, deliveryHeader)}
    </article>
  }
  return <div className={css.stage}>
    <div ref={viewport} className={css.viewport} data-list={list} role="region" aria-label={t('canvasTitle')}
      onScroll={event => { scroll.current = { left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop } }}
      onPointerDown={event => { if (event.target === event.currentTarget) start(event) }}
      onPointerMove={event => { update(event) }} onPointerUp={event => { update(event, true) }}
      onPointerCancel={cancel} onLostPointerCapture={cancel}>
      <div ref={world} className={css.world} data-list={list} style={list ? undefined : { width: right * zoom + center * 2, height: bottom * zoom + gap * 2 }}
        onPointerDown={event => { if (event.target === event.currentTarget) start(event) }}>
        {list ? grouped.flatMap(group => {
          const { key, version, items } = group
          if (version === undefined && key !== 'earlierPlans' && items.length === 1) return [renderPosition(items[0]!, group)]
          const expanded = !view.collapsed.has(key)
          const label = version === undefined
            ? t(key === 'proposals' ? 'savedPlans' : key === 'plan' ? 'workPlans' : key === 'earlierPlans' ? 'earlierPlans' : 'workReports')
            : t('canvasVersion', { version })
          return [
            <div className={css.groupTitle} key={key}>
              <h2>
                <Button size="sm" aria-expanded={expanded} onClick={() => {
                  const next = new Set(view.collapsed)
                  if (expanded) next.add(key)
                  else next.delete(key)
                  view.fold(next)
                }}>
                  {expanded ? <IconChevronDownOutlineRegular size={15} /> : <IconChevronRightOutlineRegular size={15} />}
                  {label}<span className={css.version}>{t('canvasCount', { count: items.length })}</span>
                </Button>
              </h2>
              {group.source && planAction(group.source)}
            </div>,
            ...expanded ? items.map(item => renderPosition(item, group)) : [],
          ]
        }) : positions.map(item => renderPosition(item))}
      </div>
    </div>
    <div className={css.tools} data-list={list}>
      {tools}
      <div className={css.inline}>
        <Button size="sm" onClick={() => { view.fold(new Set(selected ? [] : ['earlierPlans'])); toggle(list ? 'map' : 'list'); locate(selected) }}>
          {t(list ? 'canvasMap' : 'canvasList')}
        </Button>
        {(!list || (grouped.length > 1 && positions.filter(row => row.card.address.kind === 'run').length === 1))
          && <TrainingLocator t={t} positions={positions} selected={selected} jump={jump} />}
      </div>
      {!list && <ZoomControls className={css.zoom} visible zoom={zoom} fit={{ label: t('canvasFit'), selected: scale === 'fit', onSelect: fitAll }}
        labels={{ controls: t('canvasZoom'), menu: t('canvasMenu'), out: t('canvasOut'), into: t('canvasInto'), value: percent => percent + '%' }}
        onZoom={value => { zoomTo(value); locate(selected) }} onActiveChange={() => {}} />}
      {!list && <div className={css.inline}>
        <Button size="sm" onClick={fitAll}>{t('canvasFit')}</Button>
        {!!reset?.length && <Button size="sm" disabled={saving}
          onClick={() => { void change(reset.map(({ address, placement }) => ({ address, previous: placement, next: null }))) }}>
          {t('canvasReset')}
        </Button>}
      </div>}
    </div>
  </div>
}
