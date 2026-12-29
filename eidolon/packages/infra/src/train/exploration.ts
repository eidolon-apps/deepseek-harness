/** A read-only combination check. Only Host observations can satisfy material or site requirements. */
import type { EidolonTrainingTarget } from '../shared/training.ts'
import type { SourceFacts } from '../shared/board.ts'
import type { TrainingSnapshot } from './playgrounds/store.ts'
import { explorationChanges, type Exploration, type ExplorationAssessment } from '../shared/exploration.ts'
import { choiceId, explorationCatalog } from '../shared/exploration-catalog.ts'

/** Rechecked by the caller for the current site, recipient and material version. Never read from the proposal. */
export interface ExplorationEvidence {
  readonly checked: Exploration
  readonly material?: {
    readonly purpose: 'training' | 'development' | 'forbidden' | 'recorded'
    readonly signals: readonly Exclude<ExplorationAssessment['signal'], 'unspecified'>[]
  }
  readonly runner?: 'unsupported' | 'verified'
}

/**
 * Distinguish a missing training signal from an unauthorized partition and an unverified runner.
 * @param choices - a validated proposal for one goal.
 * @param evidence - optional private Host facts scoped to the exact choices.
 * @returns requirements and alternatives, without changing selections, running checks or granting approval.
 */
export function resolveExploration(choices: Exploration, evidence?: ExplorationEvidence): ExplorationAssessment {
  const current = evidence && explorationChanges(evidence.checked, choices).length === 0 ? evidence : undefined
  const method = choices.method && choiceId('method', choices.method)
  const selected = explorationCatalog.method.find(option => option.id === method)
  const evaluation = choices.stage === 'compare'
  let signal: ExplorationAssessment['signal'] = selected?.signal ?? 'unspecified'
  if (evaluation) signal = 'evaluation'
  const issues: ExplorationAssessment['issues'][number][] = []
  const next: ExplorationAssessment['next'][number][] = []
  if (choices.stage === 'define' || choices.stage === 'prepare') {
    if (choices.stage === 'prepare' && (!current?.material || current.material.purpose === 'recorded')) issues.push('verifyMaterial')
    if (current?.material?.purpose === 'forbidden') issues.push('forbiddenMaterial')
    return { signal, issues, next }
  }
  if (!choices.scenario && !choices.goal) issues.push('verifySetup')
  if (!method && !evaluation) issues.push('chooseMethod')
  if (!evaluation && method && !selected) issues.push('checkCustom')

  const material = current?.material
  if (!material || material.purpose === 'recorded') {
    issues.push('verifyMaterial')
  }
  if (material && (material.purpose === 'forbidden' || (material.purpose === 'development' && signal !== 'evaluation'))) {
    issues.push('forbiddenMaterial')
  } else if (material && !(evaluation && material.purpose === 'recorded') && signal !== 'unspecified' && !material.signals.some(available => available === signal)) {
    issues.push('missingSignal')
    if (signal === 'preferences' && material.signals.includes('demonstrations')) next.push('sft')
  }
  if (!current?.runner) issues.push('verifySite')
  if (current?.runner === 'unsupported') issues.push('noRunner')
  if (issues.includes('missingSignal') || issues.includes('forbiddenMaterial') || !material) next.unshift('prepare')
  if (signal !== 'evaluation') next.push('compare')
  return { signal, issues, next }
}

/**
 * @param snapshot - exact published decision after checking Session access.
 * @param target - selected task, report or run within that decision, when known.
 * @returns historical input format and measured counts, or nothing for an unresolvable selection.
 */
export function sourceFacts(
  { entries }: Pick<TrainingSnapshot, 'entries'>, target?: EidolonTrainingTarget,
): SourceFacts | undefined {
  const latest = entries.findLast(item => item.kind === 'brief' || item.kind === 'plan')
  const title = latest?.kind === 'brief' ? latest.brief.draft.goal : latest?.goal ?? ''
  const last = !target ? entries.at(-1) : entries.findLast(entry => {
    if (target.plan) return entry.kind === 'plan' && entry.revision === target.version
    if (target.itemId && entry.kind === 'observation') return entry.check.id === target.itemId && entry.check.version === target.version
    if (target.itemId) return (entry.kind === 'report' || entry.kind === 'report-end')
      && entry.id === target.itemId && entry.version === target.version
    if (target.runId) return entry.kind === 'run' && entry.id === target.runId && entry.version === target.version
    return entry.kind === 'brief' && entry.brief.version === target.version
  })
  if (target && !last) return
  if (!last) return { title }
  if (last.kind === 'observation') return { title: last.check.title }
  if (last.kind === 'plan' || last.kind === 'report' || last.kind === 'report-end') {
    const start = last.kind === 'report-end'
      ? entries.find(entry => entry.kind === 'report' && entry.run === last.run) : undefined
    const plan = last.kind === 'plan' ? last : entries.findLast(entry => entry.kind === 'plan'
      && entry.items.some(item => item.id === last.id && item.version === last.version))
    const report = last.kind === 'report-end' && 'scores' in last.outcome && last.releaseDigest
      && start?.kind === 'report' && start.authorization ? last.outcome.scores : undefined
    return {
      title, ...plan?.kind === 'plan' ? { goal: plan.goal, planRevision: plan.revision } : {},
      ...report?.compared ? { compared: report.compared } : {},
    }
  }
  const run = last.kind === 'submitted' || last.kind === 'end'
    ? entries.find(entry => entry.kind === 'run' && entry.id === last.id) : undefined
  const version = last.kind === 'brief' ? last.brief.version
    : last.kind === 'run' || last.kind === 'review' || last.kind === 'evaluation' || last.kind === 'delivery' ? last.version
    : run?.kind === 'run' ? run.version : undefined
  const task = entries.find(entry => entry.kind === 'brief' && entry.brief.version === version)
  if (task?.kind !== 'brief') return { title }
  const { draft, facts } = task.brief
  return {
    title, goal: draft.goal,
    ...facts.train ? { training: {
      ...draft.method ? { method: draft.method.summary } : {},
      version: task.brief.version, rows: facts.train, format: draft.teacher ? 'demonstrations' : 'labels',
    } } : {},
  }
}

/**
 * @param choices - confirmed selection for one goal.
 * @param facts - observations from its fixed source, if any.
 * @returns evidence that still applies after edits. Historical training rows always need a fresh permission check.
 */
export function sourceEvidence(choices: Exploration, facts?: SourceFacts): ExplorationEvidence | undefined {
  if (!facts || choices.materials || (choices.goal && choices.goal !== facts.goal)) return
  if (facts.compared) return { checked: choices, material: { purpose: 'development', signals: ['evaluation'] } }
  if (facts.training) return { checked: choices, material: { purpose: 'recorded', signals: [facts.training.format] } }
}
