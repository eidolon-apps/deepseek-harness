/** Sidebar navigation over immutable records. React Flow owns viewport, keyboard handling and connectors. */
import { useEffect, useMemo, useRef } from 'react'
import dagre, { type GraphEdge } from '@dagrejs/dagre'
import {
  Background, BaseEdge, Controls, getNodesBounds, getViewportForBounds, MarkerType, ReactFlow, useReactFlow, useStore,
  type Edge, type EdgeProps, type Node, type Viewport, type XYPosition,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonWorkItem } from '../shared/training.ts'
import type { NS } from './locales.ts'
import type { researchGraph, ResearchPoint } from './research-graph.ts'
import { measurementScope, workState } from './Plan.tsx'
import { attemptName } from './ResearchReference.ts'
import css from './Canvas.module.css'

type Copy = PropsLocale<typeof NS>
type Graph = ReturnType<typeof researchGraph>
const cardTitles = {
  proposal: 'canvasProposal', plan: 'canvasPlan', brief: 'trainingGoal', report: 'canvasReport', review: 'canvasReview',
  run: 'canvasRun', evaluation: 'canvasScore', baseline: 'baselineReport', data: 'canvasData', delivery: 'artifactDelivery',
} as const

function changeOf(item: EidolonWorkItem) {
  return item.sources?.find(ref => ref.relation === 'revise' || ref.relation === 'replace')
}

function workDetail(item: EidolonWorkItem, t: Copy['t']) {
  const parts: string[] = []
  if (item.deliverable !== 'proposal') parts.push(workState(t, item))
  if (item.decision) parts.push(t('researchDecision'))
  if (item.sources?.some(ref => ref.relation === 'compare')) parts.push(t('nodeCompare'))
  const change = changeOf(item)
  if (change) parts.push(t(change.relation === 'revise' ? 'nodeRevise' : 'nodeReplace'))
  // Revisions retain the branch declaration of the original work.
  if (item.branch && change?.relation !== 'revise') {
    parts.push(t(item.branch.intent === 'alternative' ? 'nodeAlternative' : 'nodeContinuation'))
  }
  return parts.join(' · ') || t(item.sources?.length ? 'nodeUse' : 'nodeProposal')
}

/** @param point - a displayed record. @param t - current locale. @returns a readable name and state for the map and menu. */
export function pointLabel(point: ResearchPoint, t: Copy['t']) {
  if ('item' in point) {
    const { item } = point
    if ('measurements' in item) return { title: item.title, detail: measurementScope(t, item) }
    return { title: item.title, detail: workDetail(item, t) }
  }
  const { card } = point
  if (card.type === 'proposal') {
    const { choices, parent, derivedFrom } = card.version
    const detail = derivedFrom ? 'savedBranch' : 'canvasProposal'
    return { title: choices.goal || t('canvasProposal'), detail: t(parent ? 'nodeRevise' : detail) }
  }
  return {
    title: t(card.independent ? 'independentAssessment' : cardTitles[card.address.kind]),
    detail: point.sourceRun ? t('nodeReusedInputs') : card.record.title,
  }
}

const rankGap = 27
const openingZoom = 1.05
const inset = 12
const controlsSpace = 32
const fitPadding = { x: `${inset}px`, top: `${inset}px`, bottom: `${inset + controlsSpace}px` } as const

function RoutedEdge({ data, sourceX, sourceY, targetX, targetY, markerEnd }:
  EdgeProps<Edge<{ points: XYPosition[] }>>) {
  // Dagre alternates gaps and free positions in the intervening rows. Bend only inside the gaps.
  const { points } = data!
  let x = sourceX
  let path = `M ${x} ${sourceY}`
  for (let i = 0; i < points.length; i += 2) {
    const gap = points[i]!.y
    const row = points[i + 1]
    const nextX = row?.x ?? targetX
    const nextY = row ? gap + rankGap / 3 : targetY
    if (i) path += ` L ${x} ${gap - rankGap / 3}`
    path += ` C ${x} ${gap} ${nextX} ${gap} ${nextX} ${nextY}`
    x = nextX
  }
  return <BaseEdge path={path} {...markerEnd && { markerEnd }} />
}

const edgeTypes = { routed: RoutedEdge }

