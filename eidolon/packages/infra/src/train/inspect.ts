/** Checks a table before anything is decided about it. */

import { basename, relative, resolve } from 'node:path'
import { observe } from './observation.ts'
import type { ResearchObservation } from '../shared/training.ts'
import { TrainingError } from './error.ts'
import { inputText, kept, verifiedParts } from './split.ts'
import type { Filter } from './brief.ts'
import type { TrainingRecord } from './record.ts'
import type { Row, Table } from './table.ts'

const MOST_VALUES = 12
const MOST_EXAMPLES = 3
const LONGEST_EXAMPLE = 160
const MOST_INSTRUCTIONS = 10
const MOST_SHOWN_ROWS = 10
const LONGEST_CELL = 2000
const MONTH = /^(\d{4})[-/.年](\d{1,2})/u
/** Counted, never shown. */
const PERSONAL = {
  phone: /(?<!\d)1[3-9]\d{9}(?!\d)/u,
  id_card: /(?<!\d)\d{17}[\dXx](?!\d)/u,
  email: /[\w.+-]+@[\w-]+\.[\w.]+/u,
}
const INSTRUCTION = /忽略.{0,12}(?:指令|要求|规则|提示)|ignore .{0,24}(?:instruction|prompt|rule)s?|(?:system|系统)\s*(?:prompt|提示)/iu

/** What one column holds. */
export interface ColumnReport {
  readonly name: string
  readonly empty: number
  readonly distinct: number
  readonly longest: number
  /** Every value with its count, when there are few. */
  readonly values?: Readonly<Record<string, number>>
  /** Some values, when there are many. */
  readonly examples?: readonly string[]
  /** First and last date of a date column. */
  readonly dates?: { readonly first: string; readonly last: string }
  /** Rows that contain personal information, by kind. */
  readonly personal?: Readonly<Record<string, number>>
}

/** What the table holds and what may be wrong with it. */
export interface Inspection {
  /** Only training reports can include cell contents. */
  readonly on: 'source' | 'training'
  /** Version that selected the training rows, absent for source statistics. */
  readonly version?: number
  readonly rows: number
  /** Rows the filters left out. */
  readonly filtered: number
  readonly columns: readonly ColumnReport[]
  readonly instruction_count: number
  /** Examples from the training split only. */
  readonly rows_with_instructions: readonly { readonly row: number; readonly text: string }[]
  /** Requested training rows after filtering, empty when there is no matching split. */
  readonly shown?: readonly { readonly row: number; readonly cells: Record<string, string> }[]
  /** Only when input and answer are given. */
  readonly labels?: {
    /** Rows whose input repeats an earlier row. */
    readonly repeated_inputs: number
    /** Inputs that have more than one answer. */
    readonly conflicts: number
    readonly conflict_examples: readonly { readonly input: string; readonly answers: Readonly<Record<string, number>>; readonly rows: readonly number[] }[]
    /** Rows of each month, and the share of each answer in it; a sudden change can mean that the answers were filled in differently. */
    readonly by_month?: Readonly<Record<string, { readonly rows: number; readonly percent: Readonly<Record<string, number>> }>>
  }
}

const shorten = (text: string) => text.length > LONGEST_EXAMPLE ? `${text.slice(0, LONGEST_EXAMPLE)}…` : text

function counts(values: readonly string[]): Record<string, number> {
  const groups = [...Map.groupBy(values, value => value)].map(([value, same]) => [value, same.length] as const)
  return Object.fromEntries(groups.toSorted((a, b) => b[1] - a[1]))
}

function month(cell: string): string | undefined {
  const [, year, number] = MONTH.exec(cell) ?? []
  return year === undefined || number === undefined ? undefined : `${year}-${number.padStart(2, '0')}`
}

/**
 * Find the month of each row.
 * @param table - the table.
 * @returns reads the month from the first column that holds dates only; undefined when the table has none.
 */
