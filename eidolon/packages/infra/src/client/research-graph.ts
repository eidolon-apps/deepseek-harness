/** Read-only relationships between records already authorized for one conversation. */
import { citedAttempt, researchIndex, researchKey } from '../shared/research.ts'
import type {
  EidolonBranch, EidolonPlan, EidolonPlanSource, EidolonPrerequisite, EidolonResearchTarget, EidolonWorkItem,
  PlaygroundHistory, ResearchObservation,
} from '../shared/training.ts'
import { cardKey, selectionKey, type Card } from './canvas-layout.ts'

export type ResearchPoint = { key: string } & (
  | { item: EidolonWorkItem | ResearchObservation }
  | { card: Card; sourceRun?: string }
)

/** One pair of node keys. Branch origins and citations can name different attempts.
 * A prerequisite names a work version, never a consumed file or attempt.
 */
export interface ResearchLink {
  source: string
  target: string
  branch?: EidolonBranch
  citations?: EidolonPlanSource[]
  prerequisite?: EidolonPrerequisite
}

function incoming(
  item: EidolonWorkItem, records: ReadonlyMap<string, EidolonWorkItem | ResearchObservation>, missing: Set<string>,
) {
  const target = researchKey(item)
  const links = new Map<string, ResearchLink>()
  const resolve = (ref: EidolonResearchTarget) => {
    const source = researchKey(ref)
    const record = records.get(source)
    if (!record || (ref.run && (!('deliverable' in record) || !citedAttempt(record, ref.run)))) {
      missing.add(target)
      return
    }
    let link = links.get(source)
    if (!link) {
      link = { source, target }
      links.set(source, link)
    }
    return link
  }
  for (const ref of item.sources ?? []) {
    const link = resolve(ref)
    if (link) (link.citations ??= []).push(ref)
  }
  if (item.branch) {
    const link = resolve(item.branch.from)
    if (link) link.branch = item.branch
  }
  if (item.dependsOn.length && !item.prerequisites) missing.add(target)
  for (const ref of item.prerequisites ?? []) {
    const link = resolve(ref)
    if (link) link.prerequisite = ref
  }
  return links.values()
}

function visible(link: ResearchLink, branch: EidolonBranch | undefined, change: EidolonPlanSource | undefined) {
  if (link.citations?.some(ref => ref.relation === 'compare' || ref.relation === 'revise')) return true
  // Revisions retain the original branch declaration, but extend the explicitly revised version.
  if (branch && change?.relation === 'revise') return false
  if (branch?.intent === 'continue') return !!link.branch
  if (!link.citations?.some(ref => ref.relation === 'use')) return false
  // A replacement can name the shared input as its origin. A parallel option can cite its peer.
  return !branch || change?.relation === 'replace' || link.source !== researchKey(branch.from)
}

/**
 * @param card - a verified receipt or saved proposal.
 * @returns a stable node destination across progress updates.
 */
export function cardPoint(card: Card) {
  if (card.type === 'result' && card.address.itemId) {
    return researchKey({ id: card.address.itemId, version: card.address.version })
  }
  return 'result/' + selectionKey(card)
}

/**
 * @param plan - the authorized work history for the current Session.
 * @param cards - published results and saved proposals in that Session.
 * @param history - authorized publication identities for the same Session.
 * @returns directed overview edges and all resolved plan relations, including alternative origins,
 * replaced inputs and execution prerequisites. The missing set names targets with unresolved sources.
 */
