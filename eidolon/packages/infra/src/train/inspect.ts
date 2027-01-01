/** Describes a table before anything is decided about it. */

import { lstatSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import type { DataLook } from '../shared/training.ts'
import { TrainingError } from './error.ts'
import { sha256 } from './order.ts'
import { readTable, type Row, type Table } from './table.ts'

/** Keeps rows whose cell matches. `from` and `before` compare text, which orders full dates. */
export interface Filter { readonly column: string; readonly op: 'from' | 'before' | 'is' | 'not'; readonly value: string }

const MOST_VALUES = 12
const MOST_EXAMPLES = 3
const MOST_COMMON = 5
/** Rows shown when none were named. */
const FIRST_ROWS = 5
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
/** A calendar day, or a month when the day is absent. Compact dates such as 20260105 count as well. */
const DAY = /^(\d{4})(?:[-/.年](\d{1,2})(?:[-/.月](\d{1,2})(?!\d))?|(\d{2})(\d{2})$)/u
/** Leading zeros mark an identifier, not a quantity. */
const NUMBER = /^[-+]?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)?(?:\.\d+)?(?:e[-+]?\d+)?$/iu
const INSTRUCTION = /忽略.{0,12}(?:指令|要求|规则|提示)|ignore .{0,24}(?:instruction|prompt|rule)s?|(?:system|系统)\s*(?:prompt|提示)/iu

/** What one column holds. */
export interface ColumnReport {
  readonly name: string
  readonly type: 'number' | 'date' | 'text' | 'empty'
  readonly empty: number
  readonly distinct: number
  /** Characters in the longest text. */
  readonly longest?: number
  /** Every value with its count, when there are few. */
  readonly values?: Readonly<Record<string, number>>
  /** The most frequent values, when there are many and some repeat. */
  readonly common?: Readonly<Record<string, number>>
  /** Some values, when there are many. */
  readonly examples?: readonly string[]
  readonly range?: { readonly min: number; readonly median: number; readonly mean: number; readonly max: number }
  /** First and last date. Full dates also count the days that occur and those absent in between. */
  readonly dates?: { readonly first: string; readonly last: string; readonly days?: number; readonly missing_days?: number }
  /** Rows that contain personal information, by kind. */
  readonly personal?: Readonly<Record<string, number>>
}

/** What the table holds and what may be wrong with it. */
export interface Inspection {
  readonly rows: number
  /** Rows the filters left out. */
  readonly filtered: number
  /** Rows equal to an earlier one in every column. */
  readonly duplicate_rows: number
  /** Why the report has counts only. */
  readonly note?: string
  readonly columns: readonly ColumnReport[]
  readonly instruction_count: number
  readonly rows_with_instructions: readonly { readonly row: number; readonly text: string }[]
  /** Requested rows after filtering, by default the first ones. */
  readonly shown?: readonly { readonly row: number; readonly cells: Record<string, string> }[]
  /** Only with another table to compare. */
  readonly shared?: {
    /** Rows whose input also appears in the other table. */
    readonly rows: number
    /** Columns that were compared. */
    readonly columns: readonly string[]
    readonly examples: readonly number[]
  }
  /** Only when input and answer are given. */
  readonly labels?: {
    /** Rows whose input repeats an earlier row. */
    readonly repeated_inputs: number
    /** Inputs that have more than one answer. */
    readonly conflicts: number
    /** Rows whose answer is not the most frequent one for their input. Nothing that sees only the input can answer these rows as recorded. */
    readonly disagreeing_rows: number
    readonly conflict_examples: readonly { readonly input: string; readonly answers: Readonly<Record<string, number>>; readonly rows: readonly number[] }[]
    /** Rows of each month, and the share of each answer in it; a sudden change can mean that the answers were filled in differently. */
    readonly by_month?: Readonly<Record<string, { readonly rows: number; readonly percent: Readonly<Record<string, number>> }>>
  }
}

