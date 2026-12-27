/** The project's record: every version of the brief and every run, kept in the project folder. */

import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { EidolonTrainingProjectId, PlaygroundProjectId } from '../shared/training.ts'
import type { ProjectSummary } from './projects/store.ts'
import { baselineSchema, type Baseline } from './baseline.ts'
import { briefSchema, type Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import { DeliveryHistory, deliverySchema, evaluationSchema, reviewSchema, type Delivery } from './learning.ts'
import { authorization, workEntries, workHistory, type WorkHistory } from './plan.ts'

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
  model: z.object({
    volume: z.string(), path: z.string(),
    verification: z.strictObject({
      weights: z.string().regex(/^[a-f0-9]{64}$/u), predictions: z.string().regex(/^[a-f0-9]{64}$/u),
    }).optional(),
  }),
})
/** Scores and location of a trained model. */
export type RunResult = z.infer<typeof result>

/** Numeric observations only. The worker bounds each series to 64 samples, including the final step. */
export const trainingCurve = z.strictObject({
  total: z.int().positive(),
  points: z.array(z.strictObject({ step: z.int().positive(), loss: z.number().nonnegative() })).min(1).max(64),
}).refine(({ points, total }) => points.every(({ step }, index) => step <= total && step > (points[index - 1]?.step ?? 0)))

/** Persisted decisions and evidence accepted by both storage formats. */
export const entry = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), at, id: z.uuid() }),
  ...workEntries, reviewSchema, evaluationSchema, deliverySchema,
  z.object({ kind: z.literal('brief'), at, brief: briefSchema }),
  z.object({ kind: z.literal('baseline'), at, baseline: baselineSchema }),
  // Written before the submission, so that a crash in between never leads to a second one.
  z.object({ kind: z.literal('run'), authorization: authorization.optional(), at, id: z.string(), version: z.number(), minutes: z.number(), gpus: z.number(), memory_gib: z.number() }),
  z.object({ kind: z.literal('submitted'), at, id: z.string(), call: z.string().min(1).optional() }),
  z.object({
    kind: z.literal('end'), at, id: z.string(), status: z.enum(['done', 'failed', 'stopped']), seconds: z.number().optional(),
    curve: trainingCurve.optional(),
    error: z.string().optional(), result: result.optional(), releaseDigest: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
  }),
])
/** A single dated training decision or execution record. */
export type Entry = z.infer<typeof entry>
type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type WorkEntry = z.infer<typeof workEntries[number]>
const isWork = (event: Entry): event is WorkEntry =>
  event.kind === 'plan' || event.kind === 'standard' || event.kind === 'report' || event.kind === 'report-end'

/** One training run with everything recorded about it. */
export interface Run {
  readonly authorization?: z.infer<typeof authorization>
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

/** The Host publishes an authorized batch, or reopens the same project to reconcile receipts. */
export interface ProjectBinding extends Pick<ProjectSummary, 'commitId' | 'revision'> {
  readonly projectId: PlaygroundProjectId
  readonly entries: readonly Entry[]
  readonly sessionId?: string
  readonly names?: { readonly workspace: string; readonly project: string }
  checkDispatch?(revision: number): void
  publish(entries: Entry[]): Promise<Pick<ProjectSummary, 'commitId' | 'revision'>>
  reopen(): Project
}

/** One training decision in progress, based on a published snapshot or a legacy folder. */
export class Project {
  private readonly pending: Entry[] = []
  private publication: Pick<ProjectSummary, 'commitId' | 'revision'> | undefined

  private constructor(
    private readonly directory: string | undefined, readonly id: string, private readonly entries: Entry[],
    private readonly binding?: ProjectBinding, private readonly fingerprint?: string,
  ) { this.publication = binding }

  /**
   * @param directory - live authorized source directory, omitted for metadata-only readers.
   * @param binding - one immutable published history and its authorized operations.
   * @returns a fresh working copy without any directory-based lookup.
   */
  static fromSnapshot(directory: string | undefined, binding: ProjectBinding): Project {
    return new Project(directory, binding.projectId, [...binding.entries], binding)
  }

  /** A source path is only available when the Host verified a local working directory. */
  get folder(): string {
    if (this.directory === undefined) throw new TrainingError('Open the material on this Host.', 'BRIEF_NOT_READY')
    return this.directory
  }

  /** Latest published revision for this copy. Absent on C1 records. */
  get projectRevision(): number | undefined { return this.publication?.revision }

  /** Immutable commit carrying this result, even if a later write changes the head. */
  get commitId(): ProjectSummary['commitId'] | undefined { return this.publication?.commitId }

  /** Session entitled to dispatch or reconcile this project's execution. */
  get sessionId(): string | undefined { return this.binding?.sessionId }

  /** Names copied from the authorized Workspace and published project at tool admission. */
  get names(): ProjectBinding['names'] { return this.binding?.names }

  /** Recheck the originating Session at the latest published revision before contacting the site. */
  checkDispatch(): void {
    if (!this.binding) return
    if (!this.binding.checkDispatch) throw new TrainingError('This view cannot launch work.', 'BRIEF_OUTDATED')
    this.binding.checkDispatch(this.projectRevision ?? this.binding.revision)
  }

  /** @returns the current record of the original project, regardless of the user's current selection. */
  reopen(): Project {
    if (this.binding) return this.binding.reopen()
    const current = Project.read(this.folder)
    if (current?.id !== this.id) throw new TrainingError('The original project is no longer available.', 'BRIEF_OUTDATED')
    return current
  }

