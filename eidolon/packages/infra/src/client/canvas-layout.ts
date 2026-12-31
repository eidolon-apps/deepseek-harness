/** Read-only receipt identities and verified message destinations. */
import type { ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import { cardKey, type CardAddress, type ResultAddress, type SavedProposal } from '../shared/board.ts'
import type { EidolonPlan, EidolonWorkItem, PlaygroundHistory, ResearchObservation, TrainingHead } from '../shared/training.ts'
import type { CanvasTarget } from './target.ts'

/** One card can originate in a tool call and also appear in later messages. */
export type ResultCard = {
  type: 'result'
  address: ResultAddress
  record: TrainingHead
  occurrence: ArtifactOccurrence
  sources: ArtifactOccurrence[]
  historical: boolean
  independent: boolean
}
/** Saved decisions remain individually reachable, including their branches. */
export type Card = ResultCard | { type: 'proposal'; address: Extract<CardAddress, { kind: 'proposal' }>; version: SavedProposal }

export { cardKey }

/** @param card - an authorized card. @returns its window selection key across receipts of the same run. */
export function selectionKey(card: Card): string {
  const { address } = card
  if (address.kind === 'run' && address.runId) return [address.ownerId, address.kind, address.version, address.runId].join(':')
  return cardKey(address)
}

/**
 * @param card - a report in this Session's authorized index.
 * @param history - newest-first decisions from the same record.
 * @returns the sole terminal commit for a report already running in the source message.
 */
export function reportCompletion(card: ResultCard, history: PlaygroundHistory | undefined): string | undefined {
  const { itemId, version, commitId, ownerId, kind } = card.address
  if (kind !== 'report' || !itemId || card.historical || history?.state !== 'ready'
    || card.record.ownerId !== ownerId) return
  const source = history.versions.findIndex(row => row.commitId === commitId)
  if (source < 0) return
  const matching = history.versions.filter(row => row.taskId === itemId && row.version === version)
  const starts = matching.filter(row => row.kind === 'report')
  const start = starts.find(row => history.versions.indexOf(row) >= source)
  const ends = matching.filter(row => row.kind === 'report-end' && row.runId === start?.runId)
  const [end] = ends
  if (starts.filter(row => row.runId === start?.runId).length !== 1 || ends.length !== 1 || !start?.runId || !end?.status
    || start.runId !== end.runId || history.versions.indexOf(start) < source || history.versions.indexOf(end) >= source) return
  return end.commitId
}

/**
 * @param plan - authorized items with their original publication revisions.
 * @param item - exact record currently being inspected.
 * @param history - the same Session’s current published commits.
 * @param occurrences - authorized messages on the loaded pages.
 * @param run - exact attempt when the reference names a result.
 * @returns a save with its preceding user message, or the earliest loaded result for the same commit.
 * A read can share the commit of a save or check, so the result alone cannot establish first publication.
 */
export function researchOrigin(
  plan: EidolonPlan, item: EidolonWorkItem | ResearchObservation, history: PlaygroundHistory | undefined,
  occurrences: readonly ArtifactOccurrence[], run?: string,
) {
  if (history?.state !== 'ready') return
  const check = 'measurements' in item
  const revision = plan.origins?.find(row => row.id === item.id && row.version === item.version)?.revision
  const report = check || !!run
  if (!report && !revision) return
  const commits = history.versions.filter(row => report
    ? row.taskId === item.id && row.version === item.version
      && (check ? row.kind === 'observation' : row.kind === 'report-end' && row.runId === run)
    : row.kind === 'plan' && row.version === revision)
  if (commits.length !== 1) return
  const matches = occurrences.filter(row => !row.citation && row.target.ownerId === plan.ownerId && row.commitId === commits[0]!.commitId
    && (report ? row.kinds.includes('report') && row.target.itemId === item.id && row.target.version === item.version
      : row.kinds.includes('plan') && row.target.plan && row.target.version === revision))
  const save = matches.find(row => row.target.plan && row.request)
  return save ?? matches.sort((a, b) => a.resultSeq - b.resultSeq)[0]
}

function published(record: TrainingHead, entry: ArtifactOccurrence, kind: ArtifactKind): ResultAddress {
  const { version, runId, itemId } = entry.target
  return {
    ownerId: record.ownerId, commitId: entry.commitId, kind, version,
    ...kind === 'evaluation' && { assessment: entry.assessment ?? 'internal' },
    ...runId ? { runId } : {}, ...itemId ? { itemId } : {},
  }
}

function sameMessage(left: ArtifactOccurrence, right: ArtifactOccurrence) {
  return left.resultSeq === right.resultSeq && left.callId === right.callId && left.citation?.messageId === right.citation?.messageId
}

/**
 * @param versions - owner-visible proposals.
 * @param record - this Session's current revision.
 * @param occurrences - authorized pages for this Session.
 * @param request - navigation hint only, never a source for card content.
 * @returns distinct cards with the requested message retained for reverse navigation.
 */
export function collectCards(
  versions: readonly SavedProposal[], record: TrainingHead, occurrences: readonly ArtifactOccurrence[], request?: CanvasTarget,
) {
  const entries = new Map<string, ResultCard>()
  let focus: string | undefined
  const wanted = request && 'versionId' in request ? request.versionId : undefined
  const cards: Card[] = []
  for (const version of versions) {
    const address = { kind: 'proposal', versionId: version.versionId } as const
    if (version.versionId === wanted) focus = cardKey(address)
    cards.push({ type: 'proposal', version, address })
  }
  for (const entry of [...occurrences].sort((a, b) => b.resultSeq - a.resultSeq)) {
    if (entry.target.ownerId !== record.ownerId) continue
    for (const kind of entry.kinds) {
      const address = published(record, entry, kind)
      const independent = address.assessment === 'independent'
      // Each approved trial or service change has its own receipt. Repeated links share the original card.
      const key = (kind === 'run' || kind === 'evaluation') && address.runId
        ? JSON.stringify([address.ownerId, kind, address.version, address.runId, address.assessment])
        : cardKey(address)
      const current = entries.get(key)
      const selected = request && 'occurrence' in request && request.kind === kind
        && request.occurrence.target.ownerId === record.ownerId
        && cardKey(published(record, request.occurrence, kind)) === cardKey(address) && sameMessage(request.occurrence, entry)
      if (selected) focus = cardKey(address)
      if (current) {
        if (selected) {
          current.historical = current.address.commitId !== entry.commitId
          current.address = address
          current.occurrence = entry
        }
        current.sources.push(entry)
      } else {
        entries.set(key, { type: 'result', address, record, occurrence: entry, sources: [entry], historical: false, independent })
      }
    }
  }
  cards.push(...entries.values())
  return { cards, focus }
}
