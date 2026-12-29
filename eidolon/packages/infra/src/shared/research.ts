/** Session-local relationships from published records. Display order and execution prerequisites never imply a citation. */
import type { EidolonPlan, EidolonPlanSource, EidolonWorkItem, ResearchObservation } from './training.ts'

type Version = Pick<EidolonWorkItem, 'id' | 'version'>

/** @param ref - a record in one authorized snapshot. @returns its local version key. */
export function researchKey(ref: Version): string {
  return ref.id + '@' + String(ref.version)
}

/**
 * @param plan - a single authorized snapshot, including exact historical item versions.
 * @returns both directions of the explicit citations, retaining the role of each incoming edge.
 */
export function researchIndex(plan: EidolonPlan) {
  const records = new Map<string, EidolonWorkItem | ResearchObservation>()
  const successors = new Map<string, { item: EidolonWorkItem; source: EidolonPlanSource }[]>()
  for (const check of plan.observations ?? []) records.set(researchKey(check), check)
  for (const item of plan.items) {
    records.set(researchKey(item), item)
    for (const source of item.sources ?? []) {
      const key = researchKey(source)
      const list = successors.get(key) ?? []
      list.push({ item, source })
      successors.set(key, list)
    }
  }
  return { records, successors }
}

/**
 * @param item - the exact referenced version.
 * @param run - an explicit terminal attempt, never inferred from display order.
 * @returns its outcome and measurements, with no fallback to a newer attempt.
 */
export function citedAttempt(item: EidolonWorkItem, run: string) {
  if (item.run !== run) return item.attempts?.find(attempt => attempt.run === run)
  if (item.status !== 'done' && item.status !== 'failed' && item.status !== 'stopped') return
  return { run, status: item.status, result: item.result }
}
