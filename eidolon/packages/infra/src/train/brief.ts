/**
 * The task brief: what the user wants, how the model is judged, and what may be spent. The agent writes a version, the
 * plugin adds the facts it measured, and the user approves one exact version.
 */

import { z } from 'zod'
import { TrainingError } from './error.ts'
import { teacherSchema } from './learning.ts'

const text = (max: number) => z.string().trim().min(1).max(max)
const column = text(120)
const count = z.number().int().nonnegative()
const sha256 = z.string().regex(/^[0-9a-f]{64}$/u)
const parameter = z.union([z.number(), z.string().max(500), z.boolean()])
const parameterChanges = z.record(text(60), parameter.nullable()).optional()

/** What can be measured. Every limit is a percentage that must not be exceeded, so lower is always better. */
export const METRICS = ['miss', 'false_alarm', 'wrong', 'manual'] as const
/** A name from {@link METRICS}. */
export type Metric = typeof METRICS[number]
/** The longest single-line label that fits in a class-specific measure. */
export const CLASS_LENGTH = 120
/** Metrics about one class; the others are about all rows. */
const OF_CLASS: ReadonlySet<Metric> = new Set<Metric>(['miss', 'false_alarm'])

/** A metric and, for `miss` and `false_alarm`, its class. */
export interface Measure { readonly metric: Metric; readonly of?: string | undefined }
const measure = { metric: z.enum(METRICS), of: text(CLASS_LENGTH).optional() }
const namesClass = (value: Measure) => OF_CLASS.has(value.metric) === (value.of !== undefined)
const CLASS_RULE = 'miss and false_alarm need `of`, the class they are about; wrong and manual do not take it'

/**
 * Name a measure the way {@link fields} does.
 * @param value - the measure.
 * @returns such as `standard.miss.urgent` or `standard.manual`.
 */
export const measureName = (value: Measure): string => `standard.${value.metric}${value.of === undefined ? '' : `.${value.of}`}`

const filter = z.strictObject({ column, op: z.enum(['from', 'before', 'is', 'not']), value: text(120) })
  // Compared as text, so a range only works on full dates.
  .refine(({ op, value }) => op === 'is' || op === 'not' || /^\d{4}-\d{2}-\d{2}$/u.test(value), 'from and before take a full date such as 2025-07-01')
/** Keeps the rows it matches. */
export type Filter = z.infer<typeof filter>

/** The part of a brief that the agent and the user decide. */
export const draftSchema = z.strictObject({
  /** The user's own words. */
  goal: text(1000),
  teacher: teacherSchema.optional(),
  data: z.strictObject({
    /** Path of the table, relative to the working directory when it is inside. */
    file: text(1000),
    input: z.array(column).min(1).max(16),
    answer: column,
    /** The column with what is used today, compared on the same rows. */
    current: column.optional(),
    filters: z.array(filter).max(16),
    /** A date column puts the newest rows into self-test and acceptance; otherwise a stable hash groups matching inputs. */
    splitByTime: column.optional(),
  })
    .refine(({ input, answer, current }) => !input.includes(answer) && current !== answer, 'the answer column cannot be an input')
    .refine(({ input, current }) => current === undefined || !input.includes(current), 'the column with what is used today cannot be an input'),
  standard: z.strictObject({
    /** Compares versions that all stay within the limits. */
    main: z.strictObject(measure).refine(namesClass, CLASS_RULE),
    limits: z.array(z.strictObject({ ...measure, max: z.number().min(0).max(100) }).refine(namesClass, CLASS_RULE)).min(1).max(12),
  }),
  /** Requirements that no other field holds, in the user's words. */
  rules: z.array(text(300)).max(20),
  /** Absent until the way of training is chosen. */
  method: z.strictObject({
    /** One sentence for the user, such as "fine-tune Qwen3-0.6B". */
    summary: text(200),
    /** Folder with the training code, inside the working directory. */
    code: text(1000),
    gpus: z.number().int().min(0).max(8),
    /** Memory of the run in GiB; absent for the configured amount. */
    memory_gib: z.number().int().min(1).max(512).optional(),
    params: z.record(text(60), parameter),
  }).optional(),
  /** Everything one approval may use, training and acceptance together. */
  minutes: z.number().int().positive().max(1440).optional(),
  /** Names from {@link fields} that the agent chose itself. Everything else came from the user. */
  suggested: z.array(z.string()),
})
/** What {@link draftSchema} accepts. */
export type Draft = z.infer<typeof draftSchema>