/** Personal information is counted, never repeated. */
function masked(text: string): string {
  let result = text
  for (const [kind, pattern] of Object.entries(PERSONAL)) result = result.replace(new RegExp(pattern, 'gu'), `[${kind}]`)
  return result
}

function shorten(text: string, limit = LONGEST_EXAMPLE): string {
  const shown = masked(text)
  return shown.length > limit ? `${shown.slice(0, limit)}…` : shown
}

function counts(values: readonly string[]): Record<string, number> {
  const groups = [...Map.groupBy(values, value => value)].map(([value, same]) => [value, same.length] as const)
  return Object.fromEntries(groups.toSorted((a, b) => b[1] - a[1]))
}

function month(cell: string): string | undefined {
  const [, year, number] = MONTH.exec(cell) ?? []
  return year === undefined || number === undefined ? undefined : `${year}-${number.padStart(2, '0')}`
}

/** @returns days since 1970 for a full date, the month's first day without one, or nothing for other text. */
function dayOf(cell: string): { day: number; full: boolean } | undefined {
  const [, year, month, day, compactMonth, compactDay] = DAY.exec(cell) ?? []
  const parts = [Number(year), Number(month ?? compactMonth), Number(day ?? compactDay ?? 1)] as const
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  if (!(parts[0] >= 1900 && parts[0] < 2200) || date.getUTCMonth() !== parts[1] - 1 || date.getUTCDate() !== parts[2]) return
  return { day: date.getTime() / 86_400_000, full: day !== undefined || compactDay !== undefined }
}

function datesOf(cells: readonly string[]): ColumnReport['dates'] {
  const days: { day: number; full: boolean }[] = []
  let [first, last] = [cells[0]!, cells[0]!]
  let [from, to] = [Infinity, -Infinity]
  for (const cell of cells) {
    const found = dayOf(cell)
    if (!found) return
    days.push(found)
    if (found.day < from) [from, first] = [found.day, cell]
    if (found.day > to) [to, last] = [found.day, cell]
  }
  const present = new Set(days.map(row => row.day)).size
  return { first, last, ...days.every(row => row.full) && { days: present, missing_days: to - from + 1 - present } }
}

function rangeOf(cells: readonly string[]): ColumnReport['range'] {
  if (!cells.every(cell => /\d/u.test(cell) && NUMBER.test(cell))) return
  const values = cells.map(cell => Number(cell.replaceAll(',', ''))).toSorted((a, b) => a - b)
  if (!values.every(Number.isFinite)) return
  const middle = values.length >> 1
  const rounded = (value: number) => Number(value.toPrecision(6))
  return {
    min: values[0]!, median: rounded(values.length % 2 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2),
    mean: rounded(values.reduce((total, value) => total + value, 0) / values.length), max: values.at(-1)!,
  }
}

function inspectColumn(name: string, rows: readonly Row[], preview: boolean): ColumnReport {
  const filled = rows.map(row => row.cells[name] ?? '').filter(cell => cell !== '')
  const found = counts(filled)
  const distinct = Object.keys(found).length
  const personal = Object.fromEntries(Object.entries(PERSONAL)
    .map(([kind, pattern]) => [kind, filled.filter(cell => pattern.test(cell)).length] as const).filter(([, hits]) => hits > 0))
  const dates = filled.length ? datesOf(filled) : undefined
  const range = filled.length && !dates ? rangeOf(filled) : undefined
  const type: ColumnReport['type'] = !filled.length ? 'empty' : dates ? 'date' : range ? 'number' : 'text'
  const summary = {
    name, type, empty: rows.length - filled.length, distinct,
    ...type === 'text' && { longest: filled.reduce((most, cell) => Math.max(most, cell.length), 0) },
    ...Object.keys(personal).length > 0 && { personal },
  }
  if (!preview || !filled.length) return summary
  const some = () => Object.keys(found).slice(0, MOST_EXAMPLES).map(cell => shorten(cell))
  // A phone or identity number can look like a quantity, and its extremes would repeat it.
  if (summary.personal) return { ...summary, examples: some() }
  if (dates) return { ...summary, dates }
  const values = distinct <= MOST_VALUES && filled.every(cell => cell.length <= LONGEST_EXAMPLE) ? { values: found } : undefined
  if (range) return { ...summary, range, ...values }
  if (values) return { ...summary, ...values }
  const repeated = Object.entries(found).filter(([cell, count]) => count > 1 && cell.length <= LONGEST_EXAMPLE).slice(0, MOST_COMMON)
  return { ...summary, ...repeated.length ? { common: Object.fromEntries(repeated) } : { examples: some() } }
}

