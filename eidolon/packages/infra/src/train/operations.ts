/** What the training tools do, on a working directory. */

import { createHash } from 'node:crypto'
import { cpSync, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { answerWith, type Baseline } from './baseline.ts'
import { amend, changes, openPoints, revise, type Amendment, type Brief, type Facts, type Filter } from './brief.ts'
import { methodCode, TEXT_ROUTE } from './code.ts'
import { requireSourceConditions, sourceComparison } from './comparison.ts'
import { describe } from './context.ts'
import { TrainingError } from './error.ts'
import { inspect, monthOf, saveInspection, type Inspection } from './inspect.ts'
import { TrainingRecord, type Run } from './record.ts'
import { reviewSample } from './review-sample.ts'
import { briefPath, type Follower, type Progress, type Runs } from './runs.ts'
import { judge, report, unconfirmable, type Judged, type Report } from './score.ts'
import { divideForSession, verifiedParts } from './split.ts'
import { readTable } from './table.ts'
import { learningSummary, textRelease } from './teaching.ts'

const TEMPLATE_FOLDER = fileURLToPath(new URL('../../skills/eidolon-training/templates/', import.meta.url))
/** Folders of training code that a record can start from. */
export const TEMPLATES = ['text-route', 'text-classify-small'] as const
/** Maximum number of self-test examples on a workspace page. */
export const MOST_SHOWN_ROWS = 10
const LONGEST_CELL = 2000
const LONGEST_INPUT = 300
const SHORT_CELL = 40

const cut = (text: string, most: number): string => text.length > most ? `${text.slice(0, most)}…` : text

/**
 * Check a table.
 * @param folder - the working directory.
 * @param args - the file, optional filters and task columns, and training row numbers to preview.
 * @param record - the training record used to locate the previewed version.
 * @returns aggregate source statistics or a preview of the current brief's training split.
 */
export function inspectTable(
  folder: string, args: { file: string; input?: readonly string[]; answer?: string; filters?: readonly Filter[]; rows?: readonly number[] },
  record?: TrainingRecord,
): Inspection {
  const table = readTable(resolve(folder, args.file))
  return inspect(table, args, record)
}

/**
 * @param folder - the active workspace.
 * @param args - authorized file and check settings.
 * @param record - originating Session.
 * @returns the inspection and a reference to its aggregate counts for the exact population inspected.
 */
export async function checkSource(folder: string, args: Parameters<typeof inspectTable>[1], record: TrainingRecord) {
  const table = readTable(resolve(folder, args.file))
  const result = inspect(table, args, record)
  return { result, check: await saveInspection(record, folder, args, table.digest, result) }
}

interface Difference { field: string; from?: unknown; to?: unknown }

/** The fields that differ, and the files whose content does. */
function differences(from: Brief, to: { readonly draft: Brief['draft']; readonly facts: Pick<Facts, 'file' | 'code'> }): Difference[] {
  return [
    ...changes(from.draft, to.draft),
    ...from.facts.file === to.facts.file ? [] : [{ field: 'content of the table' }],
    ...from.facts.code === undefined || from.facts.code === to.facts.code ? [] : [{ field: 'content of the training code' }],
  ]
}

/** What writing a version reports. */
export interface BriefWritten {
  version: number
  based_on?: number
  preserve_from_run?: string
  /** What differs from the version it was changed from; absent for the first version. */
  changed?: Difference[]
  /** Present when the method is described differently although it does the same. */
  warning?: string
  brief: string[]
  /** What still keeps this version from being trained. */
  open: string[]
  /** Limits that the acceptance rows cannot confirm even without a mistake, with the rows that count and the rows needed. */
  too_few_rows_to_confirm?: ReturnType<typeof unconfirmable>
  note: string
}

/** The changes of one call, the version to start from when it is not the newest, and training code to copy first. */
export type BriefChange = Omit<Amendment, 'method'> & {
  based_on?: number
  preserve_from_run?: string
  method?: NonNullable<Amendment['method']> & { template?: typeof TEMPLATES[number]; minutes?: number }
}

/** Resolve missing directories below the nearest existing parent and pin the physical destination across approval. */
function templateDestination(folder: string, code: string, expected?: string): string {
  const failure = expected === undefined ? 'BRIEF_INVALID' : 'BRIEF_OUTDATED'
  const message = expected === undefined
    ? 'Choose a new template folder inside the working directory.'
    : 'The template destination changed. Review the folder before saving the brief.'
  if (isAbsolute(code)) throw new TrainingError(message, failure)
  try {
    const root = realpathSync.native(folder)
    const path = resolve(root, code)
    let parent = dirname(path)
    while (parent !== dirname(parent) && !lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent)
    const destination = join(realpathSync.native(parent), relative(parent, path))
    const local = relative(root, destination)
    if (local && !isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep)
      && (expected === undefined || destination === expected)
      && !lstatSync(destination, { throwIfNoEntry: false })) return destination
  } catch (cause) {
    throw new TrainingError(message, failure, { cause })
  }
  throw new TrainingError(message, failure)
}