/** What the plugin measured; never taken from the agent. */
export const factsSchema = z.strictObject({
  file: sha256,
  /** SHA-256 of the rows each part holds. */
  digests: z.strictObject({ train: sha256, dev: sha256, test: sha256 }),
  train: count,
  dev: count,
  test: count,
  /** Rows the filters left out. */
  filtered: count,
  /** Rows without an answer or without any input. */
  empty: count,
  /** Characters in the longest input. */
  longest: count,
  /** Training counts for recurring labels. Recompute before use because older records counted the entire table. */
  classes: z.record(z.string(), count).optional(),
  /** Training rows paired with an existing answer, excluding missing values. Older briefs have no comparison. */
  comparison: z.strictObject({ compared: count, disagreements: count }).optional(),
  /** SHA-256 of the training code. */
  code: sha256.optional(),
}).refine(({ comparison, train }) => !comparison || (comparison.compared <= train && comparison.disagreements <= comparison.compared))
/** What {@link factsSchema} accepts. */
export type Facts = z.infer<typeof factsSchema>

/** One version of the brief. */
export const briefSchema = z.strictObject({
  version: z.number().int().positive(),
  /** The version it was changed from. */
  basedOn: z.number().int().positive().optional(),
  /** A same-conditions revision pins one completed run even when its brief was executed multiple times. */
  sourceRun: z.string().regex(/^run-[1-9]\d*$/u).optional(),
  /** Changes only when a limit or the main measure does; every result keeps the one it was judged by. */
  standardVersion: z.number().int().positive(),
  draft: draftSchema,
  facts: factsSchema,
})
/** What {@link briefSchema} accepts. */
export type Brief = z.infer<typeof briefSchema>

/**
 * List everything a user can change under one flat name each.
 * @param draft - the brief's decided part.
 * @returns the values that are set.
 */
export function fields(draft: Draft): Record<string, unknown> {
  const { data, standard, method } = draft
  const all: Record<string, unknown> = {
    goal: draft.goal,
    teacher: draft.teacher,
    'data.file': data.file,
    'data.input': data.input,
    'data.answer': data.answer,
    'data.current': data.current,
    'data.filters': data.filters.length === 0 ? undefined : data.filters,
    'data.splitByTime': data.splitByTime,
    'standard.main': standard.main,
    ...Object.fromEntries(standard.limits.map(limit => [measureName(limit), limit.max])),
    rules: draft.rules.length === 0 ? undefined : draft.rules,
    'method.summary': method?.summary,
    'method.code': method?.code,
    'method.gpus': method?.gpus,
    'method.memory_gib': method?.memory_gib,
    ...Object.fromEntries(Object.entries(method?.params ?? {}).map(([key, value]) => [`method.params.${key}`, value])),
    minutes: draft.minutes,
  }
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined))
}

/** A field that differs between two versions; a side is absent when the field was not set there. */
export interface Change { readonly field: string; readonly from?: unknown; readonly to?: unknown }

/**
 * Compare two versions.
 * @param before - the earlier one.
 * @param after - the later one.
 * @returns the fields that differ.
 */
export function changes(before: Draft, after: Draft): Change[] {
  const [from, to] = [fields(before), fields(after)]
  return [...new Set([...Object.keys(from), ...Object.keys(to)])]
    .filter(key => JSON.stringify(from[key]) !== JSON.stringify(to[key]))
    .map(field => ({ field, ...field in from ? { from: from[field] } : {}, ...field in to ? { to: to[field] } : {} }))
}

/** The changes one tool call asks for; what is absent stays as it was. */
export interface Amendment {
  goal?: string
  teacher?: z.infer<typeof teacherSchema>
  data?: string
  input?: string[]
  answer?: string
  current?: string
  filters?: { column: string; op: 'from' | 'before' | 'is' | 'not'; value: string }[]
  split_by_time?: string
  main?: { metric: Metric; of?: string }
  limits?: { metric: Metric; of?: string; max: number | null; chosen_by: 'user' | 'agent' }[]
  rules?: string[]
  /** A null parameter removes that key. Omitted keys retain their values from the selected version. */
  method?: { summary?: string; code?: string; gpus?: number; memory_gib?: number; params?: Record<string, unknown> }
  minutes?: number
  chosen_by_agent?: Markable[]
}

const NAMES = {
  goal: ['goal'], data: ['data.file'], input: ['data.input'], answer: ['data.answer'], current: ['data.current'], filters: ['data.filters'],
  split_by_time: ['data.splitByTime'], main: ['standard.main'], limits: [], rules: ['rules'], method: ['method.'], minutes: ['minutes'],
} as const satisfies Record<string, readonly string[]>
/** Arguments the agent can mark as its own choice. `limits` marks every limit of the call; a single limit can also carry the mark itself. */
export type Markable = keyof typeof NAMES
/** Every {@link Markable} name. */
export const MARKABLE = Object.keys(NAMES) as Markable[]

/**
 * Apply an amendment.
 * @param base - the version to change, or undefined for the first one.
 * @param change - what to change.
 * @returns the next version's decided part. A field that the call sets counts as the user's unless it is marked.
 * @throws {TrainingError} when a required part is missing or a value is not allowed.
 */
