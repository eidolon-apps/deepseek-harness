/** Places trials below the ones they build on. */
import dagre, { type GraphEdge } from '@dagrejs/dagre'
import type { XYPosition } from '@xyflow/react'
import type { TrialRow } from './trial-view.ts'

/** Space between two rows of cards, where the lines bend. */
export const ROW_GAP = 36
const WIDTH = 224
const HEIGHT = 80

/** A card at its place. */
interface MapCard { readonly row: TrialRow; readonly position: XYPosition; readonly width: number; readonly height: number }

/** A line from an earlier trial to one that changed it (`from`) or only reads its results (`uses`). */
export interface MapLine {
  readonly source: string
  readonly target: string
  readonly kind: 'from' | 'uses'
  /** Bends between the two ends, alternating a gap and a free place in the row below it. */
  readonly bends: readonly XYPosition[]
}

/**
 * @param rows - every trial of the list.
 * @returns cards and lines, earlier trials on top.
 */
export function placeTrials(rows: readonly TrialRow[]): { cards: MapCard[]; lines: MapLine[] } {
  // Dagre ranks from the ends. Turning every line around ranks from the beginnings, so variants of one trial share a row.
  const graph = new dagre.graphlib.Graph()
    .setGraph({ rankdir: 'BT', ranker: 'longest-path', ranksep: ROW_GAP, nodesep: 20 })
    .setDefaultEdgeLabel(() => ({}))
  for (const { key } of rows) graph.setNode(key, { width: WIDTH, height: HEIGHT })
  const links = rows.flatMap(({ key: target, parent, uses }) => [
    ...parent ? [{ source: parent.key, target, kind: 'from' as const }] : [],
    ...uses.map(({ key: source }) => ({ source, target, kind: 'uses' as const })),
  ])
  for (const { source, target } of links) graph.setEdge(target, source)
  dagre.layout(graph)
  return {
    cards: rows.map(row => {
      const { x, y } = graph.node(row.key)
      return { row, width: WIDTH, height: HEIGHT, position: { x: x - WIDTH / 2, y: y - HEIGHT / 2 } }
    }),
    lines: links.map(link => {
      const { points }: GraphEdge = graph.edge(link.target, link.source)
      return { ...link, bends: points.slice(1, -1).reverse() }
    }),
  }
}
