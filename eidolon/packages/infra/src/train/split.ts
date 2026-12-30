/** Divides the rows into training, self-test, and acceptance. */

import { createHash } from 'node:crypto'
import { CLASS_LENGTH, type Brief, type Draft, type Facts, type Filter } from './brief.ts'
import { TrainingError } from './error.ts'
import type { TrainingRecord } from './record.ts'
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
/** Inferred labels must recur on average and fit the brief's class field. */
const MOST_CLASSES = 200
const PARTS = ['train', 'dev', 'test'] as const

function trainingClasses(train: readonly Example[]): Facts['classes'] {
  const groups = Map.groupBy(train, ({ answer }) => answer)
  if (groups.size === 0 || groups.size > MOST_CLASSES || groups.size * 2 > train.length) return undefined
  for (const answer of groups.keys()) {
    if (answer.length > CLASS_LENGTH || /[\r\n]/u.test(answer)) return undefined
  }
  const counts = [...groups].map(([answer, rows]) => [answer, rows.length] as const)
  return Object.fromEntries(counts.toSorted((a, b) => b[1] - a[1]))
}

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
 * Partition equal inputs consistently across Sessions and filtered views.
 * @param table - the table.
 * @param data - the brief's data part.
 * @returns the parts and the facts about them, without the code digest.
 * @throws {TrainingError} when the table lacks a named column.
 */
export function divide(table: Table, data: Draft['data']): { parts: Parts; facts: Omit<Facts, 'code'> } {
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
    ? ({ input }: Example) => createHash('sha256').update(input).digest().readUInt32BE() / 2 ** 32
    : byTime(examples.map(({ row, input }) => ({ input, time: row.cells[splitByTime] ?? '' })))
  const part = (from: number, to: number) => examples
    .filter((example) => { const at = place(example); return at >= from && at < to })
    .map(({ id, input, answer }) => ({ id, input, answer }))
  const parts = { train: part(2 * HELD_OUT, 2), dev: part(HELD_OUT, 2 * HELD_OUT), test: part(0, HELD_OUT) }
  const classes = trainingClasses(parts.train)
  const digest = (rows: readonly Example[]) => createHash('sha256').update(JSON.stringify(rows)).digest('hex')
  return {
    parts,
    facts: {
      file: table.digest,
      digests: { train: digest(parts.train), dev: digest(parts.dev), test: digest(parts.test) },
      train: parts.train.length, dev: parts.dev.length, test: parts.test.length,
      filtered: table.rows.length - chosen.length, empty: chosen.length - examples.length,
      longest: examples.reduce((most, { input }) => Math.max(most, input.length), 0),
      ...classes === undefined ? {} : { classes },
    },
  }
}

/** Reject reassignment and identify rows whose use the earlier briefs do not cover. */
function checkHistory(table: Table, data: Draft['data'], current: ReturnType<typeof divide>, record: TrainingRecord): boolean {
  const seen = new Set<string>()
  const assigned = new Map<number, keyof Parts>()
  const covered = new Set<number>()
  let coveredInFull = false
  for (const brief of record.briefs) {
    if (brief.facts.file !== table.digest) continue
    const { digests } = brief.facts
    const previousData = brief.draft.data
    const swapped = data.input.includes(previousData.answer) || previousData.input.includes(data.answer)
    const same = PARTS.every(part => digests[part] === current.facts.digests[part])
    // The report check reserves each input/answer projection, even if a second column has identical values.
    const sameColumns = data.answer === previousData.answer && data.input.length === previousData.input.length
      && data.input.every((name, index) => name === previousData.input[index])
    if (same && sameColumns) coveredInFull = true
    if (same && !swapped) continue
    // Different columns can produce identical row digests but differ in whether their roles have changed.
    const key = JSON.stringify([digests, swapped, sameColumns])
    if (seen.has(key)) continue
    seen.add(key)
    if (assigned.size === 0) {
      for (const part of PARTS) for (const row of current.parts[part]) assigned.set(row.id, part)
    }
    const previous = same ? current : recordedSplit(table, brief)
    for (const part of PARTS) {
      if (previous.parts[part].some(({ id }) => assigned.has(id) && assigned.get(id) !== part)) {
        throw new TrainingError(
          `This split would reuse rows from version ${String(brief.version)} for a different purpose. Keep its input columns and split settings, or use fresh data.`,
          'BRIEF_INVALID',
        )
      }
      if (part !== 'train' && swapped && previous.parts[part].some(({ id }) => assigned.has(id))) {
        throw new TrainingError(
          `An answer column would also serve as input on held-out rows shared with version ${String(brief.version)}. Use separate columns or fresh data.`,
          'BRIEF_INVALID',
        )
      }
      if (!coveredInFull && sameColumns) {
        for (const { id } of previous.parts[part]) if (assigned.has(id)) covered.add(id)
      }
    }
  }
  const { train, dev, test } = current.facts
  return !coveredInFull && covered.size < train + dev + test
}

/**
 * @param table - the original table.
 * @param brief - one recorded selection.
 * @returns rows checked against that selection's file, counts and digests. Use verifiedParts before training.
 */
export function recordedSplit(table: Table, brief: Brief): ReturnType<typeof divide> {
  if (table.digest !== brief.facts.file) {
    throw new TrainingError(`the table changed after version ${String(brief.version)}; call train_brief again`, 'BRIEF_OUTDATED')
  }
  const split = divide(table, brief.draft.data)
  if (PARTS.some(part => brief.facts.digests[part] !== split.facts.digests[part] || brief.facts[part] !== split.facts[part])) {
    throw new TrainingError(`the rows differ from version ${String(brief.version)}; verify the training record`, 'BRIEF_OUTDATED')
  }
  return split
}

/**
 * Divide a new brief while preserving the use of overlapping rows in this record.
 * @param table - current file contents.
 * @param data - proposed selection.
 * @param record - earlier assignments for the same file digest.
 * @returns the split, measured facts and whether any selected rows need a new use decision.
 * @throws {TrainingError} for inconsistent assignments or an unverifiable earlier split.
 */
export function divideForSession(table: Table, data: Draft['data'], record: TrainingRecord) {
  const split = divide(table, data)
  const needsDecision = checkHistory(table, data, split, record)
  return { ...split, needsDecision }
}

/**
 * Rebuild a saved split using training labels alone.
 * @param table - current file contents.
 * @param brief - saved selection and digests.
 * @param record - record whose splits must agree.
 * @returns verified rows and fresh training-only class counts.
 * @throws {TrainingError} if the file, split or assignments no longer match.
 */
export function verifiedParts(table: Table, brief: Brief, record: TrainingRecord): ReturnType<typeof divide> {
  const split = recordedSplit(table, brief)
  checkHistory(table, brief.draft.data, split, record)
  return split
}

/** Newest first; an input that repeats takes the place of its newest row. */
function byTime(rows: readonly { input: string; time: string }[]): (example: Example) => number {
  const order = new Map<string, number>()
  for (const [index, { input }] of rows.toSorted((a, b) => a.time < b.time ? 1 : a.time > b.time ? -1 : 0).entries()) {
    if (!order.has(input)) order.set(input, index / rows.length)
  }
  return ({ input }) => order.get(input) ?? 1
}
