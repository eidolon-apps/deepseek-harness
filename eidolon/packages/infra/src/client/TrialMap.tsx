/** How trials build on each other. React Flow owns the viewport, the keyboard and the lines. */
import { useMemo } from 'react'
import { Background, BaseEdge, Controls, type Edge, type EdgeProps, MarkerType, type Node, ReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Trial, TrialObjective } from '../shared/trials.ts'
import type { NS } from './locales.ts'
import { type MapLine, placeTrials, ROW_GAP } from './trial-map.ts'
import { stateText } from './trial-text.ts'
import { TrialMark } from './TrialMark.tsx'
import { figureOf, type Figures, type TrialRow } from './trial-view.ts'
import css from './TrialMap.module.css'

type Copy = PropsLocale<typeof NS>

/** Straight end of a line, so its arrow points at the card even when the other end is far to the side. */
const ARROW = 9

function Line({ data, sourceX, sourceY, targetX, targetY, markerEnd }: EdgeProps<Edge<{ bends: MapLine['bends'] }>>) {
  const { bends } = data!
  let x = sourceX
  let path = `M ${x} ${sourceY}`
  for (let i = 0; i < bends.length; i += 2) {
    const gap = bends[i]!.y
    const row = bends[i + 1]
    const next = { x: row?.x ?? targetX, y: row ? gap + ROW_GAP / 3 : targetY - ARROW }
    if (i) path += ` L ${x} ${gap - ROW_GAP / 3}`
    path += ` C ${x} ${gap} ${next.x} ${gap} ${next.x} ${next.y}`
    x = next.x
  }
  return <BaseEdge path={`${path} L ${x} ${targetY}`} {...markerEnd && { markerEnd }} />
}

const edgeTypes = { line: Line }
const kinds = { from: 'mapFrom', uses: 'mapUses' } as const satisfies Record<MapLine['kind'], string>

/** @returns the state of a card. What decides about adoption comes before the verdict. */
function stateOf(t: Copy['t'], row: TrialRow): string {
  if (row.crossed.length) return t('trialCrossed')
  return row.trial.best ? t('trialsBest') : stateText(t, row)
}

/** @param props - every trial of the list and what happens when one is selected.
 * @returns a diagram to read and move around in. Nothing in it can be changed.
 */
export function TrialMap({ t, rows, objective, figures, choose }: Copy & {
  rows: readonly TrialRow[]; objective: TrialObjective | undefined; figures: Figures; choose(trial: Trial): void
}) {
  const { cards, lines } = useMemo(() => placeTrials(rows), [rows])
  const name = (key: string) => rows.find(row => row.key === key)?.trial.title ?? key
  const nodes: Node[] = cards.map(({ row, ...bounds }) => {
    const { trial, key, outcome, crossed } = row
    const figure = figureOf(trial, objective)
    const detail = [t('trialsNumber', { number: trial.number }), stateOf(t, row), figure !== undefined && figures.value(figure, objective?.unit)].filter(Boolean).join(' · ')
    return {
      ...bounds, id: key, ariaLabel: trial.title + ' · ' + detail, ariaRole: 'button',
      data: { label: <div className={css.card} title={trial.title}>
        <strong>{trial.title}</strong>
        <span><TrialMark outcome={outcome} crossed={crossed.length > 0} />{detail}</span>
      </div> },
    }
  })
  const edges: Edge[] = lines.map(({ source, target, kind, bends }) => ({
    id: JSON.stringify([source, target]), source, target, type: 'line', data: { bends }, className: css[kind]!,
    ariaLabel: t(kinds[kind], { source: name(source), target: name(target) }),
    markerEnd: { type: MarkerType.ArrowClosed, width: 20, height: 20, markerUnits: 'userSpaceOnUse', color: 'var(--xy-edge-stroke)' },
  }))
  const open = (key: string) => {
    const row = rows.find(other => other.key === key)
    if (row) choose(row.trial)
  }
  return <div className={css.diagram} onKeyDownCapture={event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const key = event.target instanceof Element && event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id
    if (!key) return
    event.preventDefault()
    open(key)
  }}>
    <ReactFlow nodes={nodes} edges={edges} edgeTypes={edgeTypes} fitView fitViewOptions={{ padding: 0.1, minZoom: 0.7, maxZoom: 1 }}
      minZoom={0.2} maxZoom={1.6} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable
      edgesFocusable={false} edgesReconnectable={false} deleteKeyCode={null}
      onNodeClick={(_, node) => { open(node.id) }}
      ariaLabelConfig={{ 'node.a11yDescription.keyboardDisabled': t('mapKeyboard'),
        'controls.zoomIn.ariaLabel': t('mapZoomIn'), 'controls.zoomOut.ariaLabel': t('mapZoomOut'), 'controls.fitView.ariaLabel': t('mapFit') }}>
      <Background gap={18} size={1} />
      <Controls showInteractive={false} orientation="horizontal" fitViewOptions={{ padding: 0.1 }} />
    </ReactFlow>
    {lines.some(({ kind }) => kind === 'uses') && <ul className={css.key}>
      {(['from', 'uses'] as const).filter(kind => lines.some(line => line.kind === kind)).map(kind => <li key={kind}>
        <svg width={24} height={8} viewBox="0 0 24 8" aria-hidden="true" className={css[kind]}>
          <path className="react-flow__edge-path" d="M1 4H23" />
        </svg>{t(kind === 'from' ? 'mapKeyFrom' : 'mapKeyUses')}
      </li>)}
    </ul>}
  </div>
}
