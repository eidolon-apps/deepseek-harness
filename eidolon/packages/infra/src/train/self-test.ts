/** Link self-test previews to orders created by this Host, independent of editable project records. */

import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { z } from 'zod'
import type { Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import { readLocalBytes, readLocalFile, type Project, type Run } from './record.ts'

/**
 * Bind the Host's local order to the approved brief and split in the original directory.
 * @param project - the project that started the run.
 * @param brief - the approved version.
 * @param runId - project-local run number.
 * @returns the local fingerprint. It never goes to training code.
 */
export function localBinding(project: Project, brief: Brief, runId: string): string {
  const { version, standardVersion, draft, facts } = brief
  const fields = [project.viewId, runId, version, standardVersion, draft, facts.file, facts.code, facts.digests]
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex')
}

function damaged(): never {
  throw new TrainingError('The local order, data or result does not match this run', 'RECORD_DAMAGED')
}

/**
 * Verify the Host's order before following a data path recorded in the repository.
 * @param project - the Session's local project.
 * @param brief - the version used by the selected run.
 * @param run - a completed run with saved scores.
 * @param orderPath - order in this Host's training home.
 * @param maxBytes - per-file workspace limit.
 * @returns the original table bytes and the saved result, read once through verified descriptors.
 * @throws {TrainingError} for unbound, changed, linked or oversized artifacts.
 */
export function validateLocalSelfTest(
  project: Project, brief: Brief, run: Run, orderPath: string, maxBytes: number,
): { table: Buffer; result: string } {
  if (!/^run-[1-9]\d*$/u.test(run.id) || run.version !== brief.version || run.end?.status !== 'done' || !run.end.result) damaged()
  const home = realpathSync.native(dirname(dirname(orderPath)))
  const order = join(home, project.id, run.id + '.json')
  if (realpathSync.native(orderPath) !== order) damaged()
  const saved = z.object({ run: z.string(), local: z.string() }).parse(JSON.parse(readLocalFile(order, maxBytes)))
  if (saved.run !== run.id || saved.local !== localBinding(project, brief, run.id)) damaged()

  const { file } = brief.draft.data
  const table = resolve(project.folder, file)
  if (isAbsolute(file) || !table.startsWith(project.folder + sep) || table.startsWith(home + sep)) damaged()
  return {
    table: readLocalBytes(table, maxBytes),
    result: readLocalFile(join(home, project.id, run.id + '.result.json'), maxBytes),
  }
}