export function monthOf(table: Table): ((row: Row) => string | undefined) | undefined {
  const column = table.columns.find((name) => {
    const filled = table.rows.map(row => row.cells[name] ?? '').filter(cell => cell !== '')
    return filled.length > 0 && filled.every(cell => month(cell) !== undefined)
  })
  return column === undefined ? undefined : row => month(row.cells[column] ?? '')
}

function inspectColumn(name: string, rows: readonly Row[], preview: boolean): ColumnReport {
  const filled = rows.map(row => row.cells[name] ?? '').filter(cell => cell !== '')
  const found = counts(filled)
  const distinct = Object.keys(found).length
  const personal = Object.fromEntries(Object.entries(PERSONAL)
    .map(([kind, pattern]) => [kind, filled.filter(cell => pattern.test(cell)).length] as const).filter(([, hits]) => hits > 0))
  const summary = {
    name, empty: rows.length - filled.length, distinct, longest: filled.reduce((most, cell) => Math.max(most, cell.length), 0),
    ...Object.keys(personal).length > 0 ? { personal } : {},
  }
  if (!preview) return summary
  if (filled.length > 0 && filled.every(cell => month(cell) !== undefined)) {
    const dates = filled.toSorted()
    return { ...summary, dates: { first: dates[0]!, last: dates.at(-1)! } }
  }
  if (distinct <= MOST_VALUES && filled.every(cell => cell.length <= LONGEST_EXAMPLE)) return { ...summary, values: found }
  return { ...summary, examples: Object.keys(found).slice(0, MOST_EXAMPLES).map(shorten) }
}

function inspectLabels(rows: readonly Row[], columns: readonly ColumnReport[], input: readonly string[], answer: string, preview: boolean): NonNullable<Inspection['labels']> {
  const labelled = rows.filter(row => (row.cells[answer] ?? '') !== '' && inputText(row, input) !== '')
  const groups = [...Map.groupBy(labelled, row => inputText(row, input))]
  const conflicts = groups.filter(([, same]) => new Set(same.map(row => row.cells[answer])).size > 1)
  const summary = { repeated_inputs: labelled.length - groups.length, conflicts: conflicts.length }
  if (!preview) return { ...summary, conflict_examples: [] }
  const dated = columns.find(({ dates }) => dates !== undefined)?.name
  const answers = new Set(labelled.map(row => row.cells[answer] ?? ''))
  const months = dated === undefined || answers.size > MOST_VALUES ? undefined : Map.groupBy(labelled, row => month(row.cells[dated] ?? '') ?? '')
  return {
    ...summary,
    conflict_examples: conflicts.slice(0, MOST_EXAMPLES).map(([text, same]) => ({
      input: shorten(text), answers: counts(same.map(row => row.cells[answer] ?? '')), rows: same.slice(0, 5).map(({ number }) => number),
    })),
    ...months === undefined ? {} : {
      by_month: Object.fromEntries([...months].toSorted(([a], [b]) => a < b ? -1 : 1).slice(-24).map(([key, same]) => [
        key, {
          rows: same.length,
          percent: Object.fromEntries(Object.entries(counts(same.map(row => row.cells[answer] ?? ''))).map(([value, hits]) => [value, Math.round(100 * hits / same.length)])),
        },
      ])),
    },
  }
}

function show(rows: readonly Row[], requested: readonly number[]): NonNullable<Inspection['shown']> {
  const byNumber = new Map(rows.map(row => [row.number, row]))
  return requested.slice(0, MOST_SHOWN_ROWS).flatMap((number) => {
    const row = byNumber.get(number)
    if (row === undefined) return []
    const cells = Object.fromEntries(Object.entries(row.cells).map(([key, cell]) => [key, cell.slice(0, LONGEST_CELL)]))
    return [{ row: number, cells }]
  })
}

/**
 * Check a table.
 * @param table - the table.
 * @param options - optional filters, proposed columns and requested row numbers. None can change the recorded split.
 * @param record - the current record, absent before the first brief.
 * @returns anonymous counts before a matching brief, otherwise a report limited to its training rows.
 */
