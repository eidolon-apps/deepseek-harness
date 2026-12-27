/** Keep held-out examples out of reports even when only the requested columns are copied. */

import { isAbsolute, resolve, sep } from 'node:path'
import type { Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import type { WorkItem } from './plan.ts'
import { readLocalBytes, type Project } from './record.ts'
import { recordedSplit } from './split.ts'
import { parseTable, type Row, type Table } from './table.ts'

function rowKey(row: Row, columns: readonly string[]): string {
  return JSON.stringify(columns.map(name => row.cells[name] ?? ''))
}

interface Projection {
  readonly table: Table
  readonly columns: readonly string[]
  readonly original: boolean
}

function projections(reports: readonly Table[], item: WorkItem, brief: Brief): Projection[] {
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

function checkOverlap(project: Project, source: Table, brief: Brief, candidates: readonly Projection[]) {
  const { parts } = recordedSplit(source, brief, project)
  const { input, answer } = brief.draft.data
  const columns = [...input, answer]
  const reserved = new Set<string>()
  for (const rows of [parts.dev, parts.test]) {
    for (const { id } of rows) reserved.add(rowKey(source.rows[id - 1]!, columns))
  }
  for (const candidate of candidates) {
    if (candidate.table.rows.some(row => reserved.has(rowKey(row, candidate.columns)))) {
      throw new TrainingError('This table includes reserved evaluation rows. Supply independent report files.', 'DATA_UNREADABLE')
    }
  }
}

function originalTable(project: Project, file: string, home: string, maxBytes: number): Table {
  const path = resolve(project.folder, file)
  if (isAbsolute(file) || !path.startsWith(project.folder + sep) || path.startsWith(resolve(home) + sep)) {
    throw new TrainingError('The original table must be local to the project.', 'DATA_UNREADABLE')
  }
  return parseTable(path, readLocalBytes(path, maxBytes))
}

/**
 * @param project - project whose earlier evaluation splits are reserved.
 * @param item - explicit input and reference roles can identify renamed columns.
 * @param reports - tables parsed from the exact bytes of the outgoing order.
 * @param limits - private directory and size limit for each local source read.
 * @throws {TrainingError} for a shared example or an unverifiable original selection with matching fields.
 */
export function verifyReportRows(
  project: Project, item: WorkItem, reports: readonly Table[], limits: { home: string; maxReportBytes: number },
): void {
  const selections = project.briefs.filter(brief => brief.facts.dev + brief.facts.test > 0)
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
        try { source = originalTable(project, file, limits.home, limits.maxReportBytes) }
        catch (cause) { failure = { cause } }
      }
      if (source?.digest === brief.facts.file) {
        checkOverlap(project, source, brief, candidates)
      } else if (candidates.some(candidate => candidate.original)) {
        throw new TrainingError('Cannot verify reserved rows. Restore the original local training table before reporting on these columns.', 'DATA_UNREADABLE', failure)
      }
    }
  }
}
