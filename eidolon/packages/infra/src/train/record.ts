/** The project's record: every version of the brief and every run, kept in the project folder. */

import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { EidolonTrainingProjectId } from '../shared/training.ts'
import { baselineSchema, type Baseline } from './baseline.ts'
import { briefSchema, type Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import { workEntries, workHistory, type WorkHistory } from './plan.ts'

const at = z.iso.datetime()
const score = { name: z.string(), value: z.number().nullable(), errors: z.number(), of: z.number() }
const verdict = z.enum(['met', 'missed', 'unclear'])
const report = z.object({
  rows: z.number(), main: z.object(score), verdict,
  limits: z.array(z.object({ ...score, max: z.number(), verdict, needed: z.number().optional() })),
})
const result = z.object({
  /** Rows no training code saw; decides whether the standard is met. */
  acceptance: report,
  self_test: report,
  /** What is used today on the acceptance rows. */
  baseline_on_acceptance: report.optional(),
  /** Counts the runs judged on the same acceptance rows, this one included. */
  acceptance_use: z.number(),
  /** Rows under this confidence go to a person. */
  hand_over_below: z.number().optional(),
  /** Volume and folder that hold the model on Eidolon Infra. */
  model: z.object({ volume: z.string(), path: z.string() }),
})
/** Scores and location of a trained model. */
export type RunResult = z.infer<typeof result>

const entry = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), at, id: z.uuid() }),
  ...workEntries,
  z.object({ kind: z.literal('brief'), at, brief: briefSchema }),
  z.object({ kind: z.literal('baseline'), at, baseline: baselineSchema }),
  // Written before the submission, so that a crash in between never leads to a second one.
  z.object({ kind: z.literal('run'), at, id: z.string(), version: z.number(), minutes: z.number(), gpus: z.number(), memory_gib: z.number() }),
  z.object({ kind: z.literal('submitted'), at, id: z.string() }),
  z.object({
    kind: z.literal('end'), at, id: z.string(), status: z.enum(['done', 'failed', 'stopped']), seconds: z.number().optional(),
    error: z.string().optional(), result: result.optional(),
  }),
])
type Entry = z.infer<typeof entry>
type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type WorkEntry = z.infer<typeof workEntries[number]>
const isWork = (event: Entry): event is WorkEntry =>
  event.kind === 'plan' || event.kind === 'standard' || event.kind === 'report' || event.kind === 'report-end'

/** One training run with everything recorded about it. */
export interface Run {
  readonly id: string
  readonly version: number
  readonly minutes: number
  readonly gpus: number
  readonly memory_gib: number
  readonly created: string
  readonly submitted: boolean
  readonly end?: Extract<Entry, { kind: 'end' }> | undefined
}

/** Folder of the record inside the project folder. */
export const RECORD_FOLDER = '.eidolon'
const FILE = 'project.jsonl'

/**
 * Read a bounded regular file for the training workspace.
 * @param path - a file in its canonical authorized folder.
 * @param maxBytes - maximum size to read.
 * @returns bytes from the verified file descriptor, retaining the source encoding.
 * @throws {TrainingError} on linked, non-regular, oversized or changing files.
 */
export function readLocalBytes(path: string, maxBytes: number): Buffer {
  const directory = dirname(path)
  if (!lstatSync(directory).isDirectory() || realpathSync.native(directory) !== directory || !lstatSync(path).isFile()) {
    throw new TrainingError('The training record is not a local file', 'RECORD_DAMAGED')
  }
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(file)
    const current = lstatSync(path)
    if (!info.isFile() || info.nlink !== 1 || info.dev !== current.dev || info.ino !== current.ino || realpathSync.native(path) !== path) {
      throw new TrainingError('The training record is linked or not a file', 'RECORD_DAMAGED')
    }
    if (info.size > maxBytes) throw new TrainingError('The training record exceeds the workspace limit', 'RECORD_DAMAGED')
    const data = Buffer.alloc(info.size + 1)
    if (readSync(file, data) !== info.size) throw new TrainingError('The training record changed during the read', 'RECORD_DAMAGED')
    return data.subarray(0, info.size)
  } finally { closeSync(file) }
}

/**
 * @param path - a local record, order or result.
 * @param maxBytes - workspace size limit per file.
 * @returns the authorized file decoded as UTF-8.
 */
export function readLocalFile(path: string, maxBytes: number): string {
  return readLocalBytes(path, maxBytes).toString('utf8')
}

/** The record of one project folder, as read at one moment and appended to since. */
export class Project {
  private constructor(readonly folder: string, readonly id: string, private readonly entries: Entry[]) {}

