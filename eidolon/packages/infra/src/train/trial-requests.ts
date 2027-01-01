/** Turns one request of the agent into changes of the record. Every default is chosen here, before anything is saved or approved. */

import { existsSync } from 'node:fs'
import { basename, resolve, sep } from 'node:path'
import type { TrialInput, TrialReview } from '../shared/trials.ts'
import { sizeText } from './approval.ts'
import { TrainingError } from './error.ts'
import { filesBelow, MOST_FILES } from './folders.ts'
import { concludeTrial, saveTrial, setGoal, setObjective, type TrialDraft, type TrialHistory, type TrialVersion } from './history.ts'
import { readLocalBytes } from './local-files.ts'
import { attempts, sha256 } from './order.ts'
import { PYTHON } from './program.ts'
import type { TrainingRecord } from './record.ts'
import { savedFiles, type Attempt } from './trial-files.ts'
import { unestimated, type ReportedResult, type TrialArgs, type TrialLimits } from './trial-parameters.ts'
import { trialsOf } from './trials.ts'

/** Files named in a message. */
const LISTED = 20

/** @param message - what to correct. @throws {TrainingError} always. */
export function invalid(message: string): never { throw new TrainingError('Nothing was saved. ' + message, 'TRIAL_INVALID') }

/** Wording is free text for people. Line breaks and invisible characters are layout, not meaning. */
function line(value: string | undefined): string | undefined {
  return value?.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
}

/** @param value - id as the agent wrote it. @returns the stored id. It is a handle, so spelling differences never cost a call. */
export function handle(value: string | undefined): string | undefined {
  const name = value?.trim().toLowerCase().replace(/[^a-z0-9_-]+/gu, '-').replace(/^-+|-+$/gu, '')
  if (!name) return
  return (/^[a-z]/u.test(name) ? name : 'trial-' + name).slice(0, 64)
}

