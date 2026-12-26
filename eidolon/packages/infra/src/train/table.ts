/** Reads the user's table: CSV, TSV, or JSON records, with every value as text. */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { parse } from 'csv-parse/sync'
import { TrainingError } from './error.ts'

/** One record. */
export interface Row {
  /** Position in the file, counted from 1 without the header line. */
  readonly number: number
  readonly cells: Readonly<Record<string, string>>
}

/** A file as read once. */
export interface Table {
  readonly columns: readonly string[]
  readonly rows: readonly Row[]
  /** SHA-256 of the file's bytes. */
  readonly digest: string
}

/**
 * Read a table.
 * @param path - absolute path of a `.csv`, `.tsv`, `.json`, or `.jsonl` file.
 * @returns its columns and rows; empty lines are skipped.
 * @throws {TrainingError} for a missing file, another file type, or content that does not parse.
 */
export function readTable(path: string): Table {
  let bytes: Buffer
  try { bytes = readFileSync(path) } catch (error) {
    throw new TrainingError(`cannot read ${path}`, 'DATA_UNREADABLE', { cause: error })
  }
  return parseTable(path, bytes)
}

/**
 * Parse a single verified read, including tables encoded by Excel on Chinese Windows.
 * @param path - file name used to select the format.
 * @param bytes - contents of the file.
 * @returns the parsed rows and a digest of those same bytes.
 * @throws {TrainingError} for an unsupported or invalid table.
 */
export function parseTable(path: string, bytes: Buffer): Table {
  const type = extname(path).toLowerCase()
  const text = decode(bytes)
  let records: Record<string, string>[]
  try {
    if (type === '.csv' || type === '.tsv') records = delimited(text, type === '.tsv' ? '\t' : undefined)
    else if (type === '.jsonl') records = text.split('\n').filter(line => line.trim() !== '').map(line => flat(JSON.parse(line)))
    else if (type === '.json') {
      const values: unknown = JSON.parse(text)
      if (!Array.isArray(values)) throw new TrainingError('a JSON table must be an array of records', 'DATA_UNREADABLE')
      records = values.map(flat)
    } else throw new TrainingError(`${type || 'this file type'} is not supported; convert the table to CSV or JSONL first`, 'DATA_UNREADABLE')
  } catch (error) {
    if (error instanceof TrainingError) throw error
    // Parser messages can quote cells from rows whose purpose is still unknown.
    throw new TrainingError(`${path} is not a valid table. Check the file format and delimiters.`, 'DATA_UNREADABLE', { cause: error })
  }
  if (records.length === 0) throw new TrainingError(`${path} has no rows`, 'DATA_UNREADABLE')
  return {
    columns: [...new Set(records.flatMap(record => Object.keys(record)))],
    rows: records.map((cells, index) => ({ number: index + 1, cells })),
    digest: createHash('sha256').update(bytes).digest('hex'),
  }
}

/** UTF-8, or GB18030, which Excel writes on Chinese Windows. */
function decode(bytes: Buffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch (_notUtf8) {
    return new TextDecoder('gb18030').decode(bytes)
  }
}

function delimited(text: string, delimiter: string | undefined): Record<string, string>[] {
  const header = text.slice(0, text.search(/\r?\n|$/u))
  const semicolons = !header.includes(',') && header.includes(';')
  return parse(text, {
    bom: true, columns: true, skip_empty_lines: true, trim: true, delimiter: delimiter ?? (semicolons ? ';' : ','),
  })
}

function flat(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TrainingError('every record must be an object', 'DATA_UNREADABLE')
  return Object.fromEntries(Object.entries(value).map(([key, cell]) =>
    [key, cell === null || cell === undefined ? '' : typeof cell === 'object' ? JSON.stringify(cell) : String(cell).trim()]))
}
