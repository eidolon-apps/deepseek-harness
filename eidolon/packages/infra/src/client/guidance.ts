/** Material hints are local display choices. Neither draft text nor citations grant a tool any permissions. */
import type { ReusableAsset } from '../shared/assets.ts'

/** @param kinds - user-selected material types. @returns a check to discuss before any action. */
export function materialHint(kinds: readonly ReusableAsset['kind'][]) {
  if (kinds.includes('evaluation') && kinds.some(kind => kind !== 'evaluation')) return 'guideMixedMaterials'
  if (kinds.includes('model') && kinds.includes('dataset')) return 'guidePair'
  if (kinds.length > 1) return 'guideCompare'
  const single = { model: 'guideModel', dataset: 'guideData', evaluation: 'guideResults' } as const
  return kinds[0] ? single[kinds[0]] : 'guideReference'
}
