/** What is used today, or could be used without training: a column of the table, keywords, or always one answer. */

import { z } from 'zod'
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
 * Answer rows without a trained model.
 * @param baseline - the way to answer.
 * @param table - the table the rows came from.
 * @param examples - the rows.
 * @returns one prediction for each row.
 */
export function answerWith(baseline: Baseline, table: Table, examples: readonly Example[]): Prediction[] {
  return examples.map(({ id, input }) => ({
    id,
    output: baseline.kind === 'column' ? table.rows[id - 1]?.cells[baseline.column] ?? ''
      : baseline.kind === 'constant' ? baseline.answer
        : baseline.rules.find(({ words }) => words.some(word => input.includes(word)))?.answer ?? baseline.otherwise,
  }))
}
