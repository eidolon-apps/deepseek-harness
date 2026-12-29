/** The same score comparison drives the authorized chat result and canvas. */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it } from 'vitest'
import { compareTraining } from '../src/shared/comparison.ts'

function finished(version: number, errors: number, critical: number) {
  const score = {
    rows: 100, metric: 'wrong' as const, value: errors, errors, of: 100, verdict: 'met' as const, limits: [],
  }
  const run = 'run-' + String(version)
  const whole = { baseline: 31, candidate: errors }
  return {
    state: 'ready' as const,
    record: { id: brandString<SessionId>('first'), version },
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
  next.record.id = brandString<SessionId>('second')
  expect(compareTraining(old, next).reasons).toEqual(['record'])
  next.record.id = old.record.id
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

it('limits different programs to side-by-side scores and still rejects any scoring change', () => {
  const old = finished(1, 10, 2)
  const next = finished(2, 8, 1)
  Object.assign(old.selected, { scoringKey: 'fixed' })
  Object.assign(next.selected, { scoringKey: 'fixed', comparisonKey: 'new-program' })
  expect(compareTraining(old, next)).toMatchObject({
    state: 'ready', codeChanged: true, decision: 'hold', whole: { previous: 10, candidate: 8, of: 100 },
  })
  Object.assign(next.selected, { scoringKey: 'other' })
  expect(compareTraining(old, next).reasons).toEqual(['conditions'])
})

it('reports false positives with their own population and holds a regression despite fewer total errors', () => {
  const old = finished(1, 10, 2)
  const next = finished(2, 8, 1)
  const alarm = { isMain: false, metric: 'false_alarm', errors: 1, of: 40, max: 8, verdict: 'met', value: 2.5 }
  Object.assign(old.selected.acceptance, { limits: [alarm] })
  Object.assign(next.selected.acceptance, { limits: [{ ...alarm, errors: 2, value: 5 }] })
  expect(compareTraining(old, next)).toMatchObject({
    state: 'ready', decision: 'hold', acceptanceFalseAlarms: { previous: 1, candidate: 2, of: 40 },
  })
})
