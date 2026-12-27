/** A read-only combination check. Only Host observations can satisfy material or site requirements. */
import { explorationChanges, type Exploration, type ExplorationAssessment } from '../shared/exploration.ts'
import { choiceId, explorationCatalog } from '../shared/exploration-catalog.ts'

/** Rechecked by the caller for the current site, recipient and material version. Never read from the proposal. */
export interface ExplorationEvidence {
  readonly checked: Exploration
  readonly material?: {
    readonly purpose: 'training' | 'development' | 'forbidden'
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
    if (choices.stage === 'prepare' && !current?.material) issues.push('verifyMaterial')
    if (current?.material?.purpose === 'forbidden') issues.push('forbiddenMaterial')
    return { signal, issues, next }
  }
  if (!choices.scenario && !choices.goal) issues.push('verifySetup')
  if (!method && !evaluation) issues.push('chooseMethod')
  if (!evaluation && method && !selected) issues.push('checkCustom')

  const material = current?.material
  if (!material) {
    issues.push('verifyMaterial')
  } else if (material.purpose === 'forbidden' || (material.purpose === 'development' && signal !== 'evaluation')) {
    issues.push('forbiddenMaterial')
  } else if (signal !== 'unspecified' && !material.signals.some(available => available === signal)) {
    issues.push('missingSignal')
    if (signal === 'preferences' && material.signals.includes('demonstrations')) next.push('sft')
  }
  if (!current?.runner) issues.push('verifySite')
  if (current?.runner === 'unsupported') issues.push('noRunner')
  if (issues.includes('missingSignal') || issues.includes('forbiddenMaterial') || !material) next.unshift('prepare')
  if (signal !== 'evaluation') next.push('compare')
  return { signal, issues, next }
}
