/** Sidebar navigation over immutable records. React Flow owns viewport, keyboard handling and connectors. */
import { useEffect, useMemo, useRef } from 'react'
import dagre from '@dagrejs/dagre'
import { Background, Controls, MarkerType, ReactFlow, useReactFlow, useStore, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import type { researchGraph, ResearchPoint } from './research-graph.ts'
import { workState } from './Plan.tsx'
import css from './Canvas.module.css'

type Copy = PropsLocale<typeof NS>
type Graph = ReturnType<typeof researchGraph>
const titles = {
  proposal: 'canvasProposal', plan: 'canvasPlan', brief: 'trainingGoal', report: 'canvasReport', review: 'canvasReview',
  run: 'canvasRun', evaluation: 'canvasScore', baseline: 'baselineReport', data: 'canvasData', delivery: 'artifactDelivery',
} as const

/** @param point - a displayed record. @param t - current locale. @returns a readable name and state for the map and menu. */
export function pointLabel(point: ResearchPoint, t: Copy['t']) {
  if ('item' in point) {
    const { item } = point
    if ('measurements' in item) return { title: item.title, detail: t('sourceCheck') }
    const change = item.sources?.find(ref => ref.relation === 'revise' || ref.relation === 'replace')
    const detail = item.decision ? t('researchDecision') : item.deliverable !== 'proposal' ? workState(t, item)
      : change ? t(change.relation === 'revise' ? 'nodeRevise' : 'nodeReplace')
      : item.sources?.some(ref => ref.relation === 'compare') ? t('nodeCompare')
      : item.sources?.length ? t('nodeUse') : t('nodeProposal')
    return { title: item.title, detail }
  }
  const { card } = point
  if (card.type === 'proposal') {
    const { choices, parent, derivedFrom } = card.version
    return { title: choices.goal || t('canvasProposal'), detail: t(parent ? 'nodeRevise' : derivedFrom ? 'savedBranch' : 'canvasProposal') }
  }
  return {
    title: t(card.independent ? 'independentAssessment' : titles[card.address.kind]),
    detail: point.sourceRun ? t('reuseRunInputs', { run: point.sourceRun }) : card.address.runId ?? card.record.title,
  }
}

function position(graph: Graph) {
  const g = new dagre.graphlib.Graph().setGraph({ rankdir: 'TB', ranksep: 27, nodesep: 20 }).setDefaultEdgeLabel(() => ({}))
  const width = 196
  const height = 64
  for (const key of graph.points.keys()) g.setNode(key, { width, height })
  for (const { source, target } of graph.edges) g.setEdge(source, target)
  dagre.layout(g)
  return [...graph.points.values()].map(point => {
    const { x, y } = g.node(point.key)
    return { point, width, height, position: { x: x - width / 2, y: y - height / 2 } }
  })
}

function FitResearch({ selected, topology }: { selected: string; topology: string }) {
  const flow = useReactFlow()
  const previous = useRef<string>('')
  const width = useStore(state => state.width)
  const height = useStore(state => state.height)
  useEffect(() => {
    if (!width || !height || !flow.viewportInitialized) return
    const node = flow.getNode(selected)
    if (!node) return
    const size = JSON.stringify([width, height, topology])
    const { x, y, zoom } = flow.getViewport()
    const bounds = flow.getNodesBounds([node])
    const same = size === previous.current
    if (same && x + bounds.x * zoom >= 0 && y + bounds.y * zoom >= 0
      && x + (bounds.x + bounds.width) * zoom <= width && y + (bounds.y + bounds.height) * zoom <= height) return
    previous.current = size
    const all = flow.getNodesBounds(flow.getNodes())
    if (same || all.width > width * 1.6 || all.height > height * 1.6) {
      void flow.setCenter(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { zoom: same ? zoom : 1 })
    } else {
      void flow.fitView({ padding: 0.12, maxZoom: 1.05 })
    }
  }, [width, height, flow, topology, selected])
  return null
}

/** @param props - published topology and the selection in this window.
 * @returns a read-only diagram. No gesture can publish or run work.
 */
export function ResearchMap({ graph, selected, choose, t }: Copy & {
  graph: Graph; selected: string; choose(id: string): void
}) {
  const positions = useMemo(() => position(graph), [graph])
  const nodes: Node[] = positions.map(({ point, ...bounds }) => {
    const { title, detail } = pointLabel(point, t)
    return {
      ...bounds, id: point.key, selected: selected === point.key, ariaLabel: title + ' · ' + detail,
      data: { label: <div className={css.point} title={title}>
        <strong>{title}</strong><span>{detail}</span>
      </div> },
    }
  })
  const edges = graph.edges.map(({ source, target }) => ({
    id: JSON.stringify([source, target]), source, target,
    markerEnd: { type: MarkerType.ArrowClosed }, selected: source === selected || target === selected,
  }))
  return <div className={css.diagram} onKeyDownCapture={event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const id = event.target instanceof Element && event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id
    if (id && graph.points.has(id)) choose(id)
  }}>
    <ReactFlow nodes={nodes} edges={edges}
      minZoom={0.15} maxZoom={1.8} nodesDraggable={false} nodesConnectable={false}
      edgesFocusable={false} edgesReconnectable={false} deleteKeyCode={null} selectNodesOnDrag={false}
      onNodeClick={(_, node) => choose(node.id)}
      ariaLabelConfig={{ 'controls.zoomIn.ariaLabel': t('canvasInto'), 'controls.zoomOut.ariaLabel': t('canvasOut'),
        'controls.fitView.ariaLabel': t('canvasFit') }}>
      <FitResearch selected={selected} topology={JSON.stringify([nodes.map(node => node.id), edges.map(edge => edge.id)])} />
      <Background gap={18} size={1} />
      <Controls showInteractive={false} />
    </ReactFlow>
  </div>
}
