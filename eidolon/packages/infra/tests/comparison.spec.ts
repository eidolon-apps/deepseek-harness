/** The same score comparison drives the authorized chat result and canvas. */

import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it } from 'vitest'
import { compareTraining } from '../src/shared/comparison.ts'
import type { EidolonTrainingProjectId } from '../src/shared/training.ts'

function finished(version: number, errors: number, critical: number) {
  const score = {
    rows: 100, metric: 'wrong' as const, value: errors, errors, of: 100, verdict: 'met' as const, limits: [],
  }
  const run = 'run-' + String(version)
  const whole = { baseline: 31, candidate: errors }
  return {
    state: 'ready' as const,
    project: { id: brandString<EidolonTrainingProjectId>('first'), version },
    selected: { id: run, version, status: 'done' as const, comparisonKey: 'same', selfTest: { ...score }, acceptance: score },
    learning: {
      evaluation: {
        run, weights: 'weights', inference: 'inference', scoring: 'scoring', matched: 100, rows: 100,
        whole, fields: [{ field: 'type', ...whole }], verdict: 'passed' as const,
        critical: { baseline: 3, candidate: critical, eligible: 50 },
      },
    },
  }
}

it('keeps the prior result when total errors fall but critical errors rise against either comparator', () => {
  const old = finished(1, 10, 2)
  const next = finished(2, 8, 3)
  expect(compareTraining(old, next)).toMatchObject({
    state: 'ready', decision: 'hold',
    whole: { previous: 10, candidate: 8, of: 100 }, critical: { previous: 2, candidate: 3, of: 50 },
  })
  expect(compareTraining(finished(1, 10, 6), finished(2, 8, 5)).decision).toBe('hold')
  expect(compareTraining(old, finished(2, 8, 1)).decision).toBe('candidate')
})

it('uses only internal evidence while waiting for a separate reload', () => {
  const old = finished(1, 10, 2)
  const { learning: _learning, ...next } = finished(2, 9, 1)
  const result = compareTraining(old, next)
  expect(result).toMatchObject({ state: 'ready', decision: 'review', acceptance: { previous: 10, candidate: 9, of: 100 } })
  expect(result).not.toHaveProperty('whole')
  expect(result).not.toHaveProperty('critical')
})

it('does not report deltas with a missing, duplicate or unmatched run', () => {
  const old = finished(1, 10, 2)
  expect(compareTraining(old, { state: 'forbidden' })).toEqual({ state: 'unavailable', decision: 'review', reasons: ['evidence'] })
  expect(compareTraining(old, old).reasons).toEqual(['sameRun'])
  const next = finished(2, 9, 1)
  next.project.id = brandString<EidolonTrainingProjectId>('second')
  expect(compareTraining(old, next).reasons).toEqual(['project'])
  next.project.id = old.project.id
  next.selected.comparisonKey = 'other'
  expect(compareTraining(old, next)).toEqual({ state: 'different', decision: 'review', reasons: ['conditions'] })
  next.selected.comparisonKey = old.selected.comparisonKey
  next.learning.evaluation.critical.eligible--
  expect(compareTraining(old, next).reasons).toEqual(['denominator'])
  next.learning.evaluation.critical.eligible++
  next.learning.evaluation.whole.baseline++
  expect(compareTraining(old, next).reasons).toEqual(['evidence'])
  next.selected.selfTest.of--
  expect(compareTraining(old, next).reasons).toEqual(['denominator'])
})
