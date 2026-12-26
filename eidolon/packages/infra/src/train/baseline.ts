/** What is used today, or could be used without training: a column of the table, keywords, or always one answer. */

import { z } from 'zod'
import { TrainingError } from './error.ts'
import type { Example } from './split.ts'
import type { Prediction } from './score.ts'
import type { Table } from './table.ts'

/** Validates a {@link Baseline}. In `keywords`, the first class with a matching word wins. */
export const baselineSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('column'), column: z.string() }),
  z.object({ kind: z.literal('keywords'), rules: z.array(z.object({ answer: z.string(), words: z.array(z.string()) })), otherwise: z.string() }),
  z.object({ kind: z.literal('constant'), answer: z.string() }),
])
/** A way to answer without a trained model. */
export type Baseline = z.infer<typeof baselineSchema>

/**
 * Check the comparison before recording a baseline or asking for a run.
 * @param baseline - the proposed or recorded comparison.
 * @param table - the table used for scoring.
 * @param answer - the column holding the reference answers.
 * @throws {TrainingError} for a missing column or a comparison against the answers themselves.
 */
export function checkBaseline(baseline: Baseline, table: Table, answer: string): void {
  if (baseline.kind !== 'column') return
  if (baseline.column === answer) {
    throw new TrainingError('the answer column cannot be a baseline; choose another comparison with train_baseline', 'BRIEF_INVALID')
  }
  if (!table.columns.includes(baseline.column)) {
    throw new TrainingError(`the table has no column "${baseline.column}"; choose another comparison with train_baseline`, 'BRIEF_INVALID')
  }
}

/**
 * Answer rows without a trained model.
 * @param baseline - the way to answer.
 * @param table - the table the rows came from.
 * @param examples - the rows.
 * @param answer - the answer column, which cannot serve as a baseline.
 * @returns one prediction for each row.
 * @throws {TrainingError} when the baseline column is missing or holds the answers.
 */
export function answerWith(baseline: Baseline, table: Table, examples: readonly Example[], answer: string): Prediction[] {
  checkBaseline(baseline, table, answer)
  return examples.map(({ id, input }) => ({
    id,
    output: baseline.kind === 'column' ? table.rows[id - 1]?.cells[baseline.column] ?? ''
      : baseline.kind === 'constant' ? baseline.answer
        : baseline.rules.find(({ words }) => words.some(word => input.includes(word)))?.answer ?? baseline.otherwise,
  }))
}
