/** Keep held-out examples out of reports even when only the requested columns are copied. */

import { isAbsolute, resolve, sep } from 'node:path'
import type { EidolonWorkItem } from '../shared/training.ts'
import type { Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import type { WorkItem } from './plan.ts'
import { readLocalBytes, type TrainingRecord } from './record.ts'
import { recordedSplit } from './split.ts'
import { parseTable, type Row, type Table } from './table.ts'

function rowKey(row: Row, columns: readonly string[]): string {
  return JSON.stringify(columns.map(name => row.cells[name] ?? ''))
}

type InputTable = Table & { readonly fileIndex: number }
interface Projection {
  readonly table: InputTable
  readonly columns: readonly string[]
  readonly original: boolean
}

function projections(reports: readonly InputTable[], item: WorkItem, brief: Brief): Projection[] {
  const { input, answer } = brief.draft.data
  const original = [...input, answer]
  const renamed = item.answer !== answer || item.input.some(name => !input.includes(name))
  const candidates: Projection[] = []
  for (const table of reports) {
    const has = (name: string) => table.columns.includes(name)
    if (original.every(has)) candidates.push({ table, columns: original, original: true })
    if (renamed && item.answer && item.input.length === input.length && has(item.answer) && item.input.every(has)) {
      candidates.push({ table, columns: [...item.input, item.answer], original: false })
    }
  }
  return candidates
}

function overlap(source: Table, brief: Brief, candidates: readonly Projection[]) {
  const { parts } = recordedSplit(source, brief)
  const { input, answer } = brief.draft.data
  const columns = [...input, answer]
  const reserved = new Set<string>()
  for (const rows of [parts.dev, parts.test]) {
    for (const { id } of rows) reserved.add(rowKey(source.rows[id - 1]!, columns))
  }
  return candidates.find(candidate => candidate.table.rows.some(row => reserved.has(rowKey(row, candidate.columns))))
}

function originalTable(record: TrainingRecord, file: string, home: string, maxBytes: number): Table {
  const path = resolve(record.folder, file)
  if (isAbsolute(file) || !path.startsWith(record.folder + sep) || path.startsWith(resolve(home) + sep)) {
    throw new TrainingError('The original table must be local to the record.', 'DATA_UNREADABLE')
  }
  return parseTable(path, readLocalBytes(path, maxBytes))
}

/**
 * @param record - record whose earlier evaluation splits are reserved.
 * @param item - explicit input and reference roles can identify renamed columns.
 * @param files - ordered inputs read for this request, including the program and data.
 * @param limits - private directory and size limit for each local source read.
 * @returns the first input blocked by a protected split, or undefined. A read error stays local.
 */
export function verifyReportRows(
  record: TrainingRecord, item: WorkItem,
  files: readonly { file: string; digest: string; bytes: Buffer; table: boolean }[],
  limits: { home: string; maxReportBytes: number },
): { block: NonNullable<EidolonWorkItem['inputBlock']>; failure?: ErrorOptions | undefined } | undefined {
  const briefs = record.briefs
  if (!briefs.length) return
  const held = new Set(briefs.map(brief => brief.facts.file))
  const fileIndex = files.findIndex(file => held.has(file.digest))
  if (fileIndex >= 0) return { block: { reason: 'reserved', fileIndex } }
  const reports: InputTable[] = []
  for (const [index, file] of files.entries()) {
    if (file.table) reports.push({ ...parseTable(file.file, file.bytes), fileIndex: index })
  }
  if (!reports.length) return
  const selections = briefs.filter(brief => brief.facts.dev + brief.facts.test > 0)
  for (const [file, versions] of Map.groupBy(selections, brief => brief.draft.data.file)) {
    const checked = new Set<string>()
    let source: Table | undefined
    let failure: ErrorOptions | undefined
    for (const brief of versions) {
      const key = JSON.stringify([brief.facts.file, brief.draft.data, brief.facts.digests])
      if (checked.has(key)) continue
      checked.add(key)
      const candidates = projections(reports, item, brief)
      if (!candidates.length) continue
      if (!source && !failure) {
        try { source = originalTable(record, file, limits.home, limits.maxReportBytes) }
        catch (cause) { failure = { cause } }
      }
      if (source?.digest === brief.facts.file) {
        const match = overlap(source, brief, candidates)
        if (match) return { block: { reason: 'reserved', fileIndex: match.table.fileIndex } }
      } else {
        const match = candidates.find(candidate => candidate.original)
        if (match) return { block: { reason: 'unverified', fileIndex: match.table.fileIndex }, failure }
      }
    }
  }
}
