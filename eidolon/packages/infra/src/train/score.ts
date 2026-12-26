/** Scores predictions against the brief's limits. */

import { measureName, type Draft, type Measure } from './brief.ts'
import type { Example } from './split.ts'

/** One answer of a model. */
export interface Prediction {
  readonly id: number
  readonly output: string
  /** 0 to 1; needed to hand uncertain rows to a person. */
  readonly confidence?: number | undefined
}

/** A prediction beside the right answer. */
export interface Judged extends Example {
  readonly output: string
  readonly confidence?: number | undefined
  /** Whether a person checks this row instead of the model. */
  readonly manual: boolean
}

/** A measure over some rows. */
export interface Score {
  readonly name: string
  /** Percent; null when no row counts. */
  readonly value: number | null
  readonly errors: number
  /** Rows that count. */
  readonly of: number
}

/** `unclear` when the limit holds on these rows, but so few rows count that it may not hold in use. */
export type Verdict = 'met' | 'missed' | 'unclear'

/** A score beside its limit. */
export interface LimitResult extends Score {
  readonly max: number
  readonly verdict: Verdict
  /** For `unclear`: how many rows would have to count for this score to settle it; absent when no number would. */
  readonly needed?: number | undefined
}

/** Every measure of one set of predictions. */
export interface Report {
  readonly rows: number
  readonly main: Score
  readonly limits: LimitResult[]
  /** `missed` when any limit is, otherwise `unclear` when any is. */
  readonly verdict: Verdict
}

/**
 * Compute one measure. A row that a person checks is neither missed nor a false alarm nor wrong.
 * @param measure - what to compute.
 * @param rows - the judged rows.
 * @returns the score.
 */
export function score(measure: Measure, rows: readonly Judged[]): Score {
  const { metric, of } = measure
  const counted = rows.filter(row => metric === 'miss' ? row.answer === of
    : metric === 'false_alarm' ? row.answer !== of
      : metric === 'wrong' ? !row.manual : true)
  const errors = counted.filter(row => metric === 'manual' ? row.manual
    : !row.manual && (metric === 'false_alarm' ? row.output === of : row.output !== row.answer)).length
  return {
    name: measureName(measure).slice('standard.'.length), errors, of: counted.length,
    value: counted.length === 0 ? null : Math.round(1000 * errors / counted.length) / 10,
  }
}

const MOST_NEEDED = 1_000_000

/** Upper end of the one-sided 95% Wilson interval, in percent. */
function upperBound(errors: number, of: number): number {
  const z = 1.645
  const share = errors / of
  const centre = share + z ** 2 / (2 * of)
  const spread = z * Math.sqrt(share * (1 - share) / of + z ** 2 / (4 * of ** 2))
  return 100 * (centre + spread) / (1 + z ** 2 / of)
}

/**
 * Count the rows that settle whether a limit holds.
 * @param max - the limit in percent.
 * @param share - the share of errors found so far, 0 to 1.
 * @returns the smallest number of counted rows, or undefined when no number of rows settles it at this share.
 */
export function rowsNeeded(max: number, share = 0): number | undefined {
  if (upperBound(share * MOST_NEEDED, MOST_NEEDED) > max) return undefined
  let low = 1
  let high = MOST_NEEDED
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (upperBound(share * middle, middle) <= max) high = middle
    else low = middle + 1
  }
  return low
}

/**
 * Find the limits that the acceptance rows cannot confirm, even when the model makes no mistake.
 * @param standard - main measure and limits.
 * @param examples - the acceptance rows.
 * @returns each such limit with the rows that count and the rows it needs; no `needed` when no number of rows is enough.
 */
export function unconfirmable(standard: Draft['standard'], examples: readonly Example[]): { limit: string; max: number; rows: number; needed?: number }[] {
  const perfect = examples.map(example => ({ ...example, output: example.answer, manual: false }))
  return report(standard, perfect).limits.filter(({ verdict }) => verdict === 'unclear')
    .map(({ name, max, of, needed }) => ({ limit: name, max, rows: of, ...needed === undefined ? {} : { needed } }))
}

/**
 * Compare predictions with a standard.
 * @param standard - main measure and limits.
 * @param rows - the judged rows.
 * @returns every score with its verdict.
 */
export function report(standard: Draft['standard'], rows: readonly Judged[]): Report {
  const limits = standard.limits.map((limit): LimitResult => {
    const result = score(limit, rows)
    const { value, errors, of } = result
    const verdict = value === null ? 'unclear' : value > limit.max ? 'missed'
      // How many rows go to a person is a setting, not an estimate.
      : limit.metric === 'manual' || limit.max === 100 || upperBound(errors, of) <= limit.max ? 'met' : 'unclear'
    const needed = verdict === 'unclear' ? rowsNeeded(limit.max, of === 0 ? 0 : errors / of) : undefined
    return { ...result, max: limit.max, verdict, ...needed === undefined ? {} : { needed } }
  })
  const verdicts = new Set(limits.map(({ verdict }) => verdict))
  return {
    rows: rows.length, main: score(standard.main, rows), limits,
    verdict: verdicts.has('missed') ? 'missed' : verdicts.has('unclear') ? 'unclear' : 'met',
  }
}

/**
 * Put predictions beside the answers.
 * @param examples - the rows that were asked.
 * @param predictions - one for each row.
 * @param below - confidence under which a person checks the row; undefined hands over nothing.
 * @returns the judged rows; a row without a prediction counts as answered with an empty text.
 */
export function judge(examples: readonly Example[], predictions: readonly Prediction[], below: number | undefined): Judged[] {
  const byId = new Map(predictions.map(prediction => [prediction.id, prediction]))
  return examples.map((example) => {
    const { output = '', confidence } = byId.get(example.id) ?? {}
    return { ...example, output, confidence, manual: below !== undefined && confidence !== undefined && confidence < below }
  })
}

/**
 * Choose which rows a person checks, on the self-test. The brief allows this only with a `manual` limit. A bound that
 * keeps every other limit is not enough when the rows are too few to confirm one: then as many rows go to a person as
 * the `manual` limit allows, because mistakes that so few rows cannot show are likelier among the uncertain answers.
 * @param standard - main measure and limits.
 * @param examples - the self-test rows.
 * @param predictions - their predictions.
 * @returns the lowest confidence bound that keeps and confirms every other limit; without one, the highest bound that
 *   keeps them and also leaves `manual` within its limit for new rows; without one, the bound with the best main
 *   measure. Undefined when nothing is handed over.
 */
export function handOverBelow(standard: Draft['standard'], examples: readonly Example[], predictions: readonly Prediction[]): number | undefined {
  const share = standard.limits.find(({ metric }) => metric === 'manual')?.max
  if (share === undefined) return undefined
  const others = standard.limits.filter(({ metric }) => metric !== 'manual')
  let best: { below: number | undefined; main: number } | undefined
  let kept: { below: number | undefined } | undefined
  const bounds = [...new Set(predictions.flatMap(({ confidence }) => confidence ?? []))].toSorted((a, b) => a - b)
  for (const below of [undefined, ...bounds.slice(1)]) {
    const rows = judge(examples, predictions, below)
    const { errors, of, value } = score({ metric: 'manual' }, rows)
    if ((value ?? 0) > share) break
    const { verdict } = report({ ...standard, limits: others }, rows)
    if (verdict === 'met') return below
    if (verdict === 'unclear' && (kept === undefined || upperBound(errors, of) <= share)) kept = { below }
    const main = score(standard.main, rows).value ?? 100
    if (best === undefined || main < best.main) best = { below, main }
  }
  return (kept ?? best)?.below
}
