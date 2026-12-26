/** What the training tools do, on a project folder. */

import { cpSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { answerWith, type Baseline } from './baseline.ts'
import { amend, changes, openPoints, revise, type Amendment, type Brief, type Facts, type Filter } from './brief.ts'
import { readCode } from './code.ts'
import { describe } from './context.ts'
import { TrainingError } from './error.ts'
import { inspect, monthOf, type Inspection } from './inspect.ts'
import { Project, type Run } from './record.ts'
import { briefPath, type Follower, type Runs } from './runs.ts'
import { judge, report, unconfirmable, type Report } from './score.ts'
import { divide } from './split.ts'
import { readTable } from './table.ts'

const TEMPLATE_FOLDER = fileURLToPath(new URL('../../skills/eidolon-training/templates/', import.meta.url))
/** Folders of training code that a project can start from. */
export const TEMPLATES = ['text-classify-small'] as const
const MOST_SHOWN_ROWS = 10
const LONGEST_CELL = 2000
const LONGEST_INPUT = 300
const SHORT_CELL = 40

const cut = (text: string, most: number): string => text.length > most ? `${text.slice(0, most)}…` : text

/**
 * Check a table.
 * @param folder - the project folder.
 * @param args - the file, optional filters and task columns, and row numbers to show in full.
 * @returns the inspection, with the requested rows.
 */
export function inspectTable(
  folder: string, args: { file: string; input?: readonly string[]; answer?: string; filters?: readonly Filter[]; rows?: readonly number[] },
): Inspection & { shown?: { row: number; cells: Record<string, string> }[] } {
  const table = readTable(resolve(folder, args.file))
  const { input, answer, filters } = args
  const found = inspect(table, { ...filters === undefined ? {} : { filters }, ...input === undefined ? {} : { input }, ...answer === undefined ? {} : { answer } })
  if (args.rows === undefined) return found
  const shown = args.rows.slice(0, MOST_SHOWN_ROWS).flatMap((number) => {
    const row = table.rows[number - 1]
    return row === undefined ? [] : [{ row: number, cells: Object.fromEntries(Object.entries(row.cells).map(([key, cell]) => [key, cut(cell, LONGEST_CELL)])) }]
  })
  return { ...found, shown }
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
  method?: NonNullable<Amendment['method']> & { template?: typeof TEMPLATES[number] }
}

/**
 * Record the next version of the brief. A template is copied into the project folder once; a folder of that name that
 * exists already is used as it is, so that edited code is never overwritten.
 * @param folder - the project folder.
 * @param args - what to change.
 * @returns the new version with what changed and what is open.
 * @throws {TrainingError} when nothing changes, the version to start from is unknown, or a value is not allowed.
 */
export function writeBrief(folder: string, args: BriefChange): BriefWritten {
  const project = Project.open(folder)
  const latest = project.brief
  const { based_on: basedOn, method: { template, ...method } = {}, ...rest } = args
  const change: Amendment = { ...rest, ...args.method === undefined ? {} : { method } }
  const from = basedOn === undefined ? latest : project.briefs.find(({ version }) => version === basedOn)
  if (basedOn !== undefined && from === undefined) throw new TrainingError(`there is no version ${String(basedOn)}`, 'BRIEF_INVALID')
  if (change.data !== undefined) change.data = briefPath(folder, change.data)
  if (template !== undefined) {
    method.code ??= template
    const copy = join(folder, method.code)
    if (!existsSync(copy)) cpSync(join(TEMPLATE_FOLDER, template), copy, { recursive: true })
  }
  if (method.code !== undefined) method.code = briefPath(folder, method.code)
  const draft = amend(from?.draft, change)
  const table = readTable(resolve(folder, draft.data.file))
  const { facts: ofTable, parts } = divide(table, draft.data, project.id)
  const facts = { ...ofTable, ...draft.method === undefined ? {} : { code: readCode(resolve(folder, draft.method.code)).digest } }
  const changed = from === undefined ? undefined : differences(from, { draft, facts })
  if (from !== undefined && from === latest && changed?.length === 0 && JSON.stringify(from.draft.suggested) === JSON.stringify(draft.suggested)) {
    throw new TrainingError(`nothing differs from version ${String(from.version)}`, 'BRIEF_INVALID')
  }
  const ofMethod = changed?.map(({ field }) => field).filter(field => field.startsWith('method.') || field === 'content of the training code')
  const brief = revise(latest, from, draft, facts)
  project.append({ kind: 'brief', brief })
  const open = openPoints(brief)
  const uncertain = unconfirmable(draft.standard, parts.test)
  return {
    version: brief.version,
    ...brief.basedOn === undefined ? {} : { based_on: brief.basedOn },
    ...changed === undefined ? {} : { changed },
    ...from?.draft.method !== undefined && ofMethod?.length === 1 && ofMethod[0] === 'method.summary'
      ? { warning: 'Only the description of the method changed. The training code and its parameters are the same, so the model would be trained as before.' }
      : {},
    brief: describe(brief), open, ...uncertain.length === 0 ? {} : { too_few_rows_to_confirm: uncertain },
    note: open.length > 0
      ? 'Not ready to train yet.'
      : `Ready. Only the user's confirmation on the card of train_run starts training${latest === undefined ? '' : '; confirmations of earlier versions no longer count'}.`,
  }
}

/**
 * Measure a way to answer without a trained model on the self-test rows, and remember it for later comparisons.
 * @param folder - the project folder.
 * @param baseline - the way to answer.
 * @returns its scores against the newest version's limits.
 * @throws {TrainingError} without a brief.
 */
export function measureBaseline(folder: string, baseline: Baseline): { on: 'self-test'; version: number } & Report {
  const project = Project.open(folder)
  const { brief } = project
  if (brief === undefined) throw new TrainingError('write the brief first: the limits decide what is measured', 'BRIEF_NOT_READY')
  const table = readTable(resolve(folder, brief.draft.data.file))
  if (baseline.kind === 'column' && !table.columns.includes(baseline.column)) {
    throw new TrainingError(`the table has no column "${baseline.column}"; it has ${table.columns.join(', ')}`, 'BRIEF_INVALID')
  }
  const { dev } = divide(table, brief.draft.data, project.id).parts
  project.append({ kind: 'baseline', baseline })
  return { on: 'self-test', version: brief.version, ...report(brief.draft.standard, judge(dev, answerWith(baseline, table, dev), undefined)) }
}

function summary(run: Run): Record<string, unknown> {
  const { id, version, minutes, gpus, memory_gib, end } = run
  const { result } = end ?? {}
  return {
    run: id, version, minutes_limit: minutes, gpus, memory_gib, state: end?.status ?? 'active',
    ...end?.seconds === undefined ? {} : { seconds: end.seconds },
    ...end?.error === undefined ? {} : { error: cut(end.error, LONGEST_CELL) },
    ...result === undefined ? {} : { acceptance: result.acceptance.verdict, main: result.acceptance.main },
  }
}

/**
 * Report the project's versions and runs, and one run in detail.
 * @param folder - the project folder.
 * @param runs - the runs this Host follows.
 * @param id - the run to detail; the newest when absent.
 * @param follower - who hears the end of a run that nobody follows yet.
 * @returns what is recorded; for a run that has not ended, where it is now.
 */
export function status(folder: string, runs: Runs, id: string | undefined, follower: Follower): Record<string, unknown> {
  const project = Project.read(folder)
  if (project?.brief === undefined) return { note: 'This folder has no training project yet.' }
  const { briefs } = project
  const versions = briefs.map((brief, index) => {
    const before = briefs.find(({ version }) => version === brief.basedOn) ?? briefs[index - 1]
    return {
      version: brief.version, standard_version: brief.standardVersion,
      ...brief.basedOn === undefined ? {} : { based_on: brief.basedOn },
      changed: before === undefined ? ['first version'] : differences(before, brief).map(({ field }) => field),
    }
  })
  const all = project.runs
  if (all.length === 0) return { versions, runs: [], note: 'No run yet.' }
  const run = project.run(id)
  if (run.end !== undefined) {
    const { result } = run.end
    return { versions, runs: all.map(summary), detail: { ...summary(run), ...result } }
  }
  runs.resume(project, follower)
  const progress = runs.progress(project, run.id)
  return {
    versions, runs: all.map(summary),
    detail: {
      ...summary(run), started: run.created, ...progress,
      note: progress === undefined
        ? 'Nobody follows this run on this computer, so its state is unknown. Do not submit it again.'
        : 'Still going. You are told when it ends; do not wait or ask again by yourself.',
    },
  }
}

/**
 * Show where a finished run answered the self-test wrongly.
 * @param folder - the project folder.
 * @param runs - reads the run's answers.
 * @param args - the run, an optional right answer to narrow to, and how many rows to show.
 * @returns counts of each mix-up, wrong rows of all rows by month when the table has dates, and example rows with their
 *   other columns.
 */
export function errors(folder: string, runs: Runs, args: { run?: string; answer?: string; limit?: number }): Record<string, unknown> {
  const project = Project.open(folder)
  const run = project.run(args.run)
  const { rows, table, brief } = runs.selfTest(project, run)
  const wrong = rows.filter(row => !row.manual && row.output !== row.answer && (args.answer === undefined || row.answer === args.answer))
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
      row: row.id, input: cut(row.input, LONGEST_INPUT), right: row.answer, model: row.output,
      ...row.confidence === undefined ? {} : { confidence: row.confidence },
      other_columns: Object.fromEntries(Object.entries(table.rows[row.id - 1]?.cells ?? {}).filter(([key, cell]) => !shown.has(key) && cell.length <= SHORT_CELL)),
    })),
    note: 'Before changing the method, check whether the right answers of these rows are themselves wrong.',
  }
}
