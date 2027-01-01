/** Derive the rows, the best result and the next step from published trials. */
import { expect, it } from 'vitest'
import { currentMoment, figuresFor, isReached, passedOver, scaleFor, shortfallOf, trialRows } from '../src/client/trial-view.ts'
import type { Trial } from '../src/shared/trials.ts'
import { history, objective, ref, trial, verdict } from './trials.client.fixture.ts'

it('leaves a discarded trial or a crossed limit out of the best line and compares in the right direction', () => {
  const lower = { ...objective, direction: 'min', baseline: 50, target: 20 } as const
  const rows = trialRows([
    trial(1, { value: 40 }), trial(2, { value: 30, review: verdict('discard', 'Leaks the answer.') }),
    trial(3, { value: 25, breaches: ['errors'] }), trial(4, { value: 35 }),
  ], lower)
  expect(rows.map(row => row.best)).toEqual([40, 40, 40, 35])
  expect(rows.map(row => row.change?.better)).toEqual([true, true, true, true])
  expect(rows[3]!.change).toMatchObject({ delta: -5, from: 'best' })
})

it('mentions a refused result only while it still beats the adopted one', () => {
  const crossed = (number: number, value: number) => trial(number, { value, breaches: ['errors'] })
  const refused = (...trials: Trial[]) => passedOver(trialRows(trials, objective), objective)?.trial.number
  expect(refused(trial(1, { value: 70 }), crossed(2, 75))).toBe(2)
  expect(refused(trial(1, { value: 70 }), crossed(2, 75), crossed(3, 78), crossed(4, 76))).toBe(3)
  expect(refused(trial(1, { value: 70 }), crossed(2, 75), trial(3, { value: 76 }))).toBeUndefined()
  expect(refused(crossed(1, 55))).toBeUndefined()
  expect(refused(crossed(1, 65))).toBe(1)
})

it('says who acts next for each state of the newest trial', () => {
  const kind = (...trials: Trial[]) => currentMoment(trialRows(trials, objective), objective)?.kind
  expect(kind()).toBeUndefined()
  expect(kind(trial(1, { status: 'running' }), trial(2, { status: 'ready' }))).toBe('running')
  expect(kind(trial(1, { status: 'pending' }))).toBe('pending')
  expect(kind(trial(1, { status: 'blocked' }))).toBe('blocked')
  expect(kind(trial(1, { status: 'failed' }))).toBe('failed')
  expect(kind(trial(1))).toBe('review')
  expect(kind(trial(1, { origin: 'reported' }))).toBeUndefined()
  expect(kind(trial(1, { review: verdict('keep', 'Done.') }))).toBeUndefined()
  expect(kind(trial(1, { review: { ...verdict('keep', 'Done.'), next: 'Repeat it.' } }))).toBe('next')
  // The work can end with a later conclusion on an earlier trial, and starts again with a new trial or conclusion.
  const over = trial(1, { value: 70, review: { ...verdict('keep', 'Enough.', 3), done: true } })
  expect(kind(over, trial(2, { value: 65, review: { ...verdict('discard', 'Worse.', 2), next: 'Repeat it.' } }))).toBe('ended')
  expect(kind(over, trial(2, { value: 65, review: { ...verdict('discard', 'Worse.', 4), next: 'Repeat it.' } }))).toBe('next')
  expect(kind(over, trial(2, { status: 'running' }))).toBe('running')
  const unmeasured = trial(1, { review: { ...verdict('keep', 'Enough.', 3), done: true } })
  expect(kind(unmeasured), 'a conclusion under an earlier measure').toBeUndefined()
  expect(kind({ ...unmeasured, purpose: 'final' })).toBe('ended')
  expect(currentMoment(trialRows([unmeasured], undefined), undefined)?.kind).toBe('ended')
})