export function amend(base: Draft | undefined, change: Amendment): Draft {
  const missing = base !== undefined ? [] : (['goal', 'data', 'input', 'answer', 'main', 'limits'] as const).filter(key => change[key] === undefined)
  if (missing.length > 0) throw new TrainingError(`the first version also needs ${missing.join(', ')}`, 'BRIEF_INVALID')
  const limits = new Map((base?.standard.limits ?? []).map(limit => [measureName(limit), limit]))
  for (const { chosen_by: _by, max, ...of } of change.limits ?? []) {
    if (max === null) limits.delete(measureName(of))
    else limits.set(measureName(of), { ...of, max })
  }
  const optional = (key: 'current' | 'splitByTime', value: string | undefined) => {
    const next = value ?? base?.data[key]
    return next === undefined || next === '' ? {} : { [key]: next }
  }
  const updates = parameterChanges.safeParse(change.method?.params)
  if (!updates.success) throw new TrainingError('method.params must map parameter names to numbers, strings, booleans or null to remove a key.', 'BRIEF_INVALID')
  const params = { ...base?.method?.params, ...updates.data }
  for (const [key, value] of Object.entries(params)) if (value === null) delete params[key]
  const method = change.method === undefined && base?.method === undefined ? undefined : {
    gpus: 0, ...base?.method, ...change.method, params,
  }
  const minutes = change.minutes ?? base?.minutes
  const parsed = draftSchema.safeParse({
    goal: change.goal ?? base?.goal,
    ...change.teacher || base?.teacher ? { teacher: change.teacher ?? base?.teacher } : {},
    data: {
      file: change.data ?? base?.data.file, input: change.input ?? base?.data.input, answer: change.answer ?? base?.data.answer,
      filters: change.filters ?? base?.data.filters ?? [],
      ...optional('current', change.current), ...optional('splitByTime', change.split_by_time),
    },
    standard: { main: change.main ?? base?.standard.main, limits: [...limits.values()] },
    rules: change.rules ?? base?.rules ?? [],
    ...method === undefined ? {} : { method },
    ...minutes === undefined ? {} : { minutes },
    suggested: [],
  })
  if (!parsed.success) {
    throw new TrainingError(parsed.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('; '), 'BRIEF_INVALID')
  }
  const next = parsed.data
  const names = Object.keys(fields(next))
  const marked = (change.chosen_by_agent ?? []).flatMap((key): readonly string[] => NAMES[key])
  const allLimits = change.chosen_by_agent?.includes('limits') === true
  const own = new Set((change.limits ?? []).filter(limit => allLimits || limit.chosen_by === 'agent').map(measureName))
  const touched = new Set([
    ...base === undefined ? names : changes(base, next).map(({ field }) => field),
    ...(change.limits ?? []).map(measureName),
  ])
  const matches = (name: string) => marked.some(mark => mark.endsWith('.') ? name.startsWith(mark) : name === mark)
  const kept = (base?.suggested ?? []).filter(name => !touched.has(name) || matches(name))
  return { ...next, suggested: names.filter(name => kept.includes(name) || own.has(name) || (touched.has(name) && matches(name))) }
}

/**
 * Number the next version.
 * @param latest - the newest version.
 * @param from - the version the change started from, which may be older.
 * @param draft - the decided part.
 * @param facts - what the plugin measured for it.
 * @returns the brief to record.
 */
export function revise(latest: Brief | undefined, from: Brief | undefined, draft: Draft, facts: Facts): Brief {
  const moved = latest === undefined || JSON.stringify(latest.draft.teacher?.gate) !== JSON.stringify(draft.teacher?.gate)
    || latest.draft.teacher?.holdoutDigest !== draft.teacher?.holdoutDigest || changes(latest.draft, draft).some(({ field }) => field.startsWith('standard.'))
  return {
    version: (latest?.version ?? 0) + 1,
    ...from === undefined ? {} : { basedOn: from.version },
    standardVersion: (latest?.standardVersion ?? 0) + (moved ? 1 : 0),
    draft, facts,
  }
}

const FEWEST_ROWS = 20

/**
 * Find what keeps a version from being trained.
 * @param brief - the version.
 * @returns one sentence each; empty when the approval card may appear.
 */
export function openPoints({ draft, facts }: Brief): string[] {
  const { classes } = facts
  const found: string[] = []
  const names = classes === undefined ? undefined : Object.keys(classes)
  for (const { metric, of } of [draft.standard.main, ...draft.standard.limits]) {
    if (of === undefined) continue
    if (names === undefined) found.push(`${metric} needs recurring class labels in the training rows of "${draft.data.answer}"`)
    else if (!names.includes(of)) found.push(`no training row has the class "${of}"`)
  }
  if (names?.length === 1) found.push('every training row has the same answer')
  if (facts.train < FEWEST_ROWS || facts.dev === 0 || facts.test === 0) {
    found.push(`too few rows: ${String(facts.train)} for training, ${String(facts.dev)} for the self-test, ${String(facts.test)} for acceptance`)
  }
  if (draft.method === undefined) found.push('no method yet: write the training code and set method')
  if (draft.minutes === undefined) found.push('no time limit yet: set minutes')
  return [...new Set(found)]
}
