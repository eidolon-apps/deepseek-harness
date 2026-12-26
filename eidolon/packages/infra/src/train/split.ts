/** Divides the rows into training, self-test, and acceptance. */

import { createHash } from 'node:crypto'
import type { Draft, Facts, Filter } from './brief.ts'
import { TrainingError } from './error.ts'
import type { Row, Table } from './table.ts'

/** A row as the training code sees it. */
export interface Example {
  /** {@link Row.number} of the source row. */
  readonly id: number
  readonly input: string
  readonly answer: string
}

/** The three parts, which share no input text. */
export interface Parts {
  readonly train: readonly Example[]
  /** Self-test: the training code and the agent see its results. */
  readonly dev: readonly Example[]
  /** Acceptance: only its scores are shown. */
  readonly test: readonly Example[]
}

/** Share of the rows in the self-test and, again, in acceptance. */
const HELD_OUT = 0.15
/** With more distinct answers the column holds free text, not classes. */
const MOST_CLASSES = 200

/**
 * Check a row against the filters.
 * @param row - the row.
 * @param filters - all of them must match.
 * @returns whether the row is used.
 */
export function kept(row: Row, filters: readonly Filter[]): boolean {
  return filters.every(({ column, op, value }) => {
    const cell = row.cells[column] ?? ''
    if (op === 'is') return cell === value
    if (op === 'not') return cell !== value
    return cell !== '' && (op === 'from' ? cell >= value : cell < value)
  })
}

/**
 * Join a row's input columns into the text the model reads.
 * @param row - the row.
 * @param input - the columns; a single one is used without its name.
 * @returns the text, empty when every column is empty.
 */
export function inputText(row: Row, input: readonly string[]): string {
  const [only] = input
  if (input.length === 1 && only !== undefined) return row.cells[only] ?? ''
  const lines = input.filter(column => (row.cells[column] ?? '') !== '').map(column => `${column}: ${row.cells[column] ?? ''}`)
  return lines.join('\n')
}

/**
 * Select and divide the rows a brief names.
 * @param table - the table.
 * @param data - the brief's data part.
 * @param project - the project's id. The same input always falls into the same part of one project, so a changed filter
 *   does not move acceptance rows into training.
 * @returns the parts and the facts about them, without the code digest.
 * @throws {TrainingError} when the table lacks a named column.
 */
export function divide(table: Table, data: Draft['data'], project: string): { parts: Parts; facts: Omit<Facts, 'code'> } {
  const named = [...data.input, data.answer, data.current, data.splitByTime, ...data.filters.map(({ column }) => column)]
  const unknown = named.filter(column => column !== undefined && !table.columns.includes(column))
  if (unknown.length > 0) {
    throw new TrainingError(`the table has no column ${unknown.map(name => `"${String(name)}"`).join(', ')}; it has ${table.columns.join(', ')}`, 'BRIEF_INVALID')
  }
  const chosen = table.rows.filter(row => kept(row, data.filters))
  const examples = chosen
    .map(row => ({ row, id: row.number, input: inputText(row, data.input), answer: row.cells[data.answer] ?? '' }))
    .filter(({ input, answer }) => input !== '' && answer !== '')
  const { splitByTime } = data
  const place = splitByTime === undefined
    ? ({ input }: Example) => createHash('sha256').update(`${project}\n${input}`).digest().readUInt32BE() / 2 ** 32
    : byTime(examples.map(({ row, input }) => ({ input, time: row.cells[splitByTime] ?? '' })))
  const part = (from: number, to: number) => examples
    .filter((example) => { const at = place(example); return at >= from && at < to })
    .map(({ id, input, answer }) => ({ id, input, answer }))
  const parts = { train: part(2 * HELD_OUT, 2), dev: part(HELD_OUT, 2 * HELD_OUT), test: part(0, HELD_OUT) }
  const answers = Map.groupBy(examples, ({ answer }) => answer)
  const digest = (rows: readonly Example[]) => createHash('sha256').update(JSON.stringify(rows)).digest('hex')
  return {
    parts,
    facts: {
      file: table.digest,
      digests: { train: digest(parts.train), dev: digest(parts.dev), test: digest(parts.test) },
      train: parts.train.length, dev: parts.dev.length, test: parts.test.length,
      filtered: table.rows.length - chosen.length, empty: chosen.length - examples.length,
      longest: examples.reduce((most, { input }) => Math.max(most, input.length), 0),
      ...answers.size > MOST_CLASSES
        ? {}
        : { classes: Object.fromEntries([...answers].map(([answer, rows]) => [answer, rows.length] as const).toSorted((a, b) => b[1] - a[1])) },
    },
  }
}

/** Newest first; an input that repeats takes the place of its newest row. */
function byTime(rows: readonly { input: string; time: string }[]): (example: Example) => number {
  const order = new Map<string, number>()
  for (const [index, { input }] of rows.toSorted((a, b) => a.time < b.time ? 1 : a.time > b.time ? -1 : 0).entries()) {
    if (!order.has(input)) order.set(input, index / rows.length)
  }
  return ({ input }) => order.get(input) ?? 1
}
