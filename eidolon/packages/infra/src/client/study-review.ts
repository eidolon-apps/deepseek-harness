/** Read-only review of explicitly cited evidence in one authorized Playground plan. */
import { citedAttempt, researchIndex, researchKey } from '../shared/research.ts'
import type { EidolonPlan, EidolonPlanSource, EidolonWorkItem, ResearchObservation } from '../shared/training.ts'

type Receipt = Pick<EidolonWorkItem, 'approvedInputs' | 'result' | 'report'> & {
  readonly run: string
  readonly status: 'done' | 'failed' | 'stopped'
}

/** An open attempt can be followed but supplies no measurements. */
export type StudyAttempt = Receipt | {
  readonly run: string
  readonly status: 'running' | 'pending'
  readonly approvedInputs?: readonly string[]
  readonly result?: never
  readonly report?: never
}

/** A citation without a run points to the recorded design or check, even if an attempt later finished. */
export type StudySource = { readonly key: string; readonly ref: EidolonPlanSource } & (
  | { readonly kind: 'design' }
  | { readonly kind: 'observation'; readonly check: ResearchObservation }
  | { readonly kind: 'attempt'; readonly attempt: Receipt }
  | { readonly kind: 'missing' }
)

/** One work version. A decision recommends a next action without establishing what was kept or undone. */
export interface StudyRecord {
  readonly key: string
  readonly item: EidolonWorkItem
  readonly attempts: readonly StudyAttempt[]
  readonly sources: readonly StudySource[]
  /** Keys of judgments that explicitly revise this judgment. */
  readonly corrections: readonly string[]
}

function receipt(item: EidolonWorkItem, run: string): Receipt | undefined {
  const attempt = citedAttempt(item, run)
  if (!attempt) return
  const { status, result, approvedInputs } = attempt
  return {
    run, status,
    ...approvedInputs && { approvedInputs },
    ...result?.run === run && { result },
    ...item.report?.run === run && { report: item.report },
  }
}

function attempts(item: EidolonWorkItem): readonly StudyAttempt[] {
  const { run, status, approvedInputs, attempts: earlier = [] } = item
  if (!run) return earlier
  if (status === 'pending' || status === 'running') {
    return [...earlier, { run, status, ...approvedInputs && { approvedInputs } }]
  }
  const last = receipt(item, run)
  if (!last) return earlier
  return [...earlier, last]
}

/**
 * @param plan - live plan from the owning Session, including any historical work versions.
 * @returns work in plan order with each source resolved independently. Unavailable versions and
 * attempts stay missing. Standalone checks remain in the relationship view.
 */
export function studyReview(plan: EidolonPlan): readonly StudyRecord[] {
  const { records, corrections } = researchIndex(plan)
  function source(ref: EidolonPlanSource): StudySource {
    const key = researchKey(ref)
    const record = records.get(key)
    if (!record) return { key, ref, kind: 'missing' }
    if (!ref.run) {
      if ('measurements' in record) return { key, ref, kind: 'observation', check: record }
      return { key, ref, kind: 'design' }
    }
    if ('deliverable' in record) {
      const attempt = receipt(record, ref.run)
      if (attempt) return { key, ref, kind: 'attempt', attempt }
    }
    return { key, ref, kind: 'missing' }
  }
  return plan.items.map(item => {
    const key = researchKey(item)
    return {
      key, item, attempts: attempts(item), sources: item.sources?.map(source) ?? [],
      corrections: corrections.get(key)?.map(researchKey) ?? [],
    }
  })
}