function inspectLabels(rows: readonly Row[], columns: readonly ColumnReport[], input: readonly string[], answer: string, preview: boolean): NonNullable<Inspection['labels']> {
  const labelled = rows.filter(row => (row.cells[answer] ?? '') !== '' && inputText(row, input) !== '')
  const groups = [...Map.groupBy(labelled, row => inputText(row, input))]
  const conflicts = groups.filter(([, same]) => new Set(same.map(row => row.cells[answer])).size > 1)
  const usual = (same: readonly Row[]) => [...Map.groupBy(same, row => row.cells[answer]).values()].reduce((most, { length }) => Math.max(most, length), 0)
  const summary = {
    repeated_inputs: labelled.length - groups.length, conflicts: conflicts.length,
    disagreeing_rows: conflicts.reduce((total, [, same]) => total + same.length - usual(same), 0),
  }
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

function show(rows: readonly Row[], requested: readonly number[] | undefined): NonNullable<Inspection['shown']> {
  const visible = ({ number, cells }: Row, limit?: number) => ({
    row: number, cells: Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, shorten(cell, limit)])),
  })
  if (!requested) return rows.slice(0, FIRST_ROWS).map(row => visible(row))
  const byNumber = new Map(rows.map(row => [row.number, row]))
  return requested.slice(0, MOST_SHOWN_ROWS).flatMap((number) => {
    const row = byNumber.get(number)
    return row === undefined ? [] : [visible(row, LONGEST_CELL)]
  })
}

const OUTSIDE = 'Only counts are shown for a linked file or one outside the working directory. Do not copy it or read it another way. Ask the user to add it to the workspace if its rows may be read.'

/** @returns whether the file is a regular one below the working directory, whose rows the agent may see. */
function readable(path: string, folder: string): boolean {
  const info = lstatSync(path)
  return info.isFile() && info.nlink === 1 && realpathSync.native(path).startsWith(realpathSync.native(folder) + sep)
}

function kept({ cells }: Row, filters: readonly Filter[]): boolean {
  return filters.every(({ column, op, value }) => {
    const cell = cells[column] ?? ''
    switch (op) {
      case 'is': return cell === value
      case 'not': return cell !== value
      case 'from': return cell !== '' && cell >= value
      case 'before': return cell !== '' && cell < value
    }
  })
}

/** @returns the text that a model would read. A single column is used without its name. */
function inputText({ cells }: Row, input: readonly string[]): string {
  const [only] = input
  if (input.length === 1 && only !== undefined) return cells[only] ?? ''
  return input.filter(column => (cells[column] ?? '') !== '').map(column => `${column}: ${cells[column] ?? ''}`).join('\n')
}

/** Counts rows that also occur in another table, such as test questions that were used for training. */
function sharedRows(rows: readonly Row[], { columns, rows: others }: Table, wanted: readonly string[]): NonNullable<Inspection['shared']> {
  const compared = wanted.filter(name => columns.includes(name))
  if (!compared.length) invalid('The two tables share no column to compare. Name the columns with the text in input, or give both tables the same column names.')
  const text = (row: Row) => inputText(row, compared).replace(/\s+/gu, ' ').trim().toLowerCase()
  const known = new Set(others.map(text))
  const found = rows.filter(row => text(row) !== '' && known.has(text(row)))
  return { rows: found.length, columns: compared, examples: found.slice(0, MOST_EXAMPLES).map(({ number }) => number) }
}