function position(graph: Graph) {
  const starts = new Map<string, string>()
  const previous = new Map<string, string>()
  for (const link of graph.relations) {
    if (link.branch) starts.set(link.target, link.source)
    if (link.citations?.some(ref => ref.relation === 'replace' || ref.relation === 'revise')) {
      previous.set(link.target, link.source)
    }
  }
  // Dagre ranks from sinks. Rank from the inputs so a later comparison cannot push one peer below the other.
  const g = new dagre.graphlib.Graph()
    .setGraph({ rankdir: 'BT', ranker: 'longest-path', ranksep: rankGap, nodesep: 20 })
    .setDefaultEdgeLabel(() => ({}))
  const rows = [...graph.points.values()].map(point => {
    const origins: { label: 'nodeOrigin' | 'nodePrevious'; source: string | undefined; run: string | undefined }[] = []
    if ('item' in point && 'deliverable' in point.item) {
      const change = changeOf(point.item)
      if (point.item.branch && change?.relation !== 'revise') {
        origins.push({ label: 'nodeOrigin', source: starts.get(point.key), run: point.item.branch.from.run })
      }
      if (change) origins.push({ label: 'nodePrevious', source: previous.get(point.key), run: change.run })
    }
    const width = 196
    const height = 82 + 18 * origins.length
    g.setNode(point.key, { width, height })
    return { point, width, height, origins }
  })
  for (const { source, target } of graph.edges) g.setEdge(target, source)
  dagre.layout(g)
  const positions = rows.map(({ point, width, height, origins }) => {
    const { x, y } = g.node(point.key)
    return { point, width, height, origins, position: { x: x - width / 2, y: y - height / 2 } }
  })
  const routes = graph.edges.map(({ source, target }) => {
    // Restore publication direction and leave the endpoints to React Flow's handles.
    const edge: GraphEdge = g.edge(target, source)
    const points = edge.points.slice(1, -1).reverse()
    if (points.length <= 1) return { source, target }
    return { source, target, type: 'routed', data: { points } }
  })
  const height = Math.ceil(g.graph().height * openingZoom) + 2 * inset + controlsSpace
  return { positions, routes, height }
}

function openingView(nodes: Node[], active: Node, graph: Graph, width: number, height: number) {
  const fit = (group: Node[]) => getViewportForBounds(getNodesBounds(group), width, height, 0.15, openingZoom, fitPadding)
  const all = fit(nodes)
  if (all.zoom >= 0.75) return all
  const nearby = new Set([active.id])
  for (const { source, target, branch, citations } of graph.relations) {
    if (!branch && !citations?.some(ref => ref.relation !== 'use')) continue
    if (target === active.id) nearby.add(source)
    if (source === active.id) nearby.add(target)
  }
  const choice = fit(nodes.filter(node => nearby.has(node.id)))
  if (choice.zoom >= 0.75) return choice
  return fit([active])
}

function FitResearch({ selected, nodes, graph }: { selected: string; nodes: Node[]; graph: Graph }) {
  const flow = useReactFlow()
  const previous = useRef<{ id: string; x: number; y: number; width: number; height: number }>(undefined)
  const automatic = useRef<Viewport>(undefined)
  const width = useStore(state => state.width)
  const height = useStore(state => state.height)
  useEffect(() => {
    if (!width || !height || !flow.viewportInitialized) return
    const node = nodes.find(row => row.id === selected)
    if (!node) return
    const bounds = getNodesBounds([node])
    const last = previous.current
    previous.current = { id: selected, x: bounds.x, y: bounds.y, width, height }
    const { x, y, zoom } = flow.getViewport()
    const fitted = automatic.current
    const untouched = fitted && fitted.x === x && fitted.y === y && fitted.zoom === zoom
    const visible = x + bounds.x * zoom >= inset && y + bounds.y * zoom >= inset
      && x + (bounds.x + bounds.width) * zoom <= width - inset
      && y + (bounds.y + bounds.height) * zoom <= height - inset - controlsSpace
    const resized = last && (last.width !== width || last.height !== height)
    if (!last || (untouched && (resized || (last.id !== selected && !visible)))) {
      automatic.current = openingView(nodes, node, graph, width, height)
      void flow.setViewport(automatic.current)
      return
    }
    if (!untouched) automatic.current = undefined
    if (last.id === selected && !resized) {
      // Keep the selected record at the same screen coordinates when Dagre moves it.
      const dx = last.x - bounds.x
      const dy = last.y - bounds.y
      if (dx || dy) void flow.setViewport({ x: x + dx * zoom, y: y + dy * zoom, zoom })
      return
    }
    if (visible) return
    // Reveal the new selection at the reader's zoom, without moving a visible selection on resize.
    const all = getViewportForBounds(getNodesBounds(nodes), width, height, 0.15, zoom, fitPadding)
    if (all.zoom === zoom) void flow.setViewport(all)
    else void flow.setViewport(getViewportForBounds(bounds, width, height, zoom, zoom, fitPadding))
  }, [width, height, flow, graph, nodes, selected])
  return null
}

