/** Change one recorded fact while holding the material and the question open. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { describe, expect, it } from 'vitest'
import { assetDirections, observationDirections, type DirectionSet } from '../src/client/directions.ts'
import { en, zh } from '../src/client/locales.ts'
import type { EidolonWorkId, ResearchObservation } from '../src/shared/training.ts'

const source = { on: 'source', filters: 0 } as const
const training = { on: 'training', filters: 0, briefVersion: 97, trainingDigest: 'private-training' } as const
const split = { type: 'split', train: 71, dev: 19, test: 0, teacher: false } as const
const paired = { ...split, teacher: true, test: 11 }
const report = { type: 'report', compared: 37 } as const

function check(inspection: ResearchObservation['inspection'], counts: Record<string, number>): ResearchObservation {
  return {
    id: brandString<EidolonWorkId>('check'), version: 87, title: '/private/results.csv', digest: 'private-source',
    inspection, measurements: Object.entries(counts).map(([name, value]) => ({ name, value })),
  }
}

function labels(directions: DirectionSet | undefined) {
  expect(directions).toBeDefined()
  const { evidence, limit, choices } = directions!
  expect(evidence + limit).not.toMatch(/private|undefined|\{|\}/u)
  expect([2, 3]).toContain(choices.length)
  expect(new Set(choices.map(choice => choice.prompt)).size).toBe(choices.length)
  for (const { prompt } of choices) {
    expect(prompt).toMatch(/[?？]/u)
    expect(prompt).not.toMatch(/private|\d|\{|\}/u)
  }
  return choices.map(choice => choice.label)
}

for (const [language, copy] of Object.entries({ zh, en })) describe(language, () => {
  const dictionary: Record<string, string> = copy
  const t = (key: string, params: Record<string, unknown> = {}) =>
    dictionary[key]!.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name]))

  it('requires a counted population or an aggregate publication', () => {
    expect(observationDirections(t, check(undefined, { rows: 43 }))).toBeUndefined()
    expect(observationDirections(t, check(source, { emptyCells: 2 }))).toBeUndefined()
    expect(assetDirections(t, undefined)).toBeUndefined()
    expect(assetDirections(t, { type: 'model', method: 'private-method' })).toBeUndefined()
  })

  it('changes the question when identical counts describe the training subset', () => {
    const counts = { rows: 43, emptyCells: 0 }
    const whole = observationDirections(t, check(source, counts))
    const subset = observationDirections(t, check(training, counts))
    expect(whole?.evidence).toContain(copy.checkSource)
    expect(whole?.limit).toBe(copy.findingLabelsUnknown)
    expect(labels(whole)).toEqual([copy.ideaCoverage, copy.ideaNeeds])
    expect(subset?.evidence).toContain(copy.checkTraining)
    expect(subset?.limit).toContain(copy.findingTraining)
    expect(labels(subset)).toEqual([copy.ideaHoldout, copy.ideaNeeds])
  })

  it('distinguishes missing cells, extra rows and conflicting input groups after filtering', () => {
    const subset = { ...training, filters: 2 }
    const counts = { rows: 43, filtered: 17, emptyCells: 5, repeatedInputs: 7, conflicts: 0 }
    const noConflict = observationDirections(t, check(subset, counts))
    expect(labels(noConflict)).toEqual([copy.ideaMissing, copy.ideaRepeats, copy.ideaFilters])
    expect(noConflict?.limit).toContain(copy.findingConsistent)
    const conflict = observationDirections(t, check(subset, { ...counts, conflicts: 3 }))
    expect(conflict?.evidence).toContain(copy.checkFilteredTraining)
    expect(conflict?.evidence).toContain(t('findingExcluded', { excluded: 17 }))
    expect(conflict?.evidence).toContain(t('findingEmpty', { empty: 5 }))
    expect(conflict?.evidence).toContain(t('findingRepeats', { repeated: 7 }))
    expect(conflict?.evidence).toContain(t('findingConflicts', { conflicts: 3 }))
    expect(conflict?.limit).toContain(copy.findingFiltered)
    expect(conflict?.limit).toContain(copy.findingConflictLimit)
    expect(labels(conflict)).toEqual([copy.ideaConflicts, copy.ideaMissing, copy.ideaFilters])
    expect(conflict?.choices[0]?.prompt).toBe(copy.ideaConflictsPrompt)
    const full = observationDirections(t, check(training, { ...counts, filtered: 0, conflicts: 3 }))
    expect(labels(full)).toEqual([copy.ideaConflicts, copy.ideaMissing, copy.ideaHoldout])
  })

  it('offers to review the filter when it leaves no records to assess', () => {
    const empty = observationDirections(t, check({ ...source, filters: 1 }, { rows: 0, filtered: 43, conflicts: 0 }))
    expect(empty?.evidence).toContain(copy.checkFilteredSource)
    expect(empty?.limit).toBe(copy.findingNoRows)
    expect(labels(empty)).toEqual([copy.ideaFilters, copy.ideaNeeds])
  })

  it('asks about prior use only when the split has acceptance examples', () => {
    const initial = assetDirections(t, split)
    expect(initial?.limit).toBe(copy.findingNoTest)
    expect(labels(initial)).toEqual([copy.ideaCoverage, copy.ideaHoldout])
    const reserved = assetDirections(t, { ...split, test: 11 })
    expect(reserved?.limit).toBe(copy.findingReserved)
    expect(labels(reserved)).toEqual([copy.ideaCoverage, copy.ideaIndependence])
    const teacher = assetDirections(t, paired)
    expect(teacher?.evidence).toContain(copy.findingTeacher)
    expect(labels(teacher)).toEqual([copy.ideaTeacher, copy.ideaCoverage, copy.ideaIndependence])
  })

  it('uses comparable training rows for teacher disagreements', () => {
    const compare = (compared: number, disagreements: number) =>
      assetDirections(t, { ...paired, comparison: { compared, disagreements } })
    expect(compare(0, 0)?.limit).toBe(copy.findingNoPairs)
    expect(labels(compare(0, 0))).toContain(copy.ideaPairs)
    expect(labels(compare(13, 0))).toContain(copy.ideaLabels)
    const reviewed = compare(13, 2)
    expect(reviewed?.evidence).toContain(t('archiveCompareLabels', { compared: 13, disagreements: 2 }))
    expect(reviewed?.limit).toBe(copy.findingComparison)
    expect(labels(reviewed)).toEqual([copy.ideaDisagreements, copy.ideaTeacher, copy.ideaIndependence])
  })

  it('keeps missing disagreement counts distinct from agreement on every paired row', () => {
    const unknown = assetDirections(t, report)
    expect(unknown?.evidence).toBe(t('findingCompared', report))
    expect(unknown?.limit).toBe(copy.findingUnknownAgreement)
    expect(labels(unknown)).toEqual([copy.ideaPairs, copy.ideaCoverage])
    expect(labels(assetDirections(t, { ...report, wrong: 0 }))).toEqual([copy.ideaLabels, copy.ideaPairs])
    expect(labels(assetDirections(t, { ...report, wrong: 4 }))).toEqual([copy.ideaDisagreements, copy.ideaPairs])
    expect(assetDirections(t, { ...report, compared: 0, wrong: 0 })?.limit).toBe(copy.findingNoPairs)
  })

  it('distinguishes internal metric eligibility from critical cases in an independent retest', () => {
    const internal = { type: 'internal', name: 'private-metric', errors: 0, of: 0 } as const
    expect(assetDirections(t, internal)?.limit).toBe(copy.findingNoEligible)
    const measured = assetDirections(t, { ...internal, errors: 1, of: 19 })
    expect(measured?.limit).toBe(copy.findingInternal)
    expect(labels(measured)).toEqual([copy.ideaErrors, copy.ideaHoldout])
    const retest = { type: 'independent', rows: 19, errors: 1, critical: 0, eligible: 0 } as const
    const uncovered = assetDirections(t, retest)
    expect(uncovered?.limit).toBe(copy.findingNoCritical)
    expect(labels(uncovered)).toEqual([copy.ideaRiskCoverage, copy.ideaBaseline])
    const risk = assetDirections(t, { ...retest, critical: 1, eligible: 7 })
    expect(risk?.limit).toBe(copy.findingRetest)
    expect(labels(risk)).toEqual([copy.ideaCritical, copy.ideaBaseline])
  })

  it('keeps the scope of retained rows and program outputs visible', () => {
    const cleaned = assetDirections(t, { type: 'clean', kept: 23 })
    expect(cleaned?.limit).toBe(copy.findingClean)
    expect(labels(cleaned)).toEqual([copy.ideaCleaning, copy.ideaCoverage])
    const output = assetDirections(t, { type: 'experiment', files: 3, metrics: 4 })
    expect(output?.limit).toBe(copy.findingOutput)
    expect(labels(output)).toEqual([copy.ideaDeliverable, copy.ideaBaseline])
  })
})
