/** One movable, zoomable arrangement of a main Session's confirmed results. */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import {
  Button, DOCUMENT_ZOOM, IconCompareSplitOutlineRegular, IconGaugeOutlineRegular, IconLayersOutlineRegular,
  IconListPenOutlineRegular, ZoomControls,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BoardLayout, LayoutInput, Placement } from '../shared/board.ts'
import { arrange, tile, type Card } from './canvas-layout.ts'
import type { NS } from './locales.ts'
import css from './Canvas.module.css'

const titles = {
  proposal: 'canvasProposal', plan: 'canvasPlan', brief: 'trainingGoal', report: 'canvasReport', review: 'canvasReview',
  run: 'canvasRun', evaluation: 'canvasScore', baseline: 'baselineReport', data: 'canvasData',
} as const
type Position = ReturnType<typeof arrange>[number]
type Movement = { id: string; placement: Placement }
type Drag = {
  pointer: number; startX: number; startY: number
} & ({ mode: 'move'; origin: Position } | { mode: 'pan'; left: number; top: number })
type Props = PropsLocale<typeof NS> & {
  cards: Card[]
  focus: string | undefined
  layout: BoardLayout | null
  change(changes: LayoutInput['changes']): Promise<boolean>
  body(card: Card, title: string): ReactNode
  version(card: Card): ReactNode
}

function clamp(zoom: number) {
  return Math.min(DOCUMENT_ZOOM.maximum, Math.max(DOCUMENT_ZOOM.minimum, zoom))
}

function offset(position: Placement, dx: number, dy: number): Placement {
  return { ...position, x: Math.max(0, Math.round(position.x + dx)), y: Math.max(0, Math.round(position.y + dy)) }
}

/**
 * @param props - the current view and explicit layout writer.
 * @returns the Session canvas or its linear projection at compact widths.
 */
