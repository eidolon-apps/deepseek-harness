/** Questions for a single verified record. Only the preview shows its measurements. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { ReusableAsset } from '../shared/assets.ts'
import type { ResearchObservation } from '../shared/training.ts'
import type { NS, zh } from './locales.ts'

/** Each alternative contributes only its visible, editable question. */
export type DirectionSet = {
  evidence: string
  limit: string
  choices: readonly { label: string; prompt: string }[]
}

type Translate = PropsLocale<typeof NS>['t']
type Idea = Exclude<Extract<keyof typeof zh, `idea${string}`>, `${string}Prompt`>

function directions(t: Translate, evidence: string, limit: string, ...ideas: Idea[]): DirectionSet {
  const choices = ideas.map(key => ({ label: t(key), prompt: t(`${key}Prompt`) }))
  return { evidence, limit, choices }
}

/**
 * @param t - Active language.
 * @param check - Selected observation from the current authorized research record.
 * @returns Questions scoped to the counted rows, or no suggestions without a table population and count.
 */
export function observationDirections(t: Translate, check: ResearchObservation): DirectionSet | undefined {
  const { inspection } = check
  if (!inspection) return
  const counts = new Map(check.measurements.map(row => [row.name, row.value]))
  const rows = counts.get('rows')
  if (rows === undefined) return
  const training = inspection.on === 'training'
  const scope = training ? 'checkTraining' : 'checkSource'
  const filtered = training ? 'checkFilteredTraining' : 'checkFilteredSource'
  const facts = [t(inspection.filters ? filtered : scope), t('researchRows', { count: rows })]
  const excluded = counts.get('filtered')
  if (inspection.filters && excluded !== undefined) facts.push(t('findingExcluded', { excluded }))
  if (!rows) return directions(t, facts.join(' · '), t('findingNoRows'),
    inspection.filters ? 'ideaFilters' : 'ideaCoverage', 'ideaNeeds')

  const empty = counts.get('emptyCells')
  const repeated = counts.get('repeatedInputs')
  const conflicts = counts.get('conflicts')
  if (empty !== undefined) facts.push(t('findingEmpty', { empty }))
  if (repeated !== undefined) facts.push(t('findingRepeats', { repeated }))
  if (conflicts !== undefined) facts.push(t('findingConflicts', { conflicts }))
  const limits = []
  if (inspection.filters) limits.push(t('findingFiltered'))
  if (training) limits.push(t('findingTraining'))
  if (conflicts === undefined) limits.push(t('findingLabelsUnknown'))
  else limits.push(t(conflicts ? 'findingConflictLimit' : 'findingConsistent'))

  const options: Idea[] = []
  if (conflicts) options.push('ideaConflicts')
  if (empty) options.push('ideaMissing')
  if (!conflicts && repeated) options.push('ideaRepeats')
  if (inspection.filters) options.push('ideaFilters')
  else if (training) options.push('ideaHoldout')
  else options.push('ideaCoverage')
  if (options.length === 1) options.push(conflicts === undefined ? 'ideaNeeds' : 'ideaLabels')
  return directions(t, facts.join(' · '), limits.join(' '), ...options)
}

function splitDirections(t: Translate, summary: Extract<ReusableAsset['summary'], { type: 'split' }>) {
  const { teacher, test, comparison } = summary
  const facts = [t('splitCounts', summary)]
  const options: Idea[] = []
  let limit = t(test ? 'findingReserved' : 'findingNoTest')
  if (teacher) facts.push(t('findingTeacher'))
  if (comparison) {
    facts.push(t('archiveCompareLabels', comparison))
    limit = t(comparison.compared ? 'findingComparison' : 'findingNoPairs')
    if (comparison.disagreements) options.push('ideaDisagreements')
    else options.push(comparison.compared ? 'ideaLabels' : 'ideaPairs')
  }
  if (teacher) options.push('ideaTeacher')
  if (options.length < 2) options.push('ideaCoverage')
  options.push(test ? 'ideaIndependence' : 'ideaHoldout')
  return directions(t, facts.join(' · '), limit, ...options)
}

/**
 * @param t - Active language.
 * @param summary - Published measurements verified against the selected cross-chat reference.
 * @returns Discussion alternatives, omitted when the publication has no measured result.
 */
export function assetDirections(t: Translate, summary: ReusableAsset['summary']): DirectionSet | undefined {
  if (!summary) return
  switch (summary.type) {
    case 'split': return splitDirections(t, summary)
    case 'clean': return directions(t, t('cleanCounts', summary), t('findingClean'),
      'ideaCleaning', 'ideaCoverage')
    case 'report': {
      const { wrong, compared } = summary
      if (!compared || wrong === undefined) return directions(t, t('findingCompared', { compared }),
        t(compared ? 'findingUnknownAgreement' : 'findingNoPairs'), 'ideaPairs', 'ideaCoverage')
      return directions(t, t('reportCounts', { wrong, compared }), t('findingComparison'),
        wrong ? 'ideaDisagreements' : 'ideaLabels', 'ideaPairs')
    }
    case 'internal': {
      const { errors, of } = summary
      const evidence = of ? t('internalCounts', { errors, of }) : t('findingInternalCount', { of })
      return directions(t, evidence, t(of ? 'findingInternal' : 'findingNoEligible'),
        errors ? 'ideaErrors' : 'ideaCoverage', 'ideaHoldout')
    }
    case 'independent': {
      const { eligible, critical } = summary
      const evidence = t(eligible ? 'independentCounts' : 'findingRetestCount', summary)
      return directions(t, evidence, t(eligible ? 'findingRetest' : 'findingNoCritical'),
        critical ? 'ideaCritical' : 'ideaRiskCoverage', 'ideaBaseline')
    }
    case 'experiment': return directions(t, t('experimentFiles', summary), t('findingOutput'),
      'ideaDeliverable', 'ideaBaseline')
    case 'model': return
    default: return assertNever(summary)
  }
}