export function researchGraph(plan: EidolonPlan | undefined, cards: readonly Card[], history?: PlaygroundHistory) {
  const points = new Map<string, ResearchPoint>()
  const edges: ResearchLink[] = []
  const relations: ResearchLink[] = []
  const missing = new Set<string>()
  if (plan) {
    const { records } = researchIndex(plan)
    for (const [key, item] of records) points.set(key, { key, item })
    for (const item of plan.items) {
      const change = item.sources?.find(ref => ref.relation === 'replace' || ref.relation === 'revise')
      for (const link of incoming(item, records, missing)) {
        relations.push(link)
        if (visible(link, item.branch, change)) edges.push(link)
      }
    }
  }
  const seen = new Set<string>()
  const connect = (source: string, target: string) => {
    const key = JSON.stringify([source, target])
    if (source === target || !points.has(source) || !points.has(target) || seen.has(key)) return
    seen.add(key)
    edges.push({ source, target })
  }
  const versions = history?.state === 'ready' ? history.versions : []
  const briefs = new Map(versions.filter(row => row.kind === 'brief').map(row => [row.commitId, row]))
  const launches = new Map(versions.filter(row => row.kind === 'run').map(row => [row.runId, row]))
  const inputs = new Map<string, string>()
  const aliases = new Map<string, ResearchPoint>()
  const runs = new Map<string, string>()
  const decisions = new Map<string, Set<string>>()
  const record = (commit: string, key: string) => {
    const matches = decisions.get(commit) ?? new Set<string>()
    matches.add(key)
    decisions.set(commit, matches)
  }
  for (const card of cards) {
    const key = cardPoint(card)
    if (card.type === 'result') {
      const { kind, ownerId, version, itemId, runId } = card.address
      if (plan && ownerId !== plan.ownerId) continue
      if (kind === 'plan' && !itemId) continue
      for (const entry of card.sources) record(JSON.stringify([ownerId, entry.commitId]), key)
      if (itemId && points.has(key)) continue
      if (kind === 'run' && runId) runs.set(JSON.stringify([ownerId, version, runId]), key)
    }
    const brief = card.type === 'result' ? briefs.get(card.address.commitId) : undefined
    if (card.type === 'result' && brief && brief.version === card.address.version
      && (card.address.kind === 'data' || card.address.kind === 'brief')) {
      inputs.set(JSON.stringify([card.address.ownerId, brief.commitId, card.address.kind]), key)
    }
    points.set(key, { key, card, ...card.address.kind === 'brief' && brief?.sourceRun && { sourceRun: brief.sourceRun } })
  }
  // A second publication of a shared input retains its own return address.
  for (const [key, point] of points) {
    if (!('card' in point) || point.card.type !== 'result' || point.card.address.kind !== 'data') continue
    const { commitId, ownerId, version } = point.card.address
    const brief = briefs.get(commitId)
    if (!brief?.inputCommitId || brief.version !== version) continue
    const original = inputs.get(JSON.stringify([ownerId, brief.inputCommitId, 'data']))
    if (!original || key === original) continue
    aliases.set(key, { key: original, card: point.card })
    points.delete(key)
    inputs.set(JSON.stringify([ownerId, commitId, 'data']), original)
  }
  for (const point of points.values()) {
    if (!('card' in point)) continue
    const { card, key } = point
    if (card.type === 'proposal') {
      const { parent, derivedFrom, source } = card.version
      for (const versionId of new Set([parent, derivedFrom])) {
        if (!versionId) continue
        const from = 'result/' + cardKey({ kind: 'proposal', versionId })
        if (points.has(from)) connect(from, key)
        else missing.add(key)
      }
      if (source) {
        const candidates = decisions.get(JSON.stringify([source.ownerId, source.commitId]))
        const [from] = candidates ?? []
        if (from && candidates?.size === 1) connect(aliases.get(from)?.key ?? from, key)
        else missing.add(key)
      }
      continue
    }
    const { kind, ownerId, version, runId } = card.address
    if (kind === 'run' && runId) {
      const launch = launches.get(runId)
      const brief = launch?.briefCommitId && briefs.get(launch.briefCommitId)
      if (brief && brief.version === version && launch?.version === version) {
        for (const input of ['brief', 'data']) {
          const from = inputs.get(JSON.stringify([ownerId, brief.commitId, input]))
          if (from) connect(from, key)
          else missing.add(key)
        }
      }
    }
    if ((kind === 'evaluation' || kind === 'delivery') && runId) {
      const source = runs.get(JSON.stringify([ownerId, version, runId]))
      if (source) connect(source, key)
      else missing.add(key)
    }
  }
  return { points, edges, relations, missing, resolve: (key: string) => aliases.get(key) ?? points.get(key) }
}
