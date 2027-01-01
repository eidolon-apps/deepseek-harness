/** The recorded trials of one conversation: what each asks, what ran and what it showed. */

import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { DataLook } from '../shared/training.ts'
import type { TrialObjective, TrialReview } from '../shared/trials.ts'
import { TrainingError } from './error.ts'
import { failure, inputIssue, manifest, matchesOutputs, programSpec, runId, trialId, validPaths } from './program.ts'

const text = z.string().trim().min(1).max(1000).regex(/^[^\p{Cc}\p{Cf}]+$/u)
const column = text.max(120)
const positive = z.int().positive()
const unique = <T>(values: T[]): boolean => new Set(values).size === values.length
const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const file = text.refine(path => !path.includes('\\') && !path.includes(':')
  && path.split('/').every(part => part.length > 0 && !part.startsWith('.')))
/** Aggregate numbers by name, as a program or a person reported them. */
const measured = z.array(z.strictObject({ name: column, value: z.number().finite() })).min(1)
  .refine(rows => unique(rows.map(row => row.name)))

const fields = z.strictObject({
  id: trialId, title: text.max(160), hypothesis: text, change: text.optional(),
  /** The trial this one started from, tests or tries. */
  basedOn: z.strictObject({ id: trialId, version: positive, run: runId.optional() }).optional(),
  /** `check` only shows that the program works. `final` measures the trial in `basedOn` on data that chose nothing.
   * `try` answers inputs of the user with what that trial made. None is ranked. */
  purpose: z.enum(['check', 'final', 'try']).optional(),
  files: z.array(file).refine(unique), program: programSpec.optional(),
  /** Results from outside Infra. They replace the program and are never verified. */
  reported: measured.optional(),
  /** `local` when the agent ran the program on this Host for the user. */
  reportedFrom: z.enum(['user', 'local']).optional(),
})
/** One version of a trial. Later versions never change it. */
const saved = fields.extend({ version: positive })
  .refine(({ program, files, reported }) => reported ? !program && !files.length
    : !!program && !inputIssue(program.entry, files, program.outputs) && validPaths(files))
  .refine(value => !!value.reported === !!value.reportedFrom)
  .refine(value => !value.purpose || value.purpose === 'check' || !!value.basedOn)
const change = fields.partial().required({ id: true }).extend({
  change: text.or(z.literal('')).optional(), purpose: fields.shape.purpose.or(z.literal('')),
})

const at = z.iso.datetime()
const target = { at, id: trialId, version: positive }
const goal = z.strictObject({ kind: z.literal('goal'), at, goal: text })
const measure = { metric: column, label: column.optional(), unit: text.max(20).optional() }
const bound = z.number().finite().optional()
const guard = z.strictObject({ ...measure, min: bound, max: bound })
  .refine(({ min, max }) => (min !== undefined || max !== undefined) && (min ?? -Infinity) <= (max ?? Infinity))
