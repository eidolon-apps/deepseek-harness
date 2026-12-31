/** Material hints are local display choices. Neither draft text nor citations grant a tool any permissions. */
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ReusableAsset } from '../shared/assets.ts'

/** @param input - composer text and reference ranges in clipboard coordinates.
 * @returns whether the user has written anything outside the references.
 */
export function hasDraftText({ draft, occurrences }: Pick<InputState, 'draft' | 'occurrences'>) {
  let offset = 0
  for (const row of occurrences) {
    if (draft.slice(offset, row.offset).trim()) return true
    offset = row.offset + row.length
  }
  return !!draft.slice(offset).trim()
}

/** @param kinds - user-selected material types. @returns a check to discuss before any action. */
export function materialHint(kinds: readonly ReusableAsset['kind'][]) {
  if (kinds.includes('evaluation') && kinds.some(kind => kind !== 'evaluation')) return 'guideMixedMaterials'
  if (kinds.includes('model') && kinds.includes('dataset')) return 'guidePair'
  if (kinds.length > 1 && kinds.includes('evaluation')) return 'guideReports'
  if (kinds.length > 1) return 'guideCompare'
  const single = { model: 'guideModel', dataset: 'guideData', evaluation: 'guideResults' } as const
  return kinds[0] ? single[kinds[0]] : 'guideReference'
}

/** @param kinds - recognized local chip kinds.
 * @param files - attachment count. File contents and names are unavailable to guidance.
 * @returns optional discussion prompts for the draft. No choice selects tools or creates a plan.
 */
export function materialQuestions(kinds: readonly ReusableAsset['kind'][], files: number) {
  if (files) return ['materialFilePurpose', 'materialFileScope'] as const
  const prompts = {
    guideData: ['discussErrors', 'discussSamples', 'discussDifference', 'discussIndependence'],
    guideResults: ['discussEvidence', 'discussIndependence'],
    guideReports: kinds.length === 2 ? ['compareRead', 'compareDesign', 'compareRetest'] as const : ['discussEvidence', 'discussComparison'] as const,
    guidePair: ['discussCompatibility', 'discussIndependence'],
    guideCompare: ['discussUses', 'discussComparison'],
    guideMixedMaterials: ['discussUses', 'discussEvidence'],
    guideModel: ['discussEvidence', 'discussCompatibility'],
    guideReference: [],
  } as const
  return prompts[materialHint(kinds)]
}
