/** Read-only suggestions for a single decision. The model supplies intent, the Host supplies trusted state. */
import { citedAttempt, pinnedWork, researchIndex, researchKey } from '../shared/research.ts'
import type { EidolonPlan, EidolonWorkItem } from '../shared/training.ts'

const goals = ['discuss', 'inspect', 'design', 'implement', 'criteria', 'prepare', 'evaluate', 'fit', 'reproduce', 'compare', 'diagnose', 'trial', 'status', 'stop', 'retry'] as const
const evidence = ['table', 'table-audit', 'exact-match', 'text-input', 'reference', 'predictions', 'program', 'model', 'examples', 'measurements', 'attached-model', 'custom-method', 'requires-network', 'restricted'] as const

/** Model observations are hints only. They never establish a permission, path, measurement or execution. */
export const adviceParameter = {
  type: 'object', additionalProperties: false, description: 'Read only. Supply alone to recover current work or choose a route. Omit unknown facts. Pin a saved item with id and version.',
  properties: {
    goal: { type: 'string', enum: goals, required: true, description: 'Use inspect for local material checks alone, prepare for a requested report task, implement for a request to write a new experiment program, design for a plan alone.' },
    evidence: { type: 'array', items: { type: 'string', enum: evidence }, description: 'Only observed evidence. Use program only for a verified runnable entry. text-input means one field to classify, table-audit means duplicate or conflict checks, exact-match means count identical predictions and references.' },
    execute: { type: 'boolean', description: 'The current user explicitly requested execution. This is never approval.' },
    id: { type: 'string' }, version: { type: 'integer' }, run: { type: 'string' },
  },
} as const

type Request = {
  goal: typeof goals[number]
  evidence?: readonly (typeof evidence[number])[]
  execute?: boolean
  id?: string
  version?: number
  run?: string
}
type State = {
  plan?: EidolonPlan | undefined
  specialist?: { version: number; run?: string; active: boolean } | undefined
}

function position(item: EidolonWorkItem) {
  const { id, version, title, status, run, missing, deliverable, selected } = item
  return {
    id, version, title, status, deliverable, selected, ...run && { run }, ...missing.length && { missing },
    ...item.decision && { decision: item.decision },
    ...item.result && { verifiedFiles: item.result.files.length, missingOutputs: item.result.missing },
  }
}

/** @param request - semantics inferred from the current user request.
 * @param state - authorized Session view, including old attempts which may still be open.
 * @returns a suggested next decision and exact anchors. No files are read and no new card is created.
 */
