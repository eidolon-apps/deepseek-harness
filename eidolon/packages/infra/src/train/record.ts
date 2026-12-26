/** The project's record: every version of the brief and every run, kept in the project folder. */

import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { baselineSchema, type Baseline } from './baseline.ts'
import { briefSchema, type Brief } from './brief.ts'
import { TrainingError } from './error.ts'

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

/** The workspace reads only a regular file in the Session directory, never a link or a device. */
function readLocalRecord(folder: string, path: string, maxBytes: number): string {
  if (!lstatSync(join(folder, RECORD_FOLDER)).isDirectory() || !lstatSync(path).isFile()) {
    throw new TrainingError('The training record is not a local file', 'RECORD_DAMAGED')
  }
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(file)
    if (!info.isFile() || info.nlink !== 1) throw new TrainingError('The training record is linked or not a file', 'RECORD_DAMAGED')
    if (info.size > maxBytes) throw new TrainingError('The training record exceeds the workspace limit', 'RECORD_DAMAGED')
    const data = Buffer.alloc(info.size + 1)
    if (readSync(file, data) !== info.size) throw new TrainingError('The training record changed during the read', 'RECORD_DAMAGED')
    return data.toString('utf8', 0, info.size)
  } finally { closeSync(file) }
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
      text = options?.localOnly === true ? readLocalRecord(folder, path, options.maxViewBytes) : readFileSync(path, 'utf8')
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

  /** Every version, oldest first. */
  get briefs(): Brief[] { return this.entries.flatMap(item => item.kind === 'brief' ? [item.brief] : []) }

  /** The newest version. */
  get brief(): Brief | undefined { return this.briefs.at(-1) }

  /** The last way to answer without training that was measured. */
  get baseline(): Baseline | undefined {
    return this.entries.findLast(item => item.kind === 'baseline')?.baseline
  }

  /** Every run, oldest first. */
  get runs(): Run[] {
    return this.entries.flatMap((item) => {
      if (item.kind !== 'run') return []
      const { id, version, minutes, gpus, memory_gib } = item
      return [{
        id, version, minutes, gpus, memory_gib, created: item.at,
        submitted: this.entries.some(other => other.kind === 'submitted' && other.id === id),
        end: this.entries.find(other => other.kind === 'end' && other.id === id) as Run['end'],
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

function parseJson(line: string): unknown {
  try { return JSON.parse(line) } catch (_damaged) { return undefined }
}
