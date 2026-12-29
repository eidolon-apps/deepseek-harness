/** Compare the training partition to the supplied column without changing any training inputs or targets. */
import { answerWith } from './baseline.ts'
import type { Brief, Draft } from './brief.ts'
import { TrainingError } from './error.ts'
import type { TrainingRecord } from './record.ts'
import { verifiedParts } from './split.ts'
import type { Example } from './split.ts'
import type { Table } from './table.ts'

// Three excerpts fit the existing confirmation card. Use each occupied group before filling spare positions.
const EXCERPTS = 3

function spread(rows: readonly number[], count: number): number[] {
  if (count === 0) return []
  if (count === 1) return [rows[Math.floor(rows.length / 2)]!]
  return Array.from({ length: count }, (_, index) => rows[Math.round(index * (rows.length - 1) / (count - 1))]!)
}

/**
 * @param table - the same verified file that produced the training rows.
 * @param data - the selected columns, with an optional reference for comparison.
 * @param train - training rows only.
 * @returns transient excerpts and training counts. Missing references never count as disagreements.
 */
export function reviewSample(table: Table, data: Draft['data'], train: readonly Example[]) {
  const predictions = data.current ? answerWith({ kind: 'column', column: data.current }, table, train, data.answer) : undefined
  const different: number[] = []
  const same: number[] = []
  const missing: number[] = []
  for (const [index, row] of train.entries()) {
    const reference = predictions?.[index]?.output
    if (!reference) missing.push(index)
    else if (reference === row.answer) same.push(index)
    else different.push(index)
  }
  const groups = [different, same, missing].filter(rows => rows.length)
  const positions = []
  let remaining = EXCERPTS
  for (const [index, group] of groups.entries()) {
    const count = Math.min(group.length, remaining - (groups.length - index - 1))
    positions.push(...spread(group, count))
    remaining -= count
  }
  const sample = positions.map(index => ({ row: train[index]!, reference: predictions?.[index]?.output }))
  const comparison = predictions ? { compared: different.length + same.length, disagreements: different.length } : undefined
  const sampledDisagreements = sample.filter(({ row, reference }) => reference && reference !== row.answer).length
  return { comparison, sample, sampledDisagreements }
}

/**
 * @param record - published record that fixes the training split.
 * @param brief - exact version under review.
 * @param table - the single read used for both validation and sampling.
 * @returns the same bounded excerpts and disagreement counts for the approval card and owner preview.
 */
export function verifiedSample(record: TrainingRecord, brief: Brief, table: Table) {
  const { parts } = verifiedParts(table, brief, record)
  if (!parts.train.length) throw new TrainingError('No training examples to review.', 'BRIEF_NOT_READY')
  const { sample, comparison, sampledDisagreements } = reviewSample(table, brief.draft.data, parts.train)
  const saved = brief.facts.comparison
  if (saved && (saved.compared !== comparison?.compared || saved.disagreements !== comparison.disagreements)) {
    throw new TrainingError('The comparison changed. Review the latest version.', 'BRIEF_OUTDATED')
  }
  const cut = (text: string, length: number) => text.length > length ? text.slice(0, length) + '…' : text
  const rows = sample.map(({ row, reference }) => {
    const fields = { id: row.id, input: cut(row.input, 120), answer: cut(row.answer, 80) }
    if (!reference) return { ...fields, status: 'missing' as const }
    const status = reference === row.answer ? 'agree' as const : 'disagree' as const
    return { ...fields, reference: cut(reference, 80), status }
  })
  return { rows, comparison, sampledDisagreements }
}
