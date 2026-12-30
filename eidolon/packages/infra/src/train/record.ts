/** Versioned training decisions and execution evidence for a main Session. */

import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { z } from 'zod'
import { baselineSchema, type Baseline } from './baseline.ts'
import { briefSchema, type Brief } from './brief.ts'
import { TEXT_ROUTE } from './code.ts'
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
  byClass: z.array(z.strictObject({
    label: z.string(), name: z.string(), actual: z.int().nonnegative(), missed: z.int().nonnegative(), extra: z.int().nonnegative(),
  })).max(20).optional(),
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

/** Persisted decisions and evidence accepted by the training store. */
export const entry = z.discriminatedUnion('kind', [
  ...workEntries, reviewSchema, evaluationSchema, deliverySchema,
  z.object({ kind: z.literal('brief'), at, brief: briefSchema }),
  z.object({ kind: z.literal('baseline'), at, baseline: baselineSchema }),
  // Written before the submission, so that a crash in between never leads to a second one.
  z.object({ kind: z.literal('run'), authorization, at, id: z.string(), version: z.number(), minutes: z.number(), gpus: z.number(), memory_gib: z.number() }),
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
/** Select only work plan decisions and report receipts. */
export const isWork = (event: Entry): event is WorkEntry =>
  event.kind === 'observation' || event.kind === 'plan' || event.kind === 'standard'
    || event.kind === 'report-check' || event.kind === 'report' || event.kind === 'report-end'

/** One training run with everything recorded about it. */
export interface Run {
  readonly authorization: z.infer<typeof authorization>
  readonly id: string
  readonly version: number
  readonly minutes: number
  readonly gpus: number
  readonly memory_gib: number
  readonly created: string
  readonly submitted: boolean
  readonly end?: Extract<Entry, { kind: 'end' }> | undefined
}

/**
 * @param brief - original training recipe and partition.
 * @param end - observed terminal result.
 * @returns the exact built-in weights eligible for internal trials, never an independent verdict.
 */
export function acceptedText(brief?: Brief, end?: Run['end']): string | undefined {
  if (brief?.draft.method?.code !== TEXT_ROUTE || brief.draft.teacher || brief.draft.method.gpus !== 0
    || end?.status !== 'done' || !end.releaseDigest || end.result?.acceptance.verdict !== 'met'
    || !brief.facts.test || end.result.acceptance.rows !== brief.facts.test) return
  return end.result.model.verification?.weights
}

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

interface Publication {
  readonly commitId?: Branded<'EidolonCommitId'>
  readonly revision: number
}

/** A working copy can only publish to its originating main Session. */
export interface TrainingBinding extends Publication {
  readonly sessionId: SessionId
  readonly entries: readonly Entry[]
  readonly workspace?: string
  checkDispatch?(revision: number): void
  publish(entries: Entry[]): Promise<Publication>
  reopen(): TrainingRecord
}

/**
 * @param sessionId - opaque main Session identifier.
 * @returns the filesystem-safe namespace for orders and remote volumes.
 */
export function trainingKey(sessionId: SessionId): string {
  return createHash('sha256').update(sessionId).digest('hex').slice(0, 32)
}

/** @param sessionId - initiating Session. @returns the remote volume for its cleaned tables. */
export function reportVolume(sessionId: SessionId): string { return `eidolon-reports-${trainingKey(sessionId)}` }

/** Local edits to one Session's training record. */
export class TrainingRecord {
  private readonly pending: Entry[] = []
  private publication: Publication
  private readonly entries: Entry[]
  readonly id: string

  constructor(private readonly directory: string | undefined, private readonly binding: TrainingBinding) {
    this.publication = binding
    this.entries = [...binding.entries]
    // Session ids are opaque and cannot be used as path components or Infra application names.
    this.id = trainingKey(binding.sessionId)
  }

  get folder(): string {
    if (this.directory === undefined) throw new TrainingError('Open the material on this Host.', 'BRIEF_NOT_READY')
    return this.directory
  }

  get revision(): number { return this.publication.revision }
  get commitId(): Publication['commitId'] { return this.publication.commitId }
  get sessionId(): SessionId { return this.binding.sessionId }
  get workspace(): string | undefined { return this.binding.workspace }

  /** Recheck the originating Session at the latest published revision before contacting the site. */
  checkDispatch(): void {
    if (!this.binding.checkDispatch) throw new TrainingError('This view cannot launch work.', 'BRIEF_OUTDATED')
    this.binding.checkDispatch(this.revision)
  }

  /** @returns a fresh view for reconciliation, independent of the active tab. */
  reopen(): TrainingRecord { return this.binding.reopen() }

  /** Publish staged entries before returning a decision or dispatching remote work. */
  async commit(): Promise<void> {
    if (!this.pending.length) return
    this.publication = await this.binding.publish(this.pending.splice(0))
  }

  /** Independent proposals and reports share this record without taking its classifier run lock. */
  get work(): WorkHistory { return workHistory(this.entries.filter(isWork)) }

  /** Remote data versions are isolated from trained models and their evaluation inputs. */
  get reportVolume(): string { return reportVolume(this.sessionId) }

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
        authorization: item.authorization,
        submitted: submitted.has(id), end: ends.get(id),
      }]
    })
  }

  /** The run that has not ended; a record has one at a time. */
  get active(): Run | undefined { return this.runs.find(({ end }) => end === undefined) }

  /**
   * Find a run.
   * @param id - its id; the newest one when absent.
   * @returns the run.
   * @throws {TrainingError} when there is none.
   */
  run(id?: string): Run {
    const run = id === undefined ? this.runs.at(-1) : this.runs.find(other => other.id === id)
    if (run === undefined) throw new TrainingError(id === undefined ? 'this record has no run yet' : `this record has no run "${id}"`, 'RUN_NOT_FOUND')
    return run
  }

  /**
   * Add an entry.
   * @param value - the entry without its time.
   */
  append(value: Without<Entry, 'at'>): void {
    const complete = { at: new Date().toISOString(), ...value } as Entry
    this.pending.push(complete)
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
  for (const item of entries) {
    if (item.kind === 'observation' && item.check.inspection?.on === 'training') {
      const { inspection, digest, measurements } = item.check
      const facts = briefs.get(inspection.briefVersion)?.facts
      const rows = measurements.find(m => m.name === 'rows')?.value
      const filtered = measurements.find(m => m.name === 'filtered')?.value
      if (!facts || facts.file !== digest || facts.digests.train !== inspection.trainingDigest
        || rows === undefined || filtered === undefined || !Number.isSafeInteger(rows) || !Number.isSafeInteger(filtered)
        || rows < 0 || filtered < 0 || rows + filtered !== facts.train) {
        throw new TrainingError('The inspection does not match the recorded training rows.', 'RECORD_DAMAGED')
      }
    }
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
        throw new TrainingError('Invalid teacher review counts. Check the original record.', 'RECORD_DAMAGED')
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
      const weights = acceptedText(briefs.get(versions.get(item.id)!), item)
      if (weights) deliverable.set(item.id, weights)
    } else if (item.kind === 'evaluation' && completed.get(item.run) === item.version && !verified.has(item.run)
      && briefs.get(item.version)?.draft.teacher?.gate && item.matched === briefs.get(item.version)?.facts.test) {
      verified.add(item.run)
      if (item.verdict === 'passed') deliverable.set(item.run, item.weights)
    } else if (item.kind === 'delivery' && completed.get(item.run) === item.version
      && deliverable.get(item.run) === item.weights && deliveries.accept(item)) {
      continue
    } else if (item.kind !== 'baseline' && item.kind !== 'submitted') {
      throw new TrainingError('Ambiguous training history', 'RECORD_DAMAGED')
    }
  }
}