/** @param props - published topology and local selection. Supplied short names override matching record titles.
 * @returns a read-only diagram. No gesture can publish or run work.
 */
export function ResearchMap({ graph, selected, choose, t, titles }: Copy & {
  graph: Graph; selected: string; choose(id: string): void; titles?: ReadonlyMap<string, string>
}) {
  const { positions, routes, height } = useMemo(() => position(graph), [graph])
  const labels = new Map(positions.map(({ point }) => [point.key, pointLabel(point, t)]))
  const name = (key: string) => titles?.get(key) ?? labels.get(key)!.title
  const nodes: Node[] = positions.map(({ point, origins, ...bounds }) => {
    const title = name(point.key)
    const checked = 'item' in point && 'measurements' in point.item && point.item.inspection
    const detail = checked && titles?.has(point.key) ? undefined : labels.get(point.key)!.detail
    const lines = origins.map(({ label, source, run }) => {
      if (!source) return { label, text: t('nodeUnknownOrigin') }
      const prior = graph.points.get(source)!
      const attempt = run && 'item' in prior && 'deliverable' in prior.item && attemptName(prior.item, run, t)
      const origin = [name(source), attempt].filter(Boolean).join(' · ')
      return { label, text: t(label, { name: origin }) }
    })
    const description = [title, detail, ...lines.map(line => line.text)].filter(Boolean).join(' · ')
    const active = selected === point.key
    const status = 'item' in point && 'status' in point.item && point.item.status
    return {
      ...bounds, id: point.key, selected: active, ariaLabel: description, ariaRole: 'button',
      domAttributes: { 'aria-current': active },
      data: { label: <div className={css.point} title={description}>
        <strong>{title}</strong>{detail && <span data-status={status || undefined}>{detail}</span>}
        {lines.map(line => <span key={line.label}>{line.text}</span>)}
      </div> },
    }
  })
  const edges = routes.map(({ source, target, ...route }) => ({
    id: JSON.stringify([source, target]), source, target, ...route,
    ariaLabel: t('nodeLink', { source: name(source), target: name(target) }),
    markerEnd: { type: MarkerType.ArrowClosed }, selected: source === selected || target === selected,
  }))
  return <div className={css.diagram} style={{ height }} onKeyDownCapture={event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const id = event.target instanceof Element && event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id
    if (id && graph.points.has(id)) {
      event.preventDefault()
      choose(id)
    }
  }}>
    <ReactFlow nodes={nodes} edges={edges} edgeTypes={edgeTypes}
      minZoom={0.15} maxZoom={1.8} nodesDraggable={false} nodesConnectable={false}
      edgesFocusable={false} edgesReconnectable={false} deleteKeyCode={null} selectNodesOnDrag={false}
      onNodeClick={(_, node) => choose(node.id)}
      ariaLabelConfig={{ 'node.a11yDescription.keyboardDisabled': t('nodeKeyboard'),
        'controls.zoomIn.ariaLabel': t('canvasInto'), 'controls.zoomOut.ariaLabel': t('canvasOut'),
        'controls.fitView.ariaLabel': t('canvasFit') }}>
      <FitResearch selected={selected} graph={graph} nodes={nodes} />
      <Background gap={18} size={1} />
      <Controls showInteractive={false} orientation="horizontal" fitViewOptions={{ padding: fitPadding }} />
    </ReactFlow>
  </div>
}