export function inspect(
  table: Table, options: { filters?: readonly Filter[]; input?: readonly string[]; answer?: string; rows?: readonly number[] },
  record?: TrainingRecord,
): Inspection {
  const brief = record?.brief
  let source = table.rows
  let version: number | undefined
  if (record !== undefined && brief?.facts.file === table.digest) {
    const { train } = verifiedParts(table, brief, record).parts
    source = train.map(({ id }) => table.rows[id - 1]!)
    version = brief.version
  }
  const preview = version !== undefined
  const { filters = [], input, answer } = options
  const requested = [...(input ?? []), ...filters.map(filter => filter.column)]
  if (answer !== undefined) requested.push(answer)
  if (requested.some(name => !table.columns.includes(name)) || (input && (!input.length || new Set(input).size !== input.length || (answer !== undefined && input.includes(answer))))) {
    throw new TrainingError('Check the column names. Use distinct inputs and a separate answer. Omit them to inspect the available columns.', 'BRIEF_INVALID')
  }
  const rows = source.filter(row => kept(row, filters))
  const columns = table.columns.map(name => inspectColumn(name, rows, preview))
  const instructions: { row: number; text: string }[] = []
  let count = 0
  for (const { number, cells } of rows) {
    const cell = Object.values(cells).find(value => INSTRUCTION.test(value))
    if (cell === undefined) continue
    count++
    if (preview && instructions.length < MOST_INSTRUCTIONS) instructions.push({ row: number, text: shorten(cell) })
  }
  return {
    on: preview ? 'training' : 'source',
    ...version === undefined ? {} : { version },
    rows: rows.length, filtered: source.length - rows.length, columns,
    instruction_count: count, rows_with_instructions: instructions,
    ...options.rows === undefined ? {} : { shown: show(preview ? rows : [], options.rows) },
    ...input === undefined || answer === undefined ? {} : { labels: inspectLabels(rows, columns, input, answer, preview) },
  }
}

/**
 * @param record - authorized Session publication.
 * @param folder - workspace used for the table read.
 * @param args - selectors for this check. Preview row requests have no effect on source counts.
 * @param digest - digest of the same bytes used to compute the report.
 * @param report - statistics for the whole source or the verified training split.
 * @returns the immutable aggregate check. Paging through previews does not advance the record.
 */
export async function saveInspection(
  record: TrainingRecord, folder: string, args: Parameters<typeof inspect>[1] & { file: string }, digest: string, report: Inspection,
): Promise<ResearchObservation> {
  const path = resolve(folder, args.file)
  const filters = args.filters?.map(({ column, op, value }) => JSON.stringify([column, op, value])).sort() ?? []
  let inspection: ResearchObservation['inspection'] = { on: 'source', filters: filters.length }
  if (report.on === 'training') {
    const brief = record.brief
    if (!brief || brief.version !== report.version || brief.facts.file !== digest) {
      throw new TrainingError('The training split changed. Inspect the table again.', 'BRIEF_OUTDATED')
    }
    inspection = { on: 'training', filters: filters.length, briefVersion: brief.version, trainingDigest: brief.facts.digests.train }
  }
  const measurements = [
    { name: 'rows', value: report.rows }, { name: 'columns', value: report.columns.length },
    { name: 'emptyCells', value: report.columns.reduce((total, column) => total + column.empty, 0) },
    { name: 'filtered', value: report.filtered }, { name: 'instructionRows', value: report.instruction_count },
  ]
  if (report.labels) measurements.push(
    { name: 'repeatedInputs', value: report.labels.repeated_inputs }, { name: 'conflicts', value: report.labels.conflicts },
  )
  return observe(record, ['train_inspect', relative(folder, path), args.input ?? [], args.answer, filters], {
    title: basename(path).replace(/[\\:\p{Cc}\p{Cf}]/gu, '_').trim() || '_', digest, inspection, measurements,
  })
}