/** The measure that ranks trials. The latest entry applies to every trial, including earlier ones. */
const objective = z.strictObject({
  kind: z.literal('objective'), at,
  objective: z.strictObject({
    ...measure, direction: z.enum(['max', 'min']), baseline: bound, target: bound,
    guards: z.array(guard).min(1).max(20).refine(rows => unique(rows.map(row => row.metric))).optional(),
  }),
})
const trial = z.strictObject({ kind: z.literal('trial'), at, trial: saved })
/** The user refused the card of a trial that has not run, or is asked again. Other ends of a request leave no entry. */
const answer = z.strictObject({ kind: z.literal('answer'), ...target, declined: z.boolean() })
/** Written before the submission, so that a crash in between never leads to a second one. */
const start = z.strictObject({
  kind: z.literal('start'), ...target, run: runId, retryOf: runId.optional(),
  /** What the user approved and where: the exact order, the site and the conversation. */
  authorization: z.strictObject({
    sessionId: z.string().min(1), callId: z.string().min(1), site: z.string().min(1), workspace: z.string().min(1), scopeDigest: digest,
  }),
  local: digest, orderHash: digest, implementation: digest, digests: z.array(digest).min(1),
  seconds: positive, cpu: z.number().positive(), memory: positive,
})
const end = z.strictObject({
  kind: z.literal('end'), ...target, run: runId, releaseDigest: digest.optional(),
  outcome: z.union([
    z.strictObject({ status: z.enum(['done', 'failed']), seconds: z.number().nonnegative(), result: manifest, failure: failure.optional() }),
    z.strictObject({ status: z.enum(['failed', 'stopped']), seconds: z.number().nonnegative().optional(), failure: failure.optional() }),
  ]),
})
/** A verdict on one finished attempt, or on a reported result without a run. A correction is another entry. `done` ends the work. */
const conclusion = z.strictObject({
  kind: z.literal('conclusion'), ...target, run: runId.optional(),
  verdict: z.enum(['keep', 'discard', 'inconclusive']), note: text, next: text.optional(), done: z.literal(true).optional(),
}).refine(value => !value.done || !value.next)
/** Counts read from a file. Filter values and cells stay out of the record. */
const look = z.strictObject({
  kind: z.literal('look'), at, scope: digest, file: text, digest, filters: z.int().nonnegative(), measurements: measured,
})

/** Everything a conversation can record about its training work. */
export const entry = z.discriminatedUnion('kind', [goal, objective, trial, answer, start, end, conclusion, look])
/** One dated entry. */
export type Entry = z.infer<typeof entry>
type Undated<K extends Entry['kind']> = Omit<Extract<Entry, { kind: K }>, 'at'>
/** One entry before it is published. */
export type Change = { [K in Entry['kind']]: Undated<K> }[Entry['kind']]
/** One version of a trial as it was saved. */
export type SavedTrial = z.infer<typeof saved>
/** A remote submission and the local evidence needed to identify it after a restart. */
export type TrialStart = Undated<'start'>
/** How an attempt ended, written once for the matching submission. */
export type TrialEnd = Undated<'end'>['outcome']

/** One attempt that ended without a result before an unchanged retry. */
export interface EarlierAttempt { readonly start: Extract<Entry, { kind: 'start' }>; readonly outcome: TrialEnd }

/** One version with its attempts. A retry keeps the version and checks the authorization for identical inputs again. */
export interface TrialVersion {
  readonly at: string
  readonly trial: SavedTrial
  previous?: EarlierAttempt[]
  start?: Extract<Entry, { kind: 'start' }>
  outcome?: TrialEnd
  /** Verdicts on this version's attempts, oldest first. The last one for a run applies. */
  conclusions?: { run?: string | undefined; review: TrialReview }[]
  /** When the user last refused to run it. Asking again clears it. */
  declined?: string
}

/** The whole record, oldest first. */
export interface TrialHistory {
  readonly goal?: string
  readonly objective?: TrialObjective
  readonly versions: readonly TrialVersion[]
  readonly latest: ReadonlyMap<string, TrialVersion>
  /** Every saved version, and every finished attempt with its run. */
  readonly published: ReadonlySet<string>
  /** Trials with an attempt that has no outcome yet, and the version it belongs to. */
  readonly open: ReadonlyMap<string, number>
  readonly looks: readonly DataLook[]
}

function versionKey({ id, version }: { id: string; version: number }): string { return `${id}@${String(version)}` }
function attemptKey(value: { id: string; version: number; run?: string | undefined }): string {
  return value.run ? versionKey(value) + '/' + value.run : versionKey(value)
}

function damaged(): never { throw new TrainingError('The record of this conversation is inconsistent.', 'RECORD_DAMAGED') }

/** @returns why a trial cannot refer to what it names, or nothing. */
function referenceIssue({ basedOn, program }: SavedTrial, published: ReadonlySet<string>): string | undefined {
  if (program?.uses?.some(ref => !published.has(attemptKey(ref)))) return 'Each entry in uses must name a finished run of this conversation.'
  if (basedOn && !published.has(attemptKey(basedOn))) return 'basedOn must name a saved trial of this conversation. A run must have ended.'
}