/**
 * Validate the next version without writing a record or copying code. No example rows are retained for approval.
 * @param record - the current training record.
 * @param args - what to change.
 * @returns the exact candidate, its decision requirement and the result to return only after saving.
 * @throws {TrainingError} when nothing changes, the version to start from is unknown, or a value is not allowed.
 */
export function prepareBrief(record: TrainingRecord, args: BriefChange) {
  const { folder } = record
  const latest = record.brief
  const { based_on: version, preserve_from_run: runId, method: { template, minutes: cap, ...method } = {}, ...rest } = args
  if (cap !== undefined) {
    if (rest.minutes !== undefined) throw new TrainingError('Specify the time limit once.', 'BRIEF_INVALID')
    rest.minutes = cap
  }
  const sourceRun = runId === undefined ? undefined : record.run(runId)
  if (sourceRun && (sourceRun.end?.status !== 'done' || !sourceRun.end.result
    || (version !== undefined && version !== sourceRun.version))) {
    throw new TrainingError('Use a completed run and its original brief version for this comparison.', 'BRIEF_INVALID')
  }
  if (sourceRun && (template !== undefined || Object.keys(rest).some(key => key !== 'chosen_by_agent')
    || Object.keys(method).some(key => key !== 'summary' && key !== 'params'))) {
    throw new TrainingError('Keep the original conditions. Supply only changed method.params and an optional method.summary.', 'BRIEF_INVALID')
  }
  const basedOn = sourceRun?.version ?? version
  const change: Amendment = { ...rest, ...args.method === undefined ? {} : { method } }
  const from = basedOn === undefined ? latest : record.briefs.find(({ version }) => version === basedOn)
  if (basedOn !== undefined && from === undefined) throw new TrainingError(`there is no version ${String(basedOn)}`, 'BRIEF_INVALID')
  if (change.data !== undefined) change.data = briefPath(folder, change.data)
  if (template === 'text-route') {
    if (method.code) throw new TrainingError('The built-in classifier needs no code directory.', 'BRIEF_INVALID')
    method.code = TEXT_ROUTE
    method.gpus ??= 0
  } else if (template !== undefined) {
    method.code ??= template
  }
  if (method.code !== undefined && method.code !== TEXT_ROUTE) method.code = briefPath(folder, method.code)
  const draft = amend(from?.draft, change)
  let copy: { source: string; destination: string } | undefined
  if (template === 'text-classify-small' && draft.method && !existsSync(resolve(folder, draft.method.code))) {
    copy = { source: join(TEMPLATE_FOLDER, template), destination: templateDestination(folder, draft.method.code) }
  }
  const table = readTable(resolve(folder, draft.data.file))
  if (draft.teacher?.gate && !draft.teacher.artifact) {
    throw new TrainingError('Set teacher.artifact to the student weights filename for independent evaluation.', 'BRIEF_INVALID')
  }
  if (draft.teacher && !args.teacher && from?.facts.file !== table.digest) {
    throw new TrainingError('The teacher dataset changed. Provide the new generation details.', 'BRIEF_INVALID')
  }
  if (!draft.teacher && record.briefs.some(previous => previous.draft.teacher && previous.facts.file === table.digest)) {
    throw new TrainingError('This file was generated by a teacher. Keep its origin and review it before student use.', 'BRIEF_INVALID')
  }
  const { facts: ofTable, parts, needsDecision } = divideForSession(table, draft.data, record)
  if (ofTable.train + ofTable.dev + ofTable.test === 0) {
    throw new TrainingError('No usable rows. Check the filters, input and answer columns with train_inspect before saving a brief.', 'BRIEF_INVALID')
  }
  if (draft.method?.code === TEXT_ROUTE) {
    const labels = Object.keys(ofTable.classes ?? {})
    const params = draft.method.params
    const { epochs = 12, priority_label: priority, miss_cost: cost } = params
    if (draft.teacher || draft.method.gpus !== 0 || draft.data.input.length !== 1 || labels.length < 2 || labels.length > 20) {
      throw new TrainingError('Use text-route with one text column, 2–20 recurring supplied labels and no GPU or teacher.', 'BRIEF_INVALID')
    }
    if (Object.keys(params).some(k => !['epochs', 'priority_label', 'miss_cost', 'label_names'].includes(k))
      || typeof epochs !== 'number' || !Number.isInteger(epochs) || epochs < 1 || epochs > 30
      || ((priority !== undefined || cost !== undefined) && (typeof priority !== 'string' || !labels.includes(priority)
        || typeof cost !== 'number' || cost <= 1 || cost > 5))) {
      throw new TrainingError('Use only epochs (1–30), optional label_names and optionally both priority_label and miss_cost (>1 to 5).', 'BRIEF_INVALID')
    }
    if (params.label_names !== undefined) {
      let names: unknown
      try { names = JSON.parse(String(params.label_names)) } catch (_invalid) { names = undefined }
      if (!names || typeof names !== 'object' || Array.isArray(names) || Object.keys(names).length !== labels.length
        || !Object.entries(names).every(([key, name]) => labels.includes(key) && typeof name === 'string' && name.trim() && name.length <= 60)) {
        throw new TrainingError('label_names must be a JSON string mapping each class to its display name.', 'BRIEF_INVALID')
      }
    }
  }
  const comparison = draft.teacher && draft.data.current ? reviewSample(table, draft.data, parts.train).comparison : undefined
  const facts = {
    ...ofTable, ...comparison ? { comparison } : {},
    ...draft.method === undefined ? {} : { code: methodCode(folder, copy?.source ?? draft.method.code, table.digest).digest },
  }
  const changed = from === undefined ? undefined : differences(from, { draft, facts })
  if (from !== undefined && from === latest && changed?.length === 0 && JSON.stringify(from.draft.suggested) === JSON.stringify(draft.suggested)) {
    throw new TrainingError(`nothing differs from version ${String(from.version)}`, 'BRIEF_INVALID')
  }
  const ofMethod = changed?.map(({ field }) => field).filter(field => field.startsWith('method.') || field === 'content of the training code')
  const brief = revise(latest, from, draft, facts)
  if (sourceRun) {
    if (!ofMethod?.some(field => field.startsWith('method.params.'))) {
      throw new TrainingError('A comparison needs a change to a student parameter. Explain the expected improvement first.', 'BRIEF_INVALID')
    }
    brief.sourceRun = sourceRun.id
    requireSourceConditions(record, brief)
  }
  const open = openPoints(brief)
  if (draft.teacher) open.push('Review the teacher examples with train_review. Training requires a separate confirmation.')
  const uncertain = unconfirmable(draft.standard, parts.test)
  const result: BriefWritten = {
    version: brief.version,
    ...brief.basedOn === undefined ? {} : { based_on: brief.basedOn },
    ...brief.sourceRun && { preserve_from_run: brief.sourceRun },
    ...changed === undefined ? {} : { changed },
    ...from?.draft.method !== undefined && ofMethod?.length === 1 && ofMethod[0] === 'method.summary'
      ? { warning: 'Only the description of the method changed. The training code and its parameters are the same, so the model would be trained as before.' }
      : {},
    brief: describe(brief), open, ...uncertain.length === 0 ? {} : { too_few_rows_to_confirm: uncertain },
    note: open.length > 0
      ? 'Not ready to train yet.'
      : `Ready. Only the user's confirmation on the card of train_run starts training${latest === undefined ? '' : '; confirmations of earlier versions no longer count'}.`,
  }
  return { record, brief, result, copy, needsDecision }
}