  /** Publish all staged entries before returning a decision or dispatching any remote work. */
  async commit(): Promise<void> {
    if (!this.binding || !this.pending.length) return
    const batch = this.pending.splice(0)
    const { commitId, revision } = await this.binding.publish(batch)
    this.publication = { commitId, revision }
  }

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
    return new Project(folder, first.id, entries, undefined, options?.localOnly ? createHash('sha256').update(text).digest('hex') : undefined)
  }

  /** @returns the exact directory identity and decisions read under the local file policy. */
  legacyRecord() {
    if (this.binding || !this.fingerprint) throw new TrainingError('Check the original local record first.', 'RECORD_DAMAGED')
    return {
      source: { uuid: this.id, sourceId: this.viewId, digest: this.fingerprint },
      entries: this.entries.slice(1),
    }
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
    if (this.binding) return this.binding.projectId
    const identity = JSON.stringify([this.id, realpathSync.native(this.folder)])
    return createHash('sha256').update(identity).digest('hex') as EidolonTrainingProjectId
  }

  /** Independent proposals and reports share this project without taking its classifier run lock. */
  get work(): WorkHistory { return workHistory(this.entries.filter(isWork)) }

  /** Remote data versions are isolated from trained models and their evaluation inputs. */
  get reportVolume(): string { return `eidolon-reports-${this.id}` }

  /** Every version, oldest first. */
  get briefs(): Brief[] { return this.entries.flatMap(item => item.kind === 'brief' ? [item.brief] : []) }

  /** @returns the latest explicit decision for this exact version. */
  review(version: number): Extract<Entry, { kind: 'review' }> | undefined {
    return this.entries.findLast((row): row is Extract<Entry, { kind: 'review' }> => row.kind === 'review' && row.version === version)
  }

  /** @returns the independent result attached to this run, if supplied and checked. */
  evaluation(run: string): Extract<Entry, { kind: 'evaluation' }> | undefined {
    return this.entries.find((row): row is Extract<Entry, { kind: 'evaluation' }> => row.kind === 'evaluation' && row.run === run)
  }

  /** @param run - original run id. @returns its last private function intent or receipt. */
  delivery(run: string): Delivery | undefined {
    return this.entries.findLast((row): row is Delivery => row.kind === 'delivery' && row.run === run)
  }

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
        ...item.authorization ? { authorization: item.authorization } : {},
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
    if (this.binding) this.pending.push(complete)
    else appendFileSync(join(this.folder, RECORD_FOLDER, FILE), `${JSON.stringify(complete)}\n`)
    this.entries.push(complete)
  }
}

/** A selection must identify exactly one version and one run in an untrusted local record. */
export function checkHistory(entries: readonly Entry[]): void {
  let latest = 0
  const runs = new Set<string>()
  const ended = new Set<string>()
  const briefs = new Map<number, Brief>()
  const accepted = new Set<number>()
  const completed = new Map<string, number>()
  const versions = new Map<string, number>()
  const verified = new Set<string>()
  const deliverable = new Map<string, string>()
  const deliveries = new DeliveryHistory()
  for (const [index, item] of entries.entries()) {
    if (isWork(item)) continue
    if (item.kind === 'brief' && item.brief.version === latest + 1) {
      const { sourceRun, basedOn } = item.brief
      if (sourceRun && (!basedOn || completed.get(sourceRun) !== basedOn)) {
        throw new TrainingError('The source run does not match the original task version.', 'RECORD_DAMAGED')
      }
      briefs.set(++latest, item.brief)
    } else if (item.kind === 'review' && item.version === latest && briefs.get(latest)?.draft.teacher
      && item.trainDigest === briefs.get(latest)?.facts.digests.train) {
      const { comparison, train } = briefs.get(latest)!.facts
      if (item.sample.length > train || new Set(item.sample).size !== item.sample.length
        || (comparison && item.sampledDisagreements === undefined)
        || (item.sampledDisagreements !== undefined && (!comparison || item.sampledDisagreements > comparison.disagreements
          || item.sampledDisagreements > item.sample.length))) {
        throw new TrainingError('Invalid teacher review counts. Check the original project.', 'RECORD_DAMAGED')
      }
      if (item.decision === 'accept') accepted.add(item.version)
      else accepted.delete(item.version)
    } else if (item.kind === 'run' && /^run-[1-9]\d*$/u.test(item.id) && !runs.has(item.id)
      && Number.isSafeInteger(item.version) && item.version >= 1 && item.version <= latest
      && (!briefs.get(item.version)?.draft.teacher || accepted.has(item.version))) {
      runs.add(item.id)
      versions.set(item.id, item.version)
    } else if (item.kind === 'end' && runs.has(item.id) && !ended.has(item.id) && (item.status === 'done') === !!item.result) {
      ended.add(item.id)
      if (item.result) completed.set(item.id, versions.get(item.id)!)
    } else if (item.kind === 'evaluation' && completed.get(item.run) === item.version && !verified.has(item.run)
      && briefs.get(item.version)?.draft.teacher?.gate && item.matched === briefs.get(item.version)?.facts.test) {
      verified.add(item.run)
      if (item.verdict === 'passed') deliverable.set(item.run, item.weights)
    } else if (item.kind === 'delivery' && completed.get(item.run) === item.version
      && deliverable.get(item.run) === item.weights && deliveries.accept(item)) {
      continue
    } else if (item.kind !== 'baseline' && item.kind !== 'submitted' && index !== 0) {
      throw new TrainingError('Ambiguous training history', 'RECORD_DAMAGED')
    }
  }
}

function parseJson(line: string): unknown {
  try { return JSON.parse(line) } catch (_damaged) { return undefined }
}