it('formats dates and sizes by the interface language and gives small differences enough digits', () => {
  const zhFigures = figuresFor('zh-CN')
  const enFigures = figuresFor('en')
  expect(zhFigures.duration(3_720)).toBe('1 小时 2 分钟')
  expect(zhFigures.duration(80)).toBe('1 分钟 20 秒')
  expect(zhFigures.duration(1_520)).toBe('25 分钟')
  expect(enFigures.duration(3_720)).toBe('1 hr 2 min')
  expect(zhFigures.value(27.9, 'nm')).toBe('27.9 nm')
  expect(zhFigures.value(78.6, '%')).toBe('78.6%')
  expect(enFigures.gap(0.0004, 0.0123)).toBe('0.0004')
  expect(enFigures.time('unknown')).toBe('unknown')
})

it('keeps one diverged trial from flattening the others and never adds a negative axis to positive values', () => {
  const scale = scaleFor([27, 28, 29, 30, 31, 900], [25, 46])
  expect(scale.clipped(900)).toBe(true)
  expect(scale.at(900)).toBe(0)
  expect(scale.at(28) - scale.at(31)).toBeGreaterThan(0.05)
  expect(scaleFor([0.01, 0.4]).ticks[0]).toBe(0)
  expect(scaleFor([5, 5]).ticks.length).toBeGreaterThan(1)
})

it('marks no percentage above 100 unless a result is above it', () => {
  expect(scaleFor([100, 75], [61.5, 95]).ticks.at(-1)).toBeGreaterThan(100)
  expect(scaleFor([100, 75], [61.5, 95], 100).ticks.at(-1)).toBe(100)
  expect(scaleFor([130, 75], [61.5, 95], 100).ticks.at(-1)).toBeGreaterThanOrEqual(130)
})

it('links a trial to what it builds on and to the other results it reads', () => {
  const replaced = trial(2, { status: 'failed' })
  const rows = trialRows([
    trial(1, { value: 70 }), replaced, trial(3, { ...ref(2), version: 2, number: 3, value: 72, basedOn: ref(1), uses: [ref(1), ref(9)] }),
    trial(4, { value: 74, basedOn: ref(1), uses: [ref(2), { ...ref(2), version: 2 }] }),
  ], objective)
  expect(rows.map(({ parent, uses }) => [parent?.key, uses.map(({ key }) => key)])).toEqual([
    [undefined, []], ['t1@1', []], ['t1@1', ['t2@2']],
  ])
})

it('says what the newest measured result misses and when the goal is reached', () => {
  const missing = (...trials: Trial[]) => {
    const short = shortfallOf(trialRows(trials, objective), objective)
    return short && [short.row.trial.number, short.kind, short.kind === 'target' && short.gap]
  }
  const reached = (...trials: Trial[]) => isReached(trialRows(trials, objective), objective)
  expect(missing()).toBeUndefined()
  expect(missing(...history)).toEqual([3, 'target', 5])
  expect(missing(trial(1, { value: 80, best: true }))).toBeUndefined()
  // A better earlier result does not hide that the newest one is worse, and a test run or a tried answer says nothing.
  expect(missing(trial(1, { value: 85, best: true }), trial(2, { value: 70 }), trial(3, { purpose: 'check' }), trial(4, { purpose: 'try' }), trial(5, { status: 'running' })))
    .toEqual([2, 'target', 10])
  expect(missing(trial(1, { value: 90, breaches: ['errors'] }))).toEqual([1, 'limit', false])
  const best = trial(1, { value: 85, best: true, final: { ...ref(2), value: 76 } })
  const check = trial(2, { purpose: 'final', basedOn: ref(1), metrics: [{ name: 'quality', value: 76 }] })
  expect(missing(best, check)).toEqual([2, 'target', 4])
  expect(reached(trial(1, { value: 85, best: true }))).toBe(true)
  expect(reached(best, check)).toBe(false)
  expect(reached({ ...best, final: { ...ref(2), value: 82 } }, { ...check, breaches: ['errors'], metrics: [{ name: 'quality', value: 82 }] })).toBe(false)
  expect(reached(trial(1, { value: 85 }))).toBe(false)
  expect(shortfallOf(trialRows([trial(1, { value: 1 })], undefined), undefined)).toBeUndefined()
})