function stageBrief({ record, brief, result, copy }: ReturnType<typeof prepareBrief>): BriefWritten {
  const { method } = brief.draft
  if (copy && method) {
    const destination = templateDestination(record.folder, method.code, copy.destination)
    try {
      cpSync(copy.source, destination, { recursive: true, force: false, errorOnExist: true })
    } catch (cause) {
      throw new TrainingError('Could not copy the template. Check the destination before trying again.', 'BRIEF_INVALID', { cause })
    }
  }
  if (method && methodCode(record.folder, method.code, brief.facts.file).digest !== brief.facts.code) {
    throw new TrainingError('The training code changed. Review it before saving the brief.', 'BRIEF_OUTDATED')
  }
  record.append({ kind: 'brief', brief })
  return result
}

/**
 * Stage a trusted local edit. Model calls must pass through the DSH decision and saveReviewedBrief.
 * @param record - the current training record.
 * @param args - fields to change.
 * @returns the new version and its remaining requirements.
 */
export function writeBrief(record: TrainingRecord, args: BriefChange): BriefWritten {
  return stageBrief(prepareBrief(record, args))
}

/**
 * @param prepared - the candidate bound to this DSH tool execution.
 * @returns the saved version after rechecking access, revision, table bytes and code.
 * @throws {TrainingError} on changed inputs, before publishing any brief.
 */
