/** Stable card identities and automatic flow. Viewport settings never enter saved layouts. */
import type { ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import { cardKey, type BoardLayout, type CardAddress, type Placement, type ProjectCard, type SavedProposal } from '../shared/board.ts'
import type { PlaygroundHistory, PlaygroundProject } from '../shared/training.ts'
import type { CanvasTarget } from './target.ts'

/** One card can originate in a tool call and also appear in later messages. */
export type ResultCard = {
  type: 'result'
  address: ProjectCard
  project: PlaygroundProject
  occurrence: ArtifactOccurrence
  sources: ArtifactOccurrence[]
  historical: boolean
  independent: boolean
}
/** The active version is fixed by a message link, or the latest reachable head. */
export type Card = ResultCard | { type: 'proposal'; address: Extract<CardAddress, { kind: 'proposal' }>; version: SavedProposal }

export { cardKey }

/** @param card - an authorized card. @returns its window selection key across receipts of the same run. */
export function selectionKey(card: Card): string {
  const { address } = card
  if (address.kind === 'run' && address.runId) return [address.projectId, address.kind, address.version, address.runId].join(':')
  return cardKey(address)
}

/**
 * @param card - a report in this Session's authorized index.
 * @param history - newest-first decisions from the same project.
 * @returns the sole terminal commit for a report already running in the source message.
 */
export function reportCompletion(card: ResultCard, history: PlaygroundHistory | undefined): string | undefined {
  const { itemId, version, commitId, projectId, kind } = card.address
  if (kind !== 'report' || !itemId || card.historical || history?.state !== 'ready'
    || card.project.archived || card.project.projectId !== projectId) return
  const source = history.versions.findIndex(row => row.commitId === commitId && !row.archived)
  if (source < 0) return
  const matching = history.versions.filter(row => row.taskId === itemId && row.version === version)
  const starts = matching.filter(row => row.kind === 'report')
  const ends = matching.filter(row => row.kind === 'report-end')
  const [start] = starts
  const [end] = ends
  if (starts.length !== 1 || ends.length !== 1 || !start?.runId || start.archived || !end?.status || end.archived
    || start.runId !== end.runId || history.versions.indexOf(start) < source || history.versions.indexOf(end) >= source) return
  return end.commitId
}

function published(project: PlaygroundProject, entry: ArtifactOccurrence, kind: ArtifactKind): ProjectCard {
  const { version, runId, itemId } = entry.target
  return {
    projectId: project.projectId, commitId: entry.commitId, kind, version,
    ...kind === 'evaluation' && { assessment: entry.assessment ?? 'internal' },
    ...runId ? { runId } : {}, ...itemId ? { itemId } : {},
  }
}

function sameMessage(left: ArtifactOccurrence, right: ArtifactOccurrence) {
  return left.resultSeq === right.resultSeq && left.callId === right.callId && left.citation?.messageId === right.citation?.messageId
}

/**
 * @param versions - owner-visible proposals.
 * @param projects - currently linked projects.
 * @param occurrences - authorized pages for this Session.
 * @param request - navigation hint only, never a source for card content.
 * @param editing - preserve a pending proposal editor while a newer head arrives.
 * @returns distinct cards with the requested message retained for reverse navigation.
 */
export function collectCards(
  versions: readonly SavedProposal[], projects: readonly PlaygroundProject[], occurrences: readonly ArtifactOccurrence[], request?: CanvasTarget,
  editing?: SavedProposal['versionId'],
) {
  const heads = new Map<SavedProposal['proposalId'], SavedProposal>()
  const entries = new Map<string, ResultCard>()
  let focus: string | undefined
  const wanted = request && 'versionId' in request ? request.versionId : undefined
  const pinned = editing ?? wanted
  for (const version of versions) {
    const head = heads.get(version.proposalId)
    if (!head || (head.versionId !== pinned && (version.versionId === pinned || version.revision > head.revision))) {
      heads.set(version.proposalId, version)
    }
  }
  const cards: Card[] = []
  for (const version of heads.values()) {
    const address = { kind: 'proposal', versionId: version.versionId } as const
    if (version.versionId === wanted) focus = cardKey(address)
    cards.push({ type: 'proposal', version, address })
  }
  const directory = new Map<string, PlaygroundProject>(projects.map(project => [project.projectId, project]))
  for (const entry of [...occurrences].sort((a, b) => b.resultSeq - a.resultSeq)) {
    const project = directory.get(entry.target.projectId)
    if (!project || project.archived) continue
    for (const kind of entry.kinds) {
      const address = published(project, entry, kind)
      const independent = address.assessment === 'independent'
      // Each approved trial or service change has its own receipt. Repeated links share the original card.
      const key = kind === 'delivery' ? cardKey(address)
        : [address.projectId, kind, address.version, address.runId, address.itemId, independent].join(':')
      const current = entries.get(key)
      const selected = request && 'occurrence' in request && request.kind === kind
        && request.occurrence.commitId === entry.commitId && sameMessage(request.occurrence, entry)
      if (selected) focus = cardKey(address)
      if (current) {
        if (selected) {
          current.historical = current.address.commitId !== entry.commitId
          current.address = address
          current.occurrence = entry
        }
        current.sources.push(entry)
      } else {
        entries.set(key, { type: 'result', address, project, occurrence: entry, sources: [entry], historical: false, independent })
      }
    }
  }
  cards.push(...entries.values())
  return { cards, focus }
}

/** Default size leaves room for a title, a live summary and the actions row. */
export const tile = { width: 318, height: 252, gap: 16 }

/** @param count - number of automatically arranged cards.
 * @param viewport - space available to the canvas, excluding controls.
 * @returns the column count with the largest readable overview scale.
 */
export function overviewColumns(count: number, viewport: { width: number; height: number }): number {
  const { width, height, gap } = tile
  const availableWidth = viewport.width - 2 * gap
  const availableHeight = viewport.height - 2 * gap
  let best = 0
  let columns = 1
  for (let n = 1; n <= count; n++) {
    const across = availableWidth / (n * (width + gap) - gap)
    if (across <= best) break
    const down = availableHeight / (Math.ceil(count / n) * (height + gap) - gap)
    const scale = Math.min(across, down)
    if (scale > best) {
      best = scale
      columns = n
    }
  }
  if (best >= 1) return Math.min(count, Math.floor((availableWidth + gap) / (width + gap)))
  return columns
}

/**
 * @param cards - visible records, newest first.
 * @param layout - confirmed manual changes.
 * @param columns - number of cards to wrap before the next row.
 * @param focus - one hidden card temporarily revealed by explicit navigation.
 * @returns planned positions without persisting automatic placements.
 */
export function arrange(cards: Card[], layout: BoardLayout | null, columns: number, focus?: string) {
  const placed = new Map(layout?.items.map(item => [cardKey(item.address), item]))
  // A legacy placement represented the retest whenever both evaluations shared a commit.
  const legacy = new Map<string, Card>()
  for (const card of cards) {
    if (card.type !== 'result' || !card.address.assessment) continue
    const { assessment, ...address } = card.address
    const id = cardKey(address)
    if (placed.has(id) && (assessment === 'independent' || !legacy.has(id))) legacy.set(id, card)
  }
  for (const [key, card] of legacy) {
    const current = cardKey(card.address)
    if (!placed.has(current)) placed.set(current, placed.get(key)!)
  }
  const occupied: Placement[] = []
  const records = cards.flatMap(card => {
    const key = cardKey(card.address)
    let manual = placed.get(key)
    // A status publication can replace the launch card. Only verified sources of this run can supply its placement.
    if (!manual && card.type === 'result' && card.address.kind === 'run' && !card.historical) {
      for (const entry of card.sources) {
        manual = placed.get(cardKey(published(card.project, entry, 'run')))
        if (manual) break
      }
    }
    const previous = manual?.placement ?? null
    if (previous?.hidden && focus !== key) return []
    if (previous) occupied.push(previous)
    return [{ id: selectionKey(card), card, previous, address: manual?.address ?? card.address }]
  })
  const { width, height, gap } = tile
  const slots = Array.from({ length: columns }, (_, column) => ({ x: column * (width + gap), y: 0 }))
  const next = (): Placement => {
    for (const slot of slots) {
      for (const box of occupied) {
        if (slot.x < box.x + box.width && slot.x + width > box.x && slot.y < box.y + box.height && slot.y + height > box.y) {
          slot.y = Math.ceil((box.y + box.height) / (height + gap)) * (height + gap)
        }
      }
    }
    const choice = slots.reduce((first, current) => current.y < first.y ? current : first)
    const { x, y } = choice
    choice.y += height + gap
    return { x, y, width, height, hidden: false }
  }
  occupied.sort((left, right) => left.y - right.y)
  return records.map(item => ({ ...item, placement: item.previous ?? next() }))
}