/** @param start - the attempt to repeat. @param next - the repeated order. @returns whether both run the same files within the same time. */
function repeats(start: TrialStart, next: TrialStart): boolean {
  return next.retryOf === start.run && next.seconds === start.seconds && isDeepStrictEqual(next.digests, start.digests)
}

/**
 * @param entries - validated entries in append order.
 * @returns every version with its attempts and conclusions.
 * @throws {TrainingError} on entries that contradict each other.
 */
export function trialHistory(entries: readonly Entry[]): TrialHistory {
  let goal: string | undefined
  let objective: TrialObjective | undefined
  const versions: TrialVersion[] = []
  const byKey = new Map<string, TrialVersion>()
  const latest = new Map<string, TrialVersion>()
  const published = new Set<string>()
  const runs = new Set<string>()
  const open = new Map<string, number>()
  const looks: DataLook[] = []
  for (const event of entries) {
    switch (event.kind) {
      case 'goal': ({ goal } = event); break
      case 'objective': ({ objective } = event); break
      case 'look': {
        const { kind: _kind, ...data } = event
        looks.push(data)
        break
      }
      case 'trial': {
        const { trial, at } = event
        if (trial.version !== (latest.get(trial.id)?.trial.version ?? 0) + 1 || referenceIssue(trial, published)) damaged()
        const version = { at, trial }
        versions.push(version)
        byKey.set(versionKey(trial), version)
        latest.set(trial.id, version)
        published.add(versionKey(trial))
        break
      }
      case 'answer': {
        const version = latest.get(event.id)
        if (version?.trial.version !== event.version || version.start || version.trial.reported) damaged()
        if (event.declined) version.declined = event.at
        else delete version.declined
        break
      }
      case 'start': {
        const version = byKey.get(versionKey(event))
        const { start: last, outcome } = version ?? {}
        if (!version?.trial.program || latest.get(event.id) !== version || runs.has(event.run) || open.has(event.id)
          || event.seconds !== version.trial.program.seconds || event.digests.length !== version.trial.files.length) damaged()
        if (last) {
          if (!outcome || outcome.status === 'done' || !repeats(last, event)) damaged()
          version.previous = [...version.previous ?? [], { start: last, outcome }]
          delete version.outcome
        } else if (event.retryOf) damaged()
        runs.add(event.run)
        open.set(event.id, event.version)
        version.start = event
        delete version.declined
        break
      }
      case 'end': {
        const version = byKey.get(versionKey(event))
        const { outcome } = event
        if (!version || version.start?.run !== event.run || version.outcome) damaged()
        if ('result' in outcome) {
          const complete = !outcome.result.missing.length && !outcome.failure
          if (!event.releaseDigest || !matchesOutputs(version.trial.program!, outcome.result) || (outcome.status === 'done') !== complete) damaged()
        }
        version.outcome = outcome
        open.delete(event.id)
        published.add(attemptKey(event))
        break
      }
      case 'conclusion': {
        const version = byKey.get(versionKey(event))
        const { run, at, verdict, note, next, done } = event
        const ended = version && (run === undefined ? !!version.trial.reported
          : (version.start?.run === run && !!version.outcome) || version.previous?.some(({ start }) => start.run === run))
        if (!version || !ended) damaged()
        version.conclusions = [...version.conclusions ?? [], { run, review: { verdict, note, at, ...next && { next }, ...done && { done } } }]
        break
      }
    }
  }
  return { ...goal && { goal }, ...objective && { objective }, versions, latest, published, open, looks }
}

function invalid(message: string): never { throw new TrainingError('Nothing was saved. ' + message, 'TRIAL_INVALID') }

/** One trial as its tool call describes it. Omitted fields keep the values of the latest version. */
export type TrialDraft = { readonly [K in Exclude<keyof SavedTrial, 'id' | 'version' | 'purpose'>]?: SavedTrial[K] | undefined } & {
  readonly id: string
  /** An empty text makes it a trial to compare again. */
  readonly purpose?: SavedTrial['purpose'] | '' | undefined
}