  /**
   * Read a folder's record.
   * @param folder - the project folder.
   * @param options - localOnly refuses linked records and limits reads to maxViewBytes. Tool reads omit both.
   * @returns the record, or undefined when the folder has none.
   * @throws {TrainingError} for malformed records or a workspace read outside the local file and size limits.
   */
  static read(folder: string, options?: { readonly localOnly: true; readonly maxViewBytes: number }): Project | undefined {
    // A missing Session directory is a read failure. Only a missing record means the project is empty.
    if (options?.localOnly === true && (realpathSync.native(folder) !== folder || !lstatSync(folder).isDirectory())) {
      throw new TrainingError('The working directory is not a local project folder', 'RECORD_DAMAGED')
    }
    const path = join(folder, RECORD_FOLDER, FILE)
    let text: string
    try {
      text = options?.localOnly === true ? readLocalFile(path, options.maxViewBytes) : readFileSync(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
    const lines = text.split('\n')
    const unfinished = lines.pop()
    const entries = lines.map((line, index) => {
      const parsed = entry.safeParse(parseJson(line))
      if (!parsed.success) throw new TrainingError(`line ${String(index + 1)} of ${path} is damaged`, 'RECORD_DAMAGED')
      return parsed.data
    })
    if (unfinished !== undefined && unfinished !== '') throw new TrainingError(`the last line of ${path} is unfinished; remove it`, 'RECORD_DAMAGED')
    const [first] = entries
    if (first?.kind !== 'project') throw new TrainingError(`${path} does not start with the project's id`, 'RECORD_DAMAGED')
    if (options?.localOnly) checkHistory(entries)
    return new Project(folder, first.id, entries)
  }

  /**
   * Read a folder's record, or start one.
   * @param folder - the project folder.
   * @returns the record.
   */
  static open(folder: string): Project {
    const existing = Project.read(folder)
    if (existing !== undefined) return existing
    mkdirSync(join(folder, RECORD_FOLDER), { recursive: true })
    const project = new Project(folder, randomUUID(), [])
    project.append({ kind: 'project', id: project.id })
    return project
  }

  /** Stable across restarts, distinct for copies of the record and new projects in the same directory. */
  get viewId(): EidolonTrainingProjectId {
    const identity = JSON.stringify([this.id, realpathSync.native(this.folder)])
    return createHash('sha256').update(identity).digest('hex') as EidolonTrainingProjectId
  }

  /** Independent proposals and reports share this project without taking its classifier run lock. */
  get work(): WorkHistory { return workHistory(this.entries.filter(isWork)) }

  /** Remote data versions are isolated from trained models and their evaluation inputs. */
  get reportVolume(): string { return `eidolon-reports-${this.id}` }

  /** Every version, oldest first. */
  get briefs(): Brief[] { return this.entries.flatMap(item => item.kind === 'brief' ? [item.brief] : []) }

  /** The newest version. */
  get brief(): Brief | undefined { return this.briefs.at(-1) }

  /** The last way to answer without training that was measured. */
  get baseline(): Baseline | undefined {
    return this.entries.findLast(item => item.kind === 'baseline')?.baseline
  }

  /**
   * @param id - the run that froze the baseline for scoring.
   * @returns the last baseline measured before this run, when present.
   */
  baselineBeforeRun(id: string): Baseline | undefined {
    const index = this.entries.findIndex(item => item.kind === 'run' && item.id === id)
    if (index < 0) return
    return this.entries.slice(0, index).findLast(item => item.kind === 'baseline')?.baseline
  }

  /** Every run, oldest first. */
  get runs(): Run[] {
    const submitted = new Set<string>()
    const ends = new Map<string, Run['end']>()
    for (const item of this.entries) {
      if (item.kind === 'submitted') submitted.add(item.id)
      if (item.kind === 'end' && !ends.has(item.id)) ends.set(item.id, item)
    }
    return this.entries.flatMap((item) => {
      if (item.kind !== 'run') return []
      const { id, version, minutes, gpus, memory_gib } = item
      return [{
        id, version, minutes, gpus, memory_gib, created: item.at,
        submitted: submitted.has(id), end: ends.get(id),
      }]
    })
  }

  /** The run that has not ended; a project has one at a time. */
  get active(): Run | undefined { return this.runs.find(({ end }) => end === undefined) }

  /**
   * Find a run.
   * @param id - its id; the newest one when absent.
   * @returns the run.
   * @throws {TrainingError} when there is none.
   */
  run(id?: string): Run {
    const run = id === undefined ? this.runs.at(-1) : this.runs.find(other => other.id === id)
    if (run === undefined) throw new TrainingError(id === undefined ? 'this project has no run yet' : `this project has no run "${id}"`, 'RUN_NOT_FOUND')
    return run
  }

  /**
   * Add an entry.
   * @param value - the entry without its time.
   */
  append(value: Without<Entry, 'at'>): void {
    const complete = { at: new Date().toISOString(), ...value } as Entry
    appendFileSync(join(this.folder, RECORD_FOLDER, FILE), `${JSON.stringify(complete)}\n`)
    this.entries.push(complete)
  }
}

/** A selection must identify exactly one version and one run in an untrusted local record. */
function checkHistory(entries: readonly Entry[]): void {
  let latest = 0
  const runs = new Set<string>()
  const ended = new Set<string>()
  for (const [index, item] of entries.entries()) {
    if (isWork(item)) continue
    if (item.kind === 'brief' && item.brief.version === latest + 1) latest++
    else if (item.kind === 'run' && /^run-[1-9]\d*$/u.test(item.id) && !runs.has(item.id)
      && Number.isSafeInteger(item.version) && item.version >= 1 && item.version <= latest) runs.add(item.id)
    else if (item.kind === 'end' && runs.has(item.id) && !ended.has(item.id) && (item.status === 'done') === !!item.result) ended.add(item.id)
    else if (item.kind !== 'baseline' && item.kind !== 'submitted' && index !== 0) {
      throw new TrainingError('Ambiguous training history', 'RECORD_DAMAGED')
    }
  }
}

function parseJson(line: string): unknown {
  try { return JSON.parse(line) } catch (_damaged) { return undefined }
}