export function advise(request: Request, { plan, specialist }: State) {
  const { goal, id, version, run, execute } = request
  const has = new Set(request.evidence)
  const items = plan?.items ?? []
  const latest = new Map<string, EidolonWorkItem>()
  for (const item of items) if (!latest.has(item.id)) latest.set(item.id, item)
  const open = items.filter(row => row.status === 'pending' || row.status === 'running')
  const record = id !== undefined ? items.find(row => row.id === id && row.version === version)
    : run !== undefined ? items.find(row => row.run === run || row.attempts?.some(entry => entry.run === run)) : undefined
  const prior = run && record && record.run !== run ? pinnedWork(record, run) : undefined
  const target = prior ?? record
  const check = plan?.observations?.find(row => row.id === id && row.version === version)
  const current = target && latest.get(target.id) === target
  const context = {
    revision: plan?.revision ?? 0, ...plan && { goal: plan.goal },
    ...check && { check: { id: check.id, version: check.version } },
    ...target && { target: position(target), current, sources: target.sources },
    ...specialist && { specialist }, ...open.length && { open: open.map(position) },
    selectedIds: [...latest.values()].filter(row => row.selected).map(row => row.id),
    ...plan && { changed: plan.changedIds?.map(key => latest.get(key)).filter(row => !!row).map(position) },
  }
  const hint = (route: string, next: string) => ({ ...context, route, next })
  if ((id === undefined) !== (version === undefined) || (id !== undefined && !target && !check)
    || (run !== undefined && (target ? target.run !== run : id !== undefined || specialist?.run !== run))) {
    return hint('resolve', 'Read the exact plan version or training run. Do not substitute the latest one.')
  }
  if (has.has('restricted') && goal !== 'status' && goal !== 'stop') {
    return hint('blocked', 'Leave restricted inputs untouched. Explain the access or evaluation constraint.')
  }
  if (prior && (goal === 'stop' || goal === 'retry' || execute)) {
    return hint('resolve', 'This attempt already ended. No action taken. Do not redirect the request to a newer run.')
  }
  if (prior) return hint('read', 'This is an earlier terminal attempt. Review its recorded outputs only. Never follow, stop or retry a different attempt.')
  if (check && (goal === 'status' || goal === 'stop' || goal === 'retry' || goal === 'inspect')) {
    return hint('read', 'Read this check with train_plan lookup. It has no execution attempt.')
  }
  if (goal === 'inspect') return hint('inspect', 'Use authorized read-only evidence or a supported local check. Report its scope and limits, then stop. If a necessary input is missing ask for that input only.')
  if (goal === 'discuss') return hint('discuss', 'Answer from available evidence. Do not edit or request compute.')
  if (goal === 'design') return hint('proposal', 'Save a discussable question, method, controls and missing evidence with train_plan. Stop there.')
  if (goal === 'status' || goal === 'stop' || goal === 'retry') {
    const options = open.length + Number(!!specialist?.active)
    if (!target && !run && (options !== 1 || goal === 'retry')) {
      return hint('resolve', 'Identify the exact operation first. Read train_plan or train_status. Ask only if ambiguous.')
    }
    const work = target ?? (!run ? open[0] : undefined)
    if (work) {
      const scope = { item: position(work) }
      if (goal === 'retry' && current && work.experiment && work.selected && !work.missing.length
        && (work.status === 'failed' || work.status === 'stopped') && run === work.run && run && execute) {
        return { ...hint('retry', 'Confirm inputs are unchanged. Use train_report retry with retryOf to check authorization again.'), ...scope }
      }
      if (goal === 'stop' && open.includes(work)) return { ...hint('stop', 'Use train_report stop with this run and verify release.'), ...scope }
      if (work.status === 'pending') return { ...hint('follow', 'Use train_report follow with this run. Never submit again.'), ...scope }
      return { ...hint('read', 'Use train_report read or train_plan lookup. Do not start a new attempt.'), ...scope }
    }
    return goal === 'stop' && specialist?.active ? hint('stop-training', 'Use train_stop for the active run and check release.')
      : hint('status', 'Read train_status. Reconcile the original run before changing anything.')
  }
  if (target?.decision) return hint('analyze', 'Review the pinned judgment and its uncertainty. Only new evidence or a changed constraint justifies another decision. This is not an executable item.')
  if (target?.result?.missing.length) {
    return hint('analyze', 'Only partial output is verified. Identify the missing files. Do not claim completion or retry automatically.')
  }
  if (goal === 'diagnose' || (goal === 'compare' && has.has('measurements'))) {
    return hint('analyze', 'Check comparability, inputs, conditions and gaps. Cite observed results only. Do not rerun.')
  }
  if (goal === 'trial') return has.has('attached-model') && has.has('examples') && execute
    ? hint('trial', 'Verify the attached model and exact examples with train_deliver trial. Never deploy it.')
    : hint('clarify', 'Request the chosen model and examples together, or discuss the trial. Do not deploy.')
  if (has.has('requires-network')) return hint('blocked', 'Program runtime has no network. Discuss staging permitted inputs or a revised design.')
  if (target && !current) return hint('resolve', 'Use train_plan lookup for this version. Create a separate decision to change it.')
  if (goal === 'implement') {
    if (target?.missing.length) return hint('review', 'Check unresolved inputs on this design before writing the program.')
    return hint('experiment', 'Write the requested bounded program with ordinary workspace tools. Do not run it. Save a separate experiment with its exact entry, files, outputs, limits and earlier design version. Review in chat.')
  }
  if (target && target.deliverable !== 'proposal') {
    if (target.status === 'pending') return hint('follow', 'Follow the original train_report call. Do not submit.')
    if (target.run || target.status === 'done') return hint('read', 'Read this attempt first. A changed input needs a new version.')
    if (!target.selected || target.missing.length || !execute) return hint('review', 'Review the saved scope, selection and missing inputs in chat.')
    const expected = { standard: 'criteria', data: 'prepare', baseline: 'evaluate' } as const
    if (target.deliverable === 'experiment' ? goal === 'criteria' : expected[target.deliverable] !== goal) {
      return hint('review', 'This item was prepared for a different purpose. Confirm the requested scope.')
    }
    return hint('request', 'Use train_report start for this exact selected version. The plugin checks compute authorization before submission.')
  }
  if (goal === 'criteria') return hint('standard', 'Save the written standard in train_plan. Deliver only the criteria.')
  if (goal === 'prepare' && has.has('table') && has.has('table-audit') && !has.has('custom-method') && !has.has('program')) return hint('data', 'Use a train_plan data report for this table. Do not train.')
  if (goal === 'evaluate' && has.has('table') && has.has('exact-match') && has.has('reference') && has.has('predictions') && !has.has('custom-method') && !has.has('program')) {
    return hint('baseline', 'Use a train_plan baseline for recorded predictions and references. No fitting or inference.')
  }
  if (goal === 'fit' && has.has('table') && has.has('text-input') && has.has('reference')
    && !has.has('custom-method') && !has.has('program') && !has.has('model')) {
    return hint('specialist', 'Use train_inspect and train_brief for labeled text. Only request train_run on user request.')
  }
  if (!has.has('program')) return hint('proposal', 'Save the decision and unknowns. Design a program around the requested evidence, metric and constraints. Do not invent inputs.')
  return hint('experiment', 'Prepare a distinct train_plan experiment with explicit files, entry, dependencies, outputs and limits. Preserve earlier sources. Review before any execution.')
}