/**
 * @param history - record at dispatch.
 * @param goal - what the user wants to reach.
 * @returns the entry, or nothing when it is already recorded.
 */
export function setGoal(history: TrialHistory, goal: string): Undated<'goal'> | undefined {
  const parsed = text.safeParse(goal)
  if (!parsed.success) invalid('Check goal. Use one line of plain text.')
  return parsed.data === history.goal ? undefined : { kind: 'goal', goal: parsed.data }
}

/**
 * @param history - record at dispatch.
 * @param draft - a new or edited trial.
 * @param renew - publish a new version although only the contents of its files changed.
 * @returns the next version, or nothing when the saved one already matches.
 */
export function saveTrial(history: TrialHistory, draft: TrialDraft, renew = false): Undated<'trial'> | undefined {
  const parsed = change.safeParse(Object.fromEntries(Object.entries(draft).filter(([, value]) => value !== undefined)))
  if (!parsed.success) invalid(fieldIssue(parsed.error.issues[0]!))
  const { id, ...given } = parsed.data
  const previous = history.latest.get(id)?.trial
  if (previous && (given.reported ? previous.program : given.program && previous.reported)) {
    invalid(`"${id}" ${given.reported ? 'already has a program' : 'is a reported result'}. Give this one another id.`)
  }
  // An empty text clears these two. Every other field keeps its value when omitted.
  const { change: difference, purpose, files = [], ...rest } = { ...previous, ...given }
  const next = { ...rest, files, id, version: (previous?.version ?? 0) + 1, ...difference && { change: difference }, ...purpose && { purpose } }
  if (!next.title || !next.hypothesis) invalid('A new trial needs title and hypothesis.')
  if (next.purpose === 'final' && !next.basedOn) invalid('A final test needs basedOn, the trial whose result it checks.')
  if (next.purpose === 'try' && !next.basedOn) invalid('To let the user try a result, name the trial that made it in basedOn.')
  const value = saved.safeParse(next)
  if (!value.success) {
    invalid(next.program && inputIssue(next.program.entry, next.files, next.program.outputs) || 'Give the program in files, or metrics for a reported result.')
  }
  const issue = referenceIssue(value.data, history.published)
  if (issue) invalid(issue)
  const same = previous && isDeepStrictEqual({ ...previous, version: value.data.version }, value.data)
  return same && !renew ? undefined : { kind: 'trial', trial: value.data }
}

/**
 * @param history - record at dispatch.
 * @param value - the new measure. Omitted details of the same metric keep their value. Omitted guards stay with any metric, and an empty list removes them.
 * @returns the entry, or nothing when it already applies.
 */
export function setObjective(history: TrialHistory, value: TrialObjective): Undated<'objective'> | undefined {
  const { objective: current } = history
  const { guards, ...rest } = { ...current?.metric === value.metric ? current : { guards: current?.guards }, ...value }
  const parsed = objective.shape.objective.safeParse({ ...rest, ...guards?.length && { guards } })
  if (!parsed.success) {
    invalid(`Check objective.${parsed.error.issues[0]!.path.join('.')}. metric is a name from metrics.json, direction is max or min, and each guard names one metric with min, max or both.`)
  }
  return isDeepStrictEqual(current, parsed.data) ? undefined : { kind: 'objective', objective: parsed.data }
}

/**
 * @param history - record at dispatch.
 * @param value - verdict on one finished attempt, or on a reported result without a run.
 * @returns the entry, or nothing when the same verdict already applies.
 */