export async function saveReviewedBrief(prepared: ReturnType<typeof prepareBrief>): Promise<BriefWritten> {
  const { record, brief } = prepared
  record.checkDispatch()
  let bytes: Buffer
  try {
    bytes = readFileSync(resolve(record.folder, brief.draft.data.file))
  } catch (cause) {
    throw new TrainingError('Cannot recheck the table. Restore the file and review the split again.', 'DATA_UNREADABLE', { cause })
  }
  if (createHash('sha256').update(bytes).digest('hex') !== brief.facts.file) {
    throw new TrainingError('The table changed. Check it again before deciding how to split the rows.', 'BRIEF_OUTDATED')
  }
  const result = stageBrief(prepared)
  await record.commit()
  return result
}

/**
 * Measure a way to answer without a trained model on the self-test rows, and remember it for later comparisons.
 * @param record - the current training record.
 * @param baseline - the way to answer.
 * @returns its scores against the newest version's limits.
 * @throws {TrainingError} without a brief.
 */
export function measureBaseline(record: TrainingRecord, baseline: Baseline): { on: 'self-test'; version: number } & Report {
  const { brief, folder } = record
  if (brief === undefined) throw new TrainingError('write the brief first: the limits decide what is measured', 'BRIEF_NOT_READY')
  const table = readTable(resolve(folder, brief.draft.data.file))
  const { dev } = verifiedParts(table, brief, record).parts
  const predictions = answerWith(baseline, table, dev, brief.draft.data.answer)
  const scores = report(brief.draft.standard, judge(dev, predictions, undefined))
  record.append({ kind: 'baseline', baseline })
  return { on: 'self-test', version: brief.version, ...scores }
}

function summary(run: Run, progress?: Progress) {
  const { id, version, minutes, gpus, memory_gib, end } = run
  const { result } = end ?? {}
  const confirmed = progress && (progress.stage === 'submitted' || progress.stage === 'queued'
    || progress.stage === 'training' || progress.stage === 'acceptance' || progress.stage === 'saving')
  return {
    run: id, version, minutes_limit: minutes, gpus, memory_gib, state: end?.status ?? (confirmed ? 'active' : 'pending'),
    ...!end && { submission: run.submitted || confirmed ? 'acknowledged' : 'unconfirmed' },
    ...end?.seconds === undefined ? {} : { seconds: end.seconds },
    ...end?.error === undefined ? {} : { error: cut(end.error, LONGEST_CELL) },
    ...result === undefined ? {} : { acceptance: result.acceptance.verdict, main: result.acceptance.main },
  }
}

/**
 * Report the record's versions and runs, and one run in detail.
 * @param record - the current training record.
 * @param runs - the runs this Host follows.
 * @param id - the run to detail; the newest when absent.
 * @param follower - who hears the end of a run that nobody follows yet.
 * @returns what is recorded; for a run that has not ended, where it is now.
 */
export function status(record: TrainingRecord | undefined, runs: Runs, id: string | undefined, follower: Follower): Record<string, unknown> {
  if (record?.brief === undefined) return { note: 'This Session has no training brief yet.' }
  const { briefs } = record
  const versions = briefs.map((brief, index) => {
    const before = briefs.find(({ version }) => version === brief.basedOn) ?? briefs[index - 1]
    return {
      version: brief.version, standard_version: brief.standardVersion,
      ...brief.basedOn === undefined ? {} : { based_on: brief.basedOn },
      ...brief.sourceRun && { preserve_from_run: brief.sourceRun },
      changed: before === undefined ? ['first version'] : differences(before, brief).map(({ field }) => field),
    }
  })
  const all = record.runs
  if (all.length === 0) return { versions, runs: [], learning: learningSummary(record, record.brief), note: 'No run yet.' }
  const run = record.run(id)
  if (run.end !== undefined) {
    const { result } = run.end
    const brief = briefs.find(item => item.version === run.version)!
    const comparison = sourceComparison(record, run)
    return {
      versions, runs: all.map(item => summary(item, item.end ? undefined : runs.progress(record, item.id))), ...comparison && { comparison },
      detail: { ...summary(run), ...result, textRelease: textRelease(record, brief, run), learning: learningSummary(record, brief, run.id) },
    }
  }
  if (record.sessionId === run.authorization?.sessionId) runs.resume(record, follower)
  const progress = runs.progress(record, run.id)
  const detail = summary(run, progress)
  let note = 'The original call is active. Wait for the background update. Do not poll or submit it again.'
  if (detail.state === 'pending') {
    note = detail.submission === 'acknowledged'
      ? 'The site acknowledged this call. Its current outcome is unknown. Check the original run only. Do not resubmit.'
      : 'The local order exists but the site has not confirmed the training call. Do not claim that it started. Do not resubmit.'
    if (!progress) note += ' Reconnect to the original site in the initiating Session to check this run.'
  }
  return {
    versions, runs: all.map(item => item.id === run.id ? detail : summary(item)),
    detail: {
      ...detail, started: run.created,
      ...progress && { stage: progress.stage, seconds: progress.seconds, line: progress.line },
      note,
    },
  }
}