/** Models name workspace files by absolute path and outputs with their folder. Both identify the same file. */
function relative(value: string, folder: string): string {
  const path = value.trim()
  return (path.startsWith(folder + sep) ? path.slice(folder.length + 1) : path).replace(/^(?:\.\/)+/u, '')
}
/** A program is often named with the results folder in front. It is the same file when only the plain name exists. */
function inputPath(value: string, folder: string): string {
  const path = relative(value, folder)
  const plain = path.replace(/^outputs\//u, '')
  return plain !== path && !existsSync(resolve(folder, path)) && existsSync(resolve(folder, plain)) ? plain : path
}
/** @param value - result as the agent wrote it. @param folder - working directory. @returns its path below outputs/. */
export const outputPath = (value: string, folder: string): string => relative(value, folder).replace(/^outputs\//u, '')

function versionsOf(work: TrialHistory, id: string): TrialVersion[] {
  return work.versions.filter(({ trial }) => trial.id === id).reverse()
}

function known(work: TrialHistory): string {
  const ids = new Set(trialsOf(work).map(row => row.id))
  return ids.size ? `Known trials: ${[...ids].join(', ')}.` : 'There are no trials yet. Create one with start.'
}

/** @param work - the record. @param id - trial id as the agent wrote it. @returns its versions, newest first. @throws {TrainingError} naming the known trials. */
export function trialVersions(work: TrialHistory, id: string | undefined): [TrialVersion, ...TrialVersion[]] {
  const name = handle(id)
  if (!name) invalid(`Name the trial in id. ${known(work)}`)
  const [latest, ...rest] = versionsOf(work, name)
  if (!latest) throw new TrainingError(`There is no trial "${name}". ${known(work)}`, 'RUN_NOT_FOUND')
  return [latest, ...rest]
}

/** @param versions - versions of one trial, newest first. @returns their finished attempts, successful ones first and newest first among equals. */
export function finished(versions: readonly TrialVersion[]): Attempt[] {
  const all = versions.flatMap(value => attempts(value).toReversed().map(({ start: { run }, outcome }) => ({ value, run, outcome })))
  return [...all.filter(row => row.outcome.status === 'done'), ...all.filter(row => row.outcome.status !== 'done')]
}

/** @param versions - versions of one trial, newest first. @param run - exact attempt. @returns the version holding it, or the latest version with any attempt or reported result. */
export function locate(versions: readonly TrialVersion[], run: string | undefined): TrialVersion {
  if (run === undefined) return versions.find(value => value.start || value.trial.reported) ?? versions[0]!
  const found = versions.find(value => value.start?.run === run || value.previous?.some(prior => prior.start.run === run))
  if (!found) throw new TrainingError('This trial has no such run. Read it and copy the run, or omit run for the latest.', 'RUN_NOT_FOUND')
  return found
}

/** @returns the trial to start from, with its best attempt when one has ended. */
function origin(work: TrialHistory, id: string): NonNullable<TrialDraft['basedOn']> {
  const versions = trialVersions(work, id)
  const base = finished(versions)[0]
  const { trial } = base?.value ?? locate(versions, undefined)
  return { id: trial.id, version: trial.version, ...base && { run: base.run } }
}

function savedResults({ work, folder: workspace }: TrainingRecord, uses: NonNullable<TrialArgs['uses']>): TrialInput[] {
  return uses.map(use => {
    const path = outputPath(use.path, workspace)
    const ended = finished(trialVersions(work, use.id))
    const files = (row: Attempt) => savedFiles(row).map(file => file.path)
    for (const row of ended) {
      const folder = path.endsWith('/') ? path : path + '/'
      const exact = !path.endsWith('/') && files(row).includes(path)
      if (!exact && !files(row).some(name => name.startsWith(folder))) continue
      const { id, version } = row.value.trial
      return { id, version, run: row.run, path: exact ? path : folder, as: use.as?.replace(/^(?:\.\/)*(?:inputs\/)?/u, '').replace(/\/$/u, '') || basename(path) }
    }
    const available = [...new Set(ended.flatMap(files))].slice(0, LISTED)
    return invalid(`Trial "${handle(use.id)}" has no saved result "${path}". ${available.length ? `It has ${available.join(', ')}.` : 'It has no saved results.'}`)
  })
}

function entryOf(files: readonly string[], prior: string | undefined): string {
  if (prior && files.includes(prior)) return prior
  const programs = files.filter(name => name.endsWith('.py'))
  if (!programs.length) invalid('Include the Python program in files. Wrap other commands in a .py entry.')
  if (programs.length > 1) invalid(`Name the program to run in entry. Choose one of ${programs.join(', ')}.`)
  return programs[0]!
}

/** @param record - conversation with its directory. @param files - paths to send. @param limit - most bytes together. @returns their digests. @throws {TrainingError} naming what cannot be sent. */
export function digests(record: TrainingRecord, files: readonly string[], limit: number): string[] {
  const sizes: { file: string; bytes: number }[] = []
  const values = files.map(file => {
    try {
      const data = readLocalBytes(resolve(record.folder, file), limit)
      sizes.push({ file, bytes: data.length })
      return sha256(data)
    } catch (cause) {
      throw new TrainingError(`Nothing was saved. Cannot read "${file}". Write it in the working directory first and list its exact path. It must be a regular file of at most ${String(limit)} bytes.`, 'DATA_UNREADABLE', { cause })
    }
  })
  const total = sizes.reduce((sum, { bytes }) => sum + bytes, 0)
  if (total > limit) {
    const largest = sizes.toSorted((a, b) => b.bytes - a.bytes).slice(0, 3).map(({ file, bytes }) => `${file} (${sizeText(bytes)})`)
    throw new TrainingError(`Nothing was saved. The files have ${sizeText(total)} together and one run sends at most ${sizeText(limit)}. The largest are ${largest.join(', ')}. Send less, compress the data, or let the program download public data. The user can raise maxInputBytes on the page of the Eidolon plugin.`, 'TRIAL_INVALID')
  }
  return values
}

/** @returns the trial that the request describes, or nothing when it only sets the goal or the measure. */
function draftOf(record: TrainingRecord, args: TrialArgs, limits: TrialLimits): { draft: TrialDraft; renew?: boolean } | undefined {
  const { work } = record
  const { action } = args
  const words = { title: line(args.title) || undefined, hypothesis: line(args.hypothesis) || undefined, change: line(args.change) }
  const technical = ['files', 'entry', 'outputs', 'packages', 'python', 'system', 'seconds', 'gpus', 'cpus', 'memoryGiB', 'network', 'uses'] as const
  const described = Object.values(words).some(value => value !== undefined) || technical.some(key => args[key] !== undefined)
  if (args.results) invalid('A trial measures its own metrics. Use record for results measured elsewhere.')
  if (action === 'save' && args.id === undefined && !described) return
  const id = handle(args.id) ?? freshId(work)
  const current = versionsOf(work, id)[0]
  const basedOn = args.basedOn === undefined ? undefined : origin(work, args.basedOn)
  if (current?.start && !current.outcome) {
    throw new TrainingError(`"${id}" has a run that is still open. Follow or stop it before changing it, or use another id.`, 'RUN_ACTIVE')
  }
  if (!current && !args.files) invalid(`"${id}" is a new trial. Give title, hypothesis and files. ${known(work)}`)
  const prior = current?.trial.program
  if (current && !prior && !args.files) invalid(`"${id}" is a result that was measured elsewhere and has no program. Name its program in files to run it here.`)
  const named = args.files?.flatMap(name => filesBelow(record.folder, relative(name, record.folder)) ?? [inputPath(name, record.folder)])
  const files = [...new Set(named ?? current?.trial.files ?? [])]
  if (files.length > MOST_FILES) invalid(`files names ${String(files.length)} files, more than ${String(MOST_FILES)}. Pack the data into one archive that the program unpacks.`)
  const entry = args.entry === undefined ? entryOf(files, prior?.entry) : inputPath(args.entry, record.folder)
  if (!files.includes(entry)) files.push(entry)
  const packages = args.packages ?? prior?.packages
  const network = args.network ?? prior?.network
  const uses = args.uses ? savedResults(record, args.uses) : prior?.uses
  const seconds = args.seconds ?? prior?.seconds ?? unestimated(limits)
  const gpus = args.gpus ?? prior?.gpus ?? 0
  const python = args.python ?? prior?.python
  const system = args.system ?? prior?.system
  const cpus = args.cpus ?? prior?.cpus
  const memoryGiB = args.memoryGiB ?? prior?.memoryGiB
  if (seconds > limits.seconds) invalid(`This workspace allows at most ${String(limits.seconds)} seconds per run. Lower seconds or split the work.`)
  if (gpus > limits.gpus) invalid(`This workspace allows at most ${String(limits.gpus)} GPUs per run. Lower gpus.`)
  if (cpus !== undefined && cpus > limits.cpus) invalid(`This workspace allows at most ${String(limits.cpus)} CPU cores per run. Lower cpus.`)
  if (memoryGiB !== undefined && memoryGiB > limits.memoryGiB) invalid(`This workspace allows at most ${String(limits.memoryGiB)} GiB of memory per run. Lower memoryGiB or read the data in parts.`)
  const purpose = purposeOf(args.purpose)
  const measured = (purpose ?? current?.trial.purpose) === 'try' ? 'samples.jsonl' : 'metrics.json'
  const program = {
    entry, outputs: args.outputs?.map(name => outputPath(name, record.folder)) ?? prior?.outputs ?? [measured], seconds, gpus,
    ...cpus !== undefined && { cpus }, ...memoryGiB !== undefined && { memoryGiB },
    ...packages?.length && { packages }, ...python && python !== PYTHON && { python }, ...system?.length && { system }, ...network && { network: true as const }, ...uses?.length && { uses },
  }
  const draft = { id, ...words, basedOn, files, program, purpose }
  if (action !== 'start') return { draft }
  // Wrong fields are reported before missing files, because fixing a field can change which files are needed.
  const same = saveTrial(work, draft) === undefined
  const contents = digests(record, files, limits.bytes)
  if (!current?.start) return { draft }
  if (same && contents.every((digest, index) => digest === current.start!.digests[index])) {
    if (current.outcome?.status === 'done') throw new TrainingError(`"${id}" already ran with these files. Read it, or change something before starting again.`, 'TRIAL_OUTDATED')
    throw new TrainingError(`"${id}" already failed with these files. Fix the cause first. Use retry only to repeat them unchanged.`, 'TRIAL_OUTDATED')
  }
  return { draft, renew: same }
}

/** @returns the stored purpose. An empty text makes a check or a final test a trial to compare. */
function purposeOf(purpose: TrialArgs['purpose']): TrialDraft['purpose'] { return purpose === 'compare' ? '' : purpose }

/** @returns whether an earlier trial was run for comparison, so that a reader needs to know what this one changed. */
function compared(work: TrialHistory, id: string | undefined): boolean {
  const trials = trialsOf(work)
  const own = trials.findIndex(row => row.id === id)
  return trials.slice(0, own < 0 ? undefined : own).some(row => row.origin !== 'reported' && row.purpose !== 'check' && row.purpose !== 'try')
}

/**
 * Refuse a trial or result that also replaces the goal or the measure of research with ranked results. The reader would lose the best
 * result and its target because of one more run. Such a change is a save of its own.
 */
function keepFrame(work: TrialHistory, { goal, objective }: TrialArgs): void {
  const { goal: current, objective: measure } = work
  if (!measure || !trialsOf(work).some(row => row.status === 'done' && (row.value !== undefined || row.final))) return
  const another = objective && line(objective.metric) !== measure.metric
  const redefined = current && line(goal) && line(goal) !== current
  if (!another && !redefined) return
  invalid([
    another && `Leave out objective. "${measure.metric}" ranks the finished trials and stays. To test one of them on other data, use purpose final with basedOn and report the result as "${measure.metric}".`,
    redefined && `Leave out goal. The work keeps "${current}".`,
    `Only when the user asked for something else, set a budget or the measure was wrong, first save the new ${[redefined && 'goal', another && 'objective'].filter(Boolean).join(' and ')} without a trial, and tell the user.`,
  ].filter(Boolean).join(' '))
}

/** A verdict as the agent gives it. */
export interface Judgment { readonly verdict: TrialReview['verdict']; readonly note: string; readonly next?: string | undefined; readonly done?: boolean | undefined }

/**
 * Stage a verdict.
 * @param record - conversation that owns the trial.
 * @param name - trial id as the agent wrote it.
 * @param judgment - the verdict and its reason.
 * @param run - exact attempt. Default: the newest finished one.
 * @returns the judged version.
 */
export function judge(record: TrainingRecord, name: string | undefined, { verdict, note, next, done }: Judgment, run?: string): TrialVersion {
  const versions = trialVersions(record.work, name)
  const value = run === undefined ? versions.find(row => row.outcome || row.trial.reported) ?? versions[0] : locate(versions, run)
  const { trial: { id, version, reported } } = value
  const attempt = run ?? value.start?.run
  if (!reported && !finished([value]).some(row => row.run === attempt)) throw new TrainingError(`"${id}" has no finished run to judge yet.`, 'TRIAL_NOT_READY')
  const step = done ? undefined : line(next)
  const review = concludeTrial(record.work, {
    id, version, ...!reported && attempt && { run: attempt }, verdict, note: line(note) ?? '', ...step && { next: step }, ...done && { done },
  })
  if (review) record.append(review)
  return value
}

/**
 * Stage the conclusions sent with a start. A reader follows the research by what each trial changed and what it showed,
 * so a start names both at once when they are missing. Runs that are still open and repairs of a failed one need neither.
 * Trying a result is no step of the research, so it waits for nothing and nothing waits for it.
 */
function settle(record: TrainingRecord, { id: name, change, purpose, conclusions = [] }: TrialArgs): void {
  for (const { id, ...judgment } of conclusions) judge(record, id, judgment)
  const { work } = record
  const id = handle(name)
  const current = id === undefined ? undefined : versionsOf(work, id)[0]
  const asked = purpose === undefined ? current?.trial.purpose : purposeOf(purpose)
  if (asked === 'try') return
  if (current?.outcome && current.outcome.status !== 'done') return
  const newest = new Map(trialsOf(work).filter(row => row.status === 'done').map(row => [row.id, row]))
  const open = [...newest.values()].filter(row => row.origin !== 'reported' && row.purpose !== 'try' && !row.review)
  const again = !!current?.outcome && current.trial.purpose !== 'check'
  const silent = !asked && !line(change) && (again || (!current?.trial.change && compared(work, id)))
  if (!open.length && !silent) return
  invalid('Send this start again, unchanged except for '
    + [silent && 'change, which says in a few words what differs from the earlier trials',
      open.length && `conclusions on finished trials: ${JSON.stringify(open.map(row => ({ id: row.id, verdict: 'keep, discard or inconclusive', note: row.purpose === 'check' ? 'what it showed' : 'the reason' })))}`,
    ].filter(Boolean).join(', and ') + '.')
}

/** What describes one result. Beside a single result these fields can only mean that result. */
const ABOUT = ['id', 'title', 'hypothesis', 'change', 'basedOn', 'purpose', 'verdict', 'note', 'next', 'done'] as const

/** @param args - a record request. @returns its results, also when a single one was described beside the list. */
export function resultsOf(args: TrialArgs): ReportedResult[] {
  const { results = [] } = args
  const [only, ...more] = results
  if (!only) invalid('Put each measured result in results, for example [{"id": "speed-90", "source": "local", "title": "Slower rotation", "hypothesis": "…", "metrics": {"spread": 2.1}}].')
  const beside = ABOUT.filter(key => args[key] !== undefined)
  if (!more.length) return [{ ...Object.fromEntries(beside.map(key => [key, args[key]])), ...only }]
  if (beside.length) invalid(`Put ${beside.join(', ')} inside the entry of results it belongs to.`)
  if (new Set(results.map(result => handle(result.id))).size < results.length) invalid('Give every result its own id.')
  return results
}

/** Stage one result measured without a run of this plugin, and its conclusion. */
function stageResult(record: TrainingRecord, result: ReportedResult): void {
  const { metrics, verdict, note = '', source, next, done } = result
  const id = handle(result.id) ?? invalid('Name every result in id.')
  const current = versionsOf(record.work, id)[0]
  const title = line(result.title) || undefined
  if (!current && !metrics) invalid(`"${id}" is a new result. Give title, hypothesis and the measured numbers in metrics, for example {"accuracy": 91.2}.`)
  if ((verdict === undefined) !== !note.trim()) invalid(`Give "${id}" both verdict and note, or neither.`)
  const purpose = purposeOf(result.purpose)
  // The agent ran it and has seen the numbers, so it can complete the entry at once.
  if (!current && source === 'local') {
    const silent = !purpose && !line(result.change) && compared(record.work, id)
    if (silent || !verdict) invalid(`Add to "${id}" ${[silent && 'change with what differs from the earlier trials', !verdict && 'verdict and note with your conclusion'].filter(Boolean).join(', and ')}.`)
  }
  const saved = saveTrial(record.work, {
    id, title, hypothesis: line(result.hypothesis) || (current ? undefined : title), change: line(result.change),
    basedOn: result.basedOn === undefined ? undefined : origin(record.work, result.basedOn), reportedFrom: source, purpose,
    reported: metrics && Object.entries(metrics).map(([name, value]) => typeof value === 'number' ? { name, value } : invalid(`metrics.${name} must be a number.`)),
  })
  if (saved) record.append(saved)
  if (verdict) judge(record, id, { verdict, note, next, done })
}

function freshId(work: TrialHistory): string {
  let number = trialsOf(work).length + 1
  while (work.latest.has(`trial-${String(number)}`)) number += 1
  return `trial-${String(number)}`
}

/**
 * Stage everything that a save or a start asks for.
 * @param record - conversation to change.
 * @param args - the request.
 * @param limits - limits of this workspace.
 * @returns id of the saved trial, or nothing when only the goal or the measure was set.
 * @throws {TrainingError} naming every missing part at once.
 */
export function stageTrial(record: TrainingRecord, args: TrialArgs, limits: TrialLimits): string | undefined {
  if (args.conclusions && args.action !== 'start') invalid('conclusions belong to start. Use conclude for one trial.')
  const { draft, renew } = draftOf(record, args, limits) ?? {}
  if (draft) keepFrame(record.work, args)
  if (args.action === 'start') settle(record, args)
  const changed = stageFrame(record, args)
  if (!draft && !changed) invalid('Give a trial, a goal or an objective to save.')
  const saved = draft && saveTrial(record.work, draft, renew)
  if (saved) record.append(saved)
  const current = draft && record.work.latest.get(draft.id)
  if (args.action === 'start' && current?.declined) record.append({ kind: 'answer', id: current.trial.id, version: current.trial.version, declined: false })
  return draft?.id
}

/** Stage the goal and the measure. @returns whether the request named one. */
function stageFrame(record: TrainingRecord, { goal, objective }: TrialArgs): boolean {
  const words = line(goal)
  for (const entry of [words ? setGoal(record.work, words) : undefined, objective && setObjective(record.work, objective)]) if (entry) record.append(entry)
  return !!words || !!objective
}

/**
 * Stage every result with its conclusion, or nothing when one of them is wrong.
 * @param record - conversation to change.
 * @param args - goal and measure sent along.
 * @param results - measured results, oldest first.
 * @returns id of the last one.
 */
export function stageResults(record: TrainingRecord, args: TrialArgs, results: readonly ReportedResult[]): string | undefined {
  keepFrame(record.work, args)
  stageFrame(record, args)
  for (const result of results) {
    try { stageResult(record, result) } catch (error) {
      if (results.length === 1 || !(error instanceof TrainingError)) throw error
      throw new TrainingError(`Nothing was saved. Result "${result.id}": ${error.message.replace('Nothing was saved. ', '')}`, 'TRIAL_INVALID', { cause: error })
    }
  }
  return handle(results.at(-1)?.id)
}

/**
 * @param record - conversation that owns the trial.
 * @param name - trial id as the agent wrote it.
 * @param limit - most bytes together.
 * @returns the ended attempt to repeat with the same files.
 * @throws {TrainingError} when it has a result, may still run or its files changed.
 */
export function retryOf(record: TrainingRecord, name: string | undefined, limit: number) {
  const [{ trial: { id, version, files }, start, outcome }] = trialVersions(record.work, name)
  if (!start) invalid(`"${id}" has not run yet. Use start.`)
  if (!outcome) throw new TrainingError(`The outcome of "${id}" is unknown. Follow it. Never submit it again before it is confirmed.`, 'RUN_ACTIVE')
  if (outcome.status === 'done') throw new TrainingError(`"${id}" already has a result. Read it, or start a changed trial.`, 'TRIAL_OUTDATED')
  if (digests(record, files, limit).some((digest, index) => digest !== start.digests[index])) {
    throw new TrainingError(`The files of "${id}" changed since it failed. Use start with the same id to run the new files.`, 'TRIAL_OUTDATED')
  }
  return { id, version, retryOf: start.run }
}
