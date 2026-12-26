/** Checks a table before anything is decided about it. */

import { inputText, kept } from './split.ts'
import type { Filter } from './brief.ts'
import type { Row, Table } from './table.ts'

const MOST_VALUES = 12
const MOST_EXAMPLES = 3
const LONGEST_EXAMPLE = 160
const MOST_INSTRUCTIONS = 10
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
  readonly rows: number
  /** Rows the filters left out. */
  readonly filtered: number
  readonly columns: readonly ColumnReport[]
  /** Rows whose text addresses the agent, with that text. It is data, not a request. */
  readonly rows_with_instructions: readonly { readonly row: number; readonly text: string }[]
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

function inspectColumn(name: string, rows: readonly Row[]): ColumnReport {
  const filled = rows.map(row => row.cells[name] ?? '').filter(cell => cell !== '')
  const found = counts(filled)
  const distinct = Object.keys(found).length
  const dates = filled.every(cell => month(cell) !== undefined) ? filled.toSorted() : []
  const personal = Object.fromEntries(Object.entries(PERSONAL)
    .map(([kind, pattern]) => [kind, filled.filter(cell => pattern.test(cell)).length] as const).filter(([, hits]) => hits > 0))
  const few = distinct <= MOST_VALUES && filled.every(cell => cell.length <= LONGEST_EXAMPLE)
  return {
    name, empty: rows.length - filled.length, distinct, longest: filled.reduce((most, cell) => Math.max(most, cell.length), 0),
    ...few ? { values: found } : dates.length > 0 ? {} : { examples: Object.keys(found).slice(0, MOST_EXAMPLES).map(shorten) },
    ...dates.length > 0 ? { dates: { first: dates[0] ?? '', last: dates.at(-1) ?? '' } } : {},
    ...Object.keys(personal).length > 0 ? { personal } : {},
  }
}

function inspectLabels(rows: readonly Row[], columns: readonly ColumnReport[], input: readonly string[], answer: string): Inspection['labels'] {
  const labelled = rows.filter(row => (row.cells[answer] ?? '') !== '' && inputText(row, input) !== '')
  const groups = [...Map.groupBy(labelled, row => inputText(row, input))]
  const conflicts = groups.filter(([, same]) => new Set(same.map(row => row.cells[answer])).size > 1)
  const dated = columns.find(({ dates }) => dates !== undefined)?.name
  const answers = new Set(labelled.map(row => row.cells[answer] ?? ''))
  const months = dated === undefined || answers.size > MOST_VALUES ? undefined : Map.groupBy(labelled, row => month(row.cells[dated] ?? '') ?? '')
  return {
    repeated_inputs: labelled.length - groups.length,
    conflicts: conflicts.length,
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

/**
 * Check a table.
 * @param table - the table.
 * @param options - filters to apply first, and the columns that make up the task when they are known.
 * @returns counts, short examples, and what looks wrong.
 */
export function inspect(table: Table, options: { filters?: readonly Filter[]; input?: readonly string[]; answer?: string }): Inspection {
  const { filters = [], input, answer } = options
  const rows = table.rows.filter(row => kept(row, filters))
  const columns = table.columns.map(name => inspectColumn(name, rows))
  return {
    rows: rows.length, filtered: table.rows.length - rows.length, columns,
    rows_with_instructions: rows.flatMap(({ number, cells }) => {
      const cell = Object.values(cells).find(value => INSTRUCTION.test(value))
      return cell === undefined ? [] : [{ row: number, text: shorten(cell) }]
    }).slice(0, MOST_INSTRUCTIONS),
    ...input === undefined || answer === undefined ? {} : { labels: inspectLabels(rows, columns, input, answer)! },
  }
}