export function SessionCanvas({ t, layout, focus, cards, change, body, version }: Props) {
  const viewport = useRef<HTMLDivElement>(null)
  const active = useRef<HTMLElement>(null)
  const [size, resize] = useState({ width: 0, height: 0 })
  const [scroll, pan] = useState({ left: 0, top: 0 })
  const [mode, toggle] = useState<'map' | 'list'>()
  const [scale, zoomTo] = useState<number | 'fit'>()
  const [selected, select] = useState(focus)
  const [moving, move] = useState<Movement>()
  const [saving, save] = useState(false)
  const drag = useRef<Drag | undefined>(undefined)
  useLayoutEffect(() => {
    const root = viewport.current
    if (!root) return
    const measure = () => { resize({ width: root.clientWidth, height: root.clientHeight }) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => { observer.disconnect() }
  }, [])
  const list = mode ? mode === 'list' : size.width < 390
  const { gap, width, height } = tile
  const cols = Math.max(1, Math.min(cards.length, Math.floor((size.width - gap) / ((width + gap) * 0.83))))
  const positions = arrange(cards, layout, cols, focus)
  const right = positions.reduce((max, item) => Math.max(max, item.placement.x + item.placement.width), width)
  const bottom = positions.reduce((max, item) => Math.max(max, item.placement.y + item.placement.height), height)
  const fit = clamp(Math.min(1, (size.width - gap * 2) / right, (size.height - gap * 2) / bottom))
  const zoom = scale === 'fit' ? fit : scale ?? clamp(Math.min(1, (size.width - gap * 2) / (cols * (width + gap) - gap)))
  const center = Math.max(gap, (size.width - (scale === 'fit' ? right : cols * (width + gap) - gap) * zoom) / 2)
  useLayoutEffect(() => {
    if (!focus || !size.width || !active.current) return
    const element = active.current
    element.focus({ preventScroll: true })
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [focus, !!size.width, list])
  useEffect(() => {
    const root = viewport.current
    if (list || !root) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      zoomTo(clamp(zoom * Math.exp(-event.deltaY / 300)))
    }
    root.addEventListener('wheel', wheel, { passive: false })
    return () => { root.removeEventListener('wheel', wheel) }
  }, [zoom, list])
  const persist = async (origin: Position, placement: Placement) => {
    if (saving || (placement.x === origin.placement.x && placement.y === origin.placement.y)) {
      move(undefined)
      return
    }
    save(true)
    move({ id: origin.id, placement })
    try { await change([{ address: origin.card.address, previous: origin.previous, next: placement }]) }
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
  const fitAll = () => { zoomTo('fit'); viewport.current?.scrollTo(0, 0) }
  const reset = layout?.items.filter(item => positions.some(pos => pos.previous === item.placement))
  return <div className={css.stage}>
    <div ref={viewport} className={css.viewport} data-list={list} role="region" aria-label={t('canvasTitle')}
      onScroll={event => { pan({ left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop }) }}
      onPointerDown={event => { if (event.target === event.currentTarget) start(event) }}
      onPointerMove={event => { update(event) }} onPointerUp={event => { update(event, true) }}
      onPointerCancel={cancel} onLostPointerCapture={cancel}>
      <div className={css.world} data-list={list} style={list ? undefined : { width: right * zoom + center * 2, height: bottom * zoom + gap * 2 }}
        onPointerDown={event => { if (event.target === event.currentTarget) start(event) }}>
        {positions.map(item => {
          const { id, card } = item
          const { x, y, width, height } = moving?.id === id ? moving.placement : item.placement
          const left = x * zoom + center
          const top = y * zoom + gap
          const { kind } = card.address
          const title = t(card.type === 'result' && card.independent ? 'independentAssessment' : titles[kind])
          const Icon = kind === 'run' ? IconGaugeOutlineRegular : kind === 'evaluation' || kind === 'baseline'
            ? IconCompareSplitOutlineRegular : kind === 'data' || kind === 'report' ? IconLayersOutlineRegular : IconListPenOutlineRegular
          const nearby = id === selected || (size.width > 0 && (list || (top < scroll.top + size.height + height
            && top + height * zoom > scroll.top - height && left < scroll.left + size.width + width && left + width * zoom > scroll.left - width)))
          return <article key={id} ref={id === focus ? active : undefined}
            aria-label={title} className={css.card} data-selected={id === selected} data-list={list}
            tabIndex={-1} onFocus={() => { select(id) }} onPointerDown={() => { select(id) }}
            style={list ? undefined : { width, height, transform: 'translate(' + left + 'px,' + top + 'px) scale(' + zoom + ')' }}>
            <header className={css.header}>
              <h3 className={css.handle} data-movable={!list && !!layout}
                tabIndex={list || !layout ? undefined : 0} title={list ? title : t('canvasMove', { name: title })}
                onPointerDown={event => { start(event, item) }}
                onKeyDown={event => {
                  if (list || !layout || saving) return
                  if (event.key === 'Escape') { cancel(); return }
                  const step = event.shiftKey ? 32 : 8
                  const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
                  const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
                  if (!dx && !dy) return
                  event.preventDefault()
                  void persist(item, offset(item.placement, dx, dy))
                }}>
                <Icon size={16} />{title}
              </h3>
              {version(card)}
            </header>
            {nearby && body(card, title)}
          </article>
        })}
      </div>
    </div>
    <div className={css.tools} data-list={list}>
      <Button size="sm" variant="outline" onClick={() => { toggle(list ? 'map' : 'list') }}>{t(list ? 'canvasMap' : 'canvasList')}</Button>
      {!list && <ZoomControls visible zoom={zoom} fit={{ label: t('canvasFit'), selected: scale === 'fit', onSelect: fitAll }}
        labels={{ controls: t('canvasZoom'), menu: t('canvasMenu'), out: t('canvasOut'), into: t('canvasInto'), value: percent => percent + '%' }}
        onZoom={zoomTo} onActiveChange={() => {}} />}
      {!list && (reset?.length ? <Button size="sm" disabled={saving}
        onClick={() => { void change(reset.map(({ address, placement }) => ({ address, previous: placement, next: null }))) }}>
        {t('canvasReset')}
      </Button> : <Button size="sm" onClick={fitAll}>{t('canvasFit')}</Button>)}
    </div>
  </div>
}