/**
 * Supply direct evidence with normal reads and edits, even when the caller never requests routing advice.
 * @param plan - current authorized plan, including earlier versions.
 * @param focus - items changed together, a single lookup, or the current branch tips on resume.
 * @returns decision context, excluding raw inputs, unrelated history and execution rights.
 */
export function researchReview(plan: EidolonPlan, focus?: readonly EidolonWorkItem[]) {
  const { records, successors, corrections } = researchIndex(plan)
  const seen = new Set<string>()
  const tips = focus ?? plan.items.filter(item => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return !successors.has(researchKey(item))
  })
  const review = tips.flatMap(item => {
    if (!item.decision && !item.criteria && !item.sources?.length) return []
    const sources = item.sources?.map(ref => {
      const key = researchKey(ref)
      const source = records.get(key)
      if (!source) return { key, kind: 'unavailable' }
      if ('measurements' in source) return { key, kind: 'observation', ...source.inspection && { inspection: source.inspection }, measurements: source.measurements }
      if (ref.run) {
        const receipt = citedAttempt(source, ref.run)
        return { key, kind: 'attempt', run: ref.run, status: receipt?.status ?? 'unavailable',
          ...receipt?.result && { missing: receipt.result.missing, metricCount: receipt.result.metrics.length } }
      }
      if (source.decision) return { key, kind: 'judgment', action: source.decision.action }
      // The full agreement is available by lookup, including for a superseded design.
      return { key, kind: 'design', ...source.criteria && { criteria: { id: source.id, version: source.version } } }
    })
    const correctedBy = corrections.get(researchKey(item))
    return [{
      ...correctedBy && { correctedBy: correctedBy.map(researchKey) },
      key: researchKey(item), ...sources?.length && { sources },
      ...item.decision && { action: item.decision.action, ...item.decision.verdict && { verdict: item.decision.verdict } },
      ...item.missing.length && { unresolved: item.missing },
    }]
  })
  if (!review.length) return {}
  const reviewing = tips.some(item => item.decision)
  const scope = reviewing
    ? 'A judgment is a recommendation only. Check cited facts and remaining constraints. Stop at the requested deliverable.'
    : 'Use agreed criteria, not proposed additions. Assess the claim separately from the value of another check. Cite exact evidence. A plan grants no execution rights.'
  return { review: { scope, items: review } }
}