/** What to look at. */
export interface InspectRequest {
  readonly file: string
  readonly filters?: readonly Filter[]
  /** Columns a model would read. */
  readonly input?: readonly string[]
  /** Column with the right answer. */
  readonly answer?: string
  /** Another table whose rows should not appear in this one. */
  readonly against?: string
  /** Row numbers to show instead of the first ones. */
  readonly rows?: readonly number[]
}

function invalid(message: string): never { throw new TrainingError(message, 'TRIAL_INVALID') }

/**
 * @param folder - working directory of the conversation.
 * @param request - the table and what to check.
 * @returns the report and its counts for the record. A linked file or one outside the directory gives counts only.
 * @throws {TrainingError} on an unreadable table and unknown columns.
 */
export function inspect(folder: string, request: InspectRequest): { report: Inspection; look: Omit<DataLook, 'at'> } {
  const { file, filters = [], input, answer, against } = request
  const path = resolve(folder, file)
  const table = readTable(path)
  const other = against === undefined ? undefined : readTable(resolve(folder, against))
  const preview = readable(path, folder)
  const named = [...input ?? [], ...filters.map(filter => filter.column), ...answer === undefined ? [] : [answer]]
  const unknown = named.filter(name => !table.columns.includes(name))
  if (unknown.length) invalid(`There is no column ${unknown.map(name => JSON.stringify(name)).join(', ')}. The columns are ${table.columns.map(name => JSON.stringify(name)).join(', ')}.`)
  if (input && (!input.length || new Set(input).size < input.length || (answer !== undefined && input.includes(answer)))) {
    invalid('Name each input column once and leave the answer out of input.')
  }
  const rows = table.rows.filter(row => kept(row, filters))
  const columns = table.columns.map(name => inspectColumn(name, rows, preview))
  const suspects = rows.flatMap(({ number, cells }) => {
    const text = Object.values(cells).find(value => INSTRUCTION.test(value))
    return text === undefined ? [] : [{ row: number, text: shorten(text) }]
  })
  const unique = new Set(rows.map(row => JSON.stringify(table.columns.map(name => row.cells[name] ?? '')))).size
  const shared = other && sharedRows(rows, other, input ?? table.columns.filter(name => name !== answer))
  const labels = input && answer !== undefined ? inspectLabels(rows, columns, input, answer, preview) : undefined
  const report: Inspection = {
    rows: rows.length, filtered: table.rows.length - rows.length, duplicate_rows: rows.length - unique, ...!preview && { note: OUTSIDE }, columns,
    instruction_count: suspects.length, rows_with_instructions: preview ? suspects.slice(0, MOST_INSTRUCTIONS) : [],
    ...preview && { shown: show(rows, request.rows) }, ...shared && { shared }, ...labels && { labels },
  }
  const place = relative(folder, path).split(sep).join('/')
  // Folders outside the working directory can name the user or a customer.
  const name = place.startsWith('../') || isAbsolute(place) ? basename(path) : place
  const scope = sha256(JSON.stringify([place, input ?? [], answer ?? '', against ?? '', filters.map(({ column, op, value }) => [column, op, value].join('\n')).sort()]))
  return { report, look: {
    scope, file: name.replace(/[\p{Cc}\p{Cf}]/gu, '_').trim() || '_', digest: table.digest, filters: filters.length,
    measurements: [
      { name: 'rows', value: report.rows }, { name: 'columns', value: columns.length },
      { name: 'emptyCells', value: columns.reduce((total, column) => total + column.empty, 0) },
      { name: 'filtered', value: report.filtered }, { name: 'instructionRows', value: report.instruction_count },
      ...labels ? [{ name: 'repeatedInputs', value: labels.repeated_inputs }, { name: 'conflicts', value: labels.conflicts }] : [],
      ...shared ? [{ name: 'sharedRows', value: shared.rows }] : [],
    ],
  } }
}
