/** Stable card identities and automatic flow. Viewport settings never enter saved layouts. */
import type { ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import type { BoardLayout, CardAddress, Placement, ProjectCard, SavedProposal } from '../shared/board.ts'
import type { PlaygroundProject } from '../shared/training.ts'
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

/** @param address - immutable record and section. @returns its placement key. */
export function cardKey(address: CardAddress): string {
  if (address.kind === 'proposal') return address.kind + ':' + address.versionId
  return [address.projectId, address.commitId, address.kind, address.version, address.runId, address.itemId].join(':')
}

function published(project: PlaygroundProject, entry: ArtifactOccurrence, kind: ArtifactKind): ProjectCard {
  const { version, runId, itemId } = entry.target
  return {
    projectId: project.projectId, commitId: entry.commitId, kind, version,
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
  const verified = new Set(occurrences.filter(row => row.assessment === 'independent').map(row => row.commitId))
  for (const entry of [...occurrences].sort((a, b) => b.resultSeq - a.resultSeq)) {
    const project = directory.get(entry.target.projectId)
    if (!project || project.archived) continue
    for (const kind of entry.kinds) {
      const address = published(project, entry, kind)
      const independent = kind === 'evaluation' && verified.has(entry.commitId)
      const key = [address.projectId, kind, address.version, address.runId, address.itemId, independent].join(':')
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

/**
 * @param cards - visible records, newest first.
 * @param layout - confirmed manual changes.
 * @param columns - number of cards to wrap before the next row.
 * @param focus - one hidden card temporarily revealed by explicit navigation.
 * @returns planned positions without persisting automatic placements.
 */
export function arrange(cards: Card[], layout: BoardLayout | null, columns: number, focus?: string) {
  const placed = new Map(layout?.items.map(item => [cardKey(item.address), item.placement]))
  const occupied: Placement[] = []
  for (const card of cards) {
    const key = cardKey(card.address)
    const manual = placed.get(key)
    if (manual && (!manual.hidden || focus === key)) occupied.push(manual)
  }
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
  return cards.flatMap(card => {
    const id = cardKey(card.address)
    const previous = placed.get(id) ?? null
    if (previous?.hidden && focus !== id) return []
    return [{ id, card, previous, placement: previous ?? next() }]
  })
}