/**
 * @param rows - predictions judged on the self-test partition.
 * @param answer - optional right answer to narrow the examples to.
 * @returns wrong predictions made without manual review.
 */
export function mistakes(rows: readonly Judged[], answer?: string): Judged[] {
  return rows.filter(row => !row.manual && row.output !== row.answer && (answer === undefined || row.answer === answer))
}

/**
 * @param row - a self-test example.
 * @returns the same short preview used in the training tool.
 */
function shortInput(row: Judged): string { return cut(row.input, LONGEST_INPUT) }

/**
 * @param value - a self-test answer or prediction.
 * @returns a bounded preview with an ellipsis for longer values.
 */
function shortAnswer(value: string): string { return cut(value, LONGEST_CELL) }

/**
 * @param row - one self-test mistake selected for review.
 * @returns the bounded example without unrelated columns or aggregate results.
 */
export function previewMistake(row: Judged) {
  return {
    row: row.id, input: shortInput(row), right: shortAnswer(row.answer), model: shortAnswer(row.output),
    ...row.confidence === undefined || row.confidence < 0 || row.confidence > 1 ? {} : { confidence: row.confidence },
  }
}

/**
 * Show where a finished run answered the self-test wrongly.
 * @param record - the current training record.
 * @param runs - reads the run's answers.
 * @param args - the run, optional source record numbers, right answer and example limit.
 * @returns only matching mistakes for a row selection, otherwise a summary and examples with their other columns.
 * @throws {ToolArgsError} when the selected row numbers exceed one page.
 */
export function errors(
  record: TrainingRecord, runs: Runs, args: { run?: string; rows?: readonly number[]; answer?: string; limit?: number },
): Record<string, unknown> {
  if (args.rows !== undefined && args.rows.length > MOST_SHOWN_ROWS) {
    throw new ToolArgsError([`request up to ${String(MOST_SHOWN_ROWS)} source records per call`])
  }
  const run = record.run(args.run)
  const { rows, table, brief } = runs.selfTest(record, run)
  const wrong = mistakes(rows, args.answer)
  if (args.rows !== undefined) {
    const requested = new Set(args.rows)
    const matches = wrong.filter(row => requested.has(row.id))
    const limit = Math.max(0, args.limit ?? MOST_SHOWN_ROWS)
    return { run: run.id, version: brief.version, on: 'self-test', examples: matches.slice(0, limit).map(previewMistake) }
  }
  const pairs = [...Map.groupBy(wrong, row => `${row.answer} -> ${row.output}`)].map(([pair, same]) => [pair, same.length] as const)
  const shown = new Set([...brief.draft.data.input, brief.draft.data.answer])
  const month = monthOf(table)
  const byMonth = month === undefined ? undefined : Map.groupBy(rows, row => month(table.rows[row.id - 1]!) ?? 'no date')
  return {
    run: run.id, on: 'self-test', of: rows.length, handed_to_a_person: rows.filter(row => row.manual).length, wrong: wrong.length,
    right_answer_then_model_answer: Object.fromEntries(pairs.toSorted((a, b) => b[1] - a[1])),
    ...byMonth === undefined || wrong.length === 0 ? {} : {
      wrong_of_all_by_month: Object.fromEntries([...byMonth].toSorted(([a], [b]) => a < b ? -1 : 1)
        .map(([key, same]) => [key, `${String(same.filter(row => wrong.includes(row)).length)} of ${String(same.length)}`])),
    },
    examples: wrong.slice(0, args.limit ?? MOST_SHOWN_ROWS).map(row => ({
      row: row.id, input: shortInput(row), right: row.answer, model: row.output,
      ...row.confidence === undefined ? {} : { confidence: row.confidence },
      other_columns: Object.fromEntries(Object.entries(table.rows[row.id - 1]?.cells ?? {}).filter(([key, cell]) => !shown.has(key) && cell.length <= SHORT_CELL)),
    })),
    note: 'Before changing the method, check whether the right answers of these rows are themselves wrong.',
  }
}