export function concludeTrial(history: TrialHistory, value: Omit<Undated<'conclusion'>, 'kind'>): Undated<'conclusion'> | undefined {
  const parsed = conclusion.safeParse({ kind: 'conclusion', at: new Date(0).toISOString(), ...value })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    invalid(`Check ${issue.path.join('.')}. Write one line of at most ${issue.code === 'too_big' ? String(issue.maximum) : '1000'} characters.`)
  }
  const { at: _at, ...review } = parsed.data
  const last = history.versions.find(({ trial }) => versionKey(trial) === versionKey(value))
    ?.conclusions?.findLast(row => row.run === value.run)?.review
  return last && (['verdict', 'note', 'next', 'done'] as const).every(key => last[key] === review[key]) ? undefined : review
}

/**
 * @param history - record at dispatch.
 * @param value - counts read from one file with one kind of filter.
 * @returns the entry, or nothing when the last look at the same scope found the same.
 */
export function recordLook(history: TrialHistory, value: Omit<DataLook, 'at'>): Undated<'look'> | undefined {
  const last = history.looks.findLast(row => row.scope === value.scope)
  if (last && last.digest === value.digest && isDeepStrictEqual(last.measurements, value.measurements)) return
  return { kind: 'look', ...value, measurements: [...value.measurements] }
}

function fieldIssue(issue: z.core.$ZodIssue): string {
  const path = issue.path.filter(part => part !== 'program')
  const [field] = path
  const name = [field === 'reported' ? 'metrics' : String(field), ...path.slice(1).map(String)].join('.')
  switch (field) {
    case 'id': return 'Check id: start with a lowercase letter and use up to 64 lowercase letters, digits, hyphens or underscores.'
    case 'files': return `Check ${name}. List each file by its path in the working directory, such as "src/train.py". No absolute or hidden paths. A folder has to exist.`
    case 'entry': return 'Check entry. Name one .py file in the working directory.'
    case 'outputs': return `Check ${name}. Name files the program writes under outputs/, relative to that folder and without overlap. End a folder with "/".`
    case 'packages': return `Check ${name}. Pin each package once as "name==version", or as "name @ git+https://host/owner/repo@<commit>" with all 40 characters of the commit.`
    case 'system': return `Check ${name}. Name each Debian package once, without options or versions, such as "ffmpeg".`
    case 'cpus': case 'memoryGiB': return `Check ${name}. Give a whole number above zero.`
    case 'uses': return `Check ${name}. Give each earlier result its own "as" name below inputs/.`
    default: return issue.code === 'too_big' && issue.origin === 'string' ? `Shorten ${name} to at most ${String(issue.maximum)} characters.`
      : `Check ${name}. Use one line of plain text for words and finite numbers for measurements.`
  }
}

/** A saved trial that can be sent to the site. */
export type RunnableTrial = SavedTrial & { readonly program: NonNullable<SavedTrial['program']> }

/**
 * @param history - record at dispatch.
 * @param id - requested trial.
 * @param version - version the user was shown.
 * @param retryOf - exact failed or stopped attempt to repeat with the same files.
 * @returns the version when it can be sent now.
 * @throws {TrainingError} when it is outdated, has no program, already ran or may still be running.
 */
export function readyTrial(history: TrialHistory, id: string, version: number, retryOf?: string): RunnableTrial {
  const current = history.latest.get(id)
  if (current?.trial.version !== version) throw new TrainingError('The trial changed. Read it again and use its current version.', 'TRIAL_OUTDATED')
  const { trial, start, outcome } = current
  const { program } = trial
  if (!program) throw new TrainingError('This result was reported from elsewhere and has no program to run. Start a new trial.', 'TRIAL_NOT_READY')
  if (retryOf !== undefined && (start?.run !== retryOf || !outcome || outcome.status === 'done')) {
    throw new TrainingError('Only the latest failed or stopped attempt can be repeated.', 'TRIAL_OUTDATED')
  }
  if (!retryOf && start) throw new TrainingError('This version already ran or is still running. Read it or follow it.', 'RUN_ACTIVE')
  const pending = history.open.get(id)
  if (pending !== undefined) {
    throw new TrainingError(`Version ${String(pending)} may still be running. Follow it or stop it first.`, 'RUN_ACTIVE')
  }
  return { ...trial, program }
}
