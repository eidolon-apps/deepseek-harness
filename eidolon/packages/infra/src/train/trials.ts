/** The list of trials, its ranking and the suggested next step. All of it is derived from published records. */

import type { MediaType } from '../shared/media.ts'
import { isDeepStrictEqual } from 'node:util'
import type { Trial, TrialFailure, TrialGuard, TrialObjective, TrialReview, TrialSample, TrialSeries } from '../shared/trials.ts'
import type { TrainingRecord } from './record.ts'
import type { TrialHistory, TrialVersion } from './history.ts'

/** What this Host currently knows about a run beyond its record. */
export interface RunObserver {
  /** Whether this Host follows the call right now. */
  has(run: string): boolean
  /** The last observed stage. A run that is no longer followed may still have one from its local markers. */
  get?(run: string): {
    progress: string; series?: readonly TrialSeries[] | undefined; seconds?: number | undefined
    /** The last line the program printed. Untrusted text. */
    line?: string | undefined
    /** Share of the new data that arrived on the site, while it is sent. */
    percent?: number | undefined
  } | undefined
  /** Whether the program's output is stored on this Host. */
  log?(run: string): boolean
}

/** Reads the private output of one exact attempt from its order folder. */
export interface TrialSource {
  /**
   * @param record - authorized record that contains the attempt.
   * @param value - version the attempt belongs to.
   * @param run - exact attempt, current or earlier.
   * @param page - first sample row and the number of rows.
   * @returns the stored output, or nothing when this Host holds none. Never another attempt's output.
   */
  evidence(record: TrainingRecord, value: TrialVersion, run: string, page: { offset: number; limit: number }): Promise<{
    readonly log?: string | undefined
    readonly samples?: { readonly total: number; readonly offset: number; readonly rows: readonly TrialSample[] } | undefined
  } | undefined>

  /**
   * @param record - authorized record that contains the attempt.
   * @param value - version the attempt belongs to.
   * @param run - exact attempt, current or earlier.
   * @param path - file that one of its samples shows.
   * @returns the copy kept on this Host, checked against the receipt, or nothing when there is none.
   */
  media(record: TrainingRecord, value: TrialVersion, run: string, path: string): { readonly type: MediaType; readonly data: Uint8Array } | undefined
}

/** Verified private copies of saved results. Disposal deletes them. */
export interface Retrieved extends AsyncDisposable {
  /** In the requested order. `local` is an absolute path in a private folder of this Host. */
  readonly files: readonly { readonly path: string; readonly local: string }[]
}

/** Copies saved results of one exact attempt from the site to this Host, without compute. */
export interface TrialFiles {
  /**
   * @param record - authorized record that contains the attempt.
   * @param value - version the attempt belongs to.
   * @param run - exact attempt, current or earlier.
   * @param paths - files named by the receipt of that attempt.
   * @param signal - cancellation of the calling tool.
   * @returns copies whose size and digest match the receipt.
   * @throws {TrainingError} when the attempt, its site or any file does not match. No partial copy remains.
   */
  retrieve(record: TrainingRecord, value: TrialVersion, run: string, paths: readonly string[], signal: AbortSignal): Promise<Retrieved>
}

/** One line of the list with the versions it replaced, oldest first. */
interface Row {
  shown: TrialVersion
  readonly before: TrialVersion[]
}

/** @param version - saved trial. @param run - attempt, or nothing for a reported result. @returns its verdicts, oldest first. */
function reviewsOf(version: TrialVersion, run: string | undefined) {
  return (version.conclusions ?? []).filter(row => row.run === run).map(row => row.review)
}

function within({ min, max }: TrialGuard, value: number | undefined): boolean {
  return value !== undefined && (min === undefined || value >= min) && (max === undefined || value <= max)
}

/** A conclusion stays with the numbers it judged. It survives a correction of the wording and not one of the numbers. */
function recorded({ shown, before }: Row): { reviews: TrialReview[]; replaced: NonNullable<Trial['replaced']>[number][] } {
  const replaced: NonNullable<Trial['replaced']>[number][] = []
  let reviews: TrialReview[] = []
  for (const [index, value] of [...before, shown].entries()) {
    const prior = before[index - 1]
    if (prior && !isDeepStrictEqual(prior.trial.reported, value.trial.reported)) {
      const review = reviews.at(-1)
      replaced.push({ version: prior.trial.version, at: prior.at ?? '', metrics: prior.trial.reported ?? [], ...review && { review } })
      reviews = []
    }
    reviews.push(...reviewsOf(value, undefined))
  }
  return { reviews, replaced }
}

function trialOf(history: TrialHistory, row: Row, number: number, observed: RunObserver | undefined, versionOf: (from: { id: string; version: number }) => number): Trial {
  const { shown: version } = row
  const { trial, start, outcome, previous } = version
  const { id, title, hypothesis, change, basedOn, program, reported, purpose } = trial
  const run = start?.run
  const live = run && !outcome ? observed?.get?.(run) : undefined
  const result = outcome && 'result' in outcome ? outcome.result : undefined
  const metrics = reported ?? result?.metrics ?? []
  const measured = (name: string | undefined) => metrics.find(row => row.name === name)?.value
  const value = purpose ? undefined : measured(history.objective?.metric)
  const { reviews, replaced } = reported ? recorded(row) : { reviews: reviewsOf(version, run), replaced: [] }
  const review = reviews.at(-1)
  const seconds = outcome ? outcome.seconds : live?.seconds
  const series = result?.series ?? live?.series
  const failure = outcome?.failure
  // The trial it started from is already named. A result can supply several files.
  const uses = [...new Map(program?.uses?.filter(use => use.id !== basedOn?.id).map(use => [use.id, { id: use.id, version: versionOf(use) }])).values()]
  let status: Trial['status'] = history.open.has(id) ? 'blocked' : 'ready'
  if (run) status = observed?.has(run) ? 'running' : 'pending'
  if (reported) status = 'done'
  if (outcome) status = outcome.status
  // An unmeasured limit counts as crossed, so a program cannot pass by leaving the number out. A trial without the measure itself, such as
  // one from before the measure changed, is not ranked and crosses only what it reported.
  const comparable = measured(history.objective?.metric) !== undefined
  const breaches = status === 'done' && purpose !== 'check' && purpose !== 'try' ? history.objective?.guards?.filter((row) => {
    const found = measured(row.metric)
    return !within(row, found) && (comparable || found !== undefined)
  }).map(row => row.metric) : undefined
  return {
    id, version: trial.version, number, title, hypothesis, ...change && { change }, ...basedOn && { basedOn: { ...basedOn, version: versionOf(basedOn) } },
    origin: !reported ? 'infra' : trial.reportedFrom === 'local' ? 'local' : 'reported', ...purpose && { purpose },
    status, ...status === 'ready' && version.declined && { declined: version.declined }, at: start?.at ?? version.at ?? '',
    ...run && { run }, ...live && { stage: live.progress }, ...live?.line && { line: live.line }, ...live?.percent !== undefined && { percent: live.percent }, ...seconds !== undefined && { seconds },
    ...program && { gpus: program.gpus, limit: program.seconds }, ...uses.length && { uses }, metrics, ...series && { series }, ...value !== undefined && { value },
    ...breaches?.length && { breaches }, ...failure && { failure }, files: result?.files.map(({ path, bytes }) => ({ path, bytes })) ?? [], missing: result?.missing ?? [],
    ...result?.samples && { samples: result.samples }, ...run && observed?.log?.(run) && { log: true as const },
    ...review && { review }, ...reviews.length > 1 && { corrected: reviews.slice(0, -1) }, ...replaced.length && { replaced },
    ...previous?.length && { earlier: previous.map(({ start: prior, outcome: receipt }) => {
      const { failure: reason } = receipt
      return { run: prior.run, status: receipt.status === 'stopped' ? 'stopped' as const : 'failed' as const, ...reason && { failure: reason } }
    }) },
  }
}

function better(objective: TrialObjective, value: number, than: number): boolean {
  return objective.direction === 'max' ? value > than : value < than
}

const finalOf = (trials: readonly Trial[], trial: Trial) => trials.findLast(row =>
  row.purpose === 'final' && row.status === 'done' && row.basedOn?.id === trial.id && row.basedOn.version === trial.version)

/** The attempt whose numbers place a trial. One that was chosen by another measure has only its final test to compare. */
const judgedBy = (trials: readonly Trial[], trial: Trial) => trial.purpose || trial.value !== undefined ? trial : finalOf(trials, trial) ?? trial

const measuredBy = (objective: TrialObjective | undefined, trial: Trial) => trial.metrics.find(row => row.name === objective?.metric)?.value

/**
 * Whether a final test only repeats the numbers of the trial it checks. Other metrics, such as the time taken, say nothing about the data.
 * @returns the objective's metric and the guards both report, when all are equal and not all are whole numbers. Otherwise nothing.
 */
function repeated(objective: TrialObjective | undefined, trial: Trial, tested: Trial): string[] {
  const read = ({ metrics }: Trial, name: string) => metrics.find(row => row.name === name)?.value
  const names = [...new Set([objective?.metric, ...objective?.guards?.map(row => row.metric) ?? []])]
    .filter(name => name !== undefined).filter(name => read(trial, name) !== undefined && read(tested, name) !== undefined)
  const same = names[0] === objective?.metric && names.every(name => read(trial, name) === read(tested, name))
  return same && names.some(name => !Number.isInteger(read(trial, name))) ? names : []
}

/**
 * Results within every limit that were kept or not judged yet, wherever they were measured. An inconclusive one shows nothing to build on.
 * Of equal results the first is the best, because a change without a gain is none, unless the work ended with a later one.
 */
function leader(objective: TrialObjective | undefined, trials: readonly Trial[]) {
  const accepted = ({ status, review }: Trial) => status === 'done' && (!review || review.verdict === 'keep')
  let best: { readonly trial: Trial; readonly value: number } | undefined
  for (const trial of trials) {
    const judged = judgedBy(trials, trial)
    const value = trial.purpose ? undefined : measuredBy(objective, judged)
    if (value === undefined || judged.breaches || !accepted(trial) || !accepted(judged)) continue
    if (!best || better(objective!, value, best.value) || (value === best.value && trial.review?.done)) best = { trial, value }
  }
  return best
}

/**
 * List every trial once, oldest first. Each version that ran on Infra keeps its own row. Edits made before a run and corrections
 * of recorded numbers replace the row in place, so a number never moves to another trial.
 * @param history - validated record.
 * @param observed - live calls and stored output on this Host.
 * @returns the rows shown to people and the agent. Without an objective no row is the best.
 */
export function trialsOf(history: TrialHistory, observed?: RunObserver): Trial[] {
  const rows: Row[] = []
  const last = new Map<string, Row>()
  for (const version of history.versions) {
    const current = last.get(version.trial.id)
    if (current && !current.shown.start) {
      current.before.push(current.shown)
      current.shown = version
      continue
    }
    const row = { shown: version, before: [] }
    rows.push(row)
    last.set(version.trial.id, row)
  }
  /** A trial can start from a version that was replaced since. It points to the row that took its place. */
  const versionOf = ({ id, version }: { id: string; version: number }) => rows.find(({ shown, before }) =>
    shown.trial.id === id && before.some(row => row.trial.version === version))?.shown.trial.version ?? version
  const trials = rows.map((row, index) => trialOf(history, row, index + 1, observed, versionOf))
  const best = leader(history.objective, trials)
  return trials.map((trial) => {
    const tested = finalOf(trials, trial)
    const value = tested && measuredBy(history.objective, tested)
    return {
      ...trial, ...trial === best?.trial && { best: true as const },
      ...value !== undefined && { final: { id: tested!.id, version: tested!.version, value, ...repeated(history.objective, trial, tested!).length && { unchanged: true as const } } },
    }
  })
}

const change = (value: number, from: number) => Number((value - from).toPrecision(6))

/** @returns metrics in % that came as a share of one although their limits are above one. A value below 1 % looks the same, so this is a question and never a correction. */
function sharesOf({ guards = [], ...main }: TrialObjective, { metrics }: Trial): string[] {
  return [{ ...main, bounds: [main.baseline, main.target] }, ...guards.map(row => ({ ...row, bounds: [row.min, row.max] }))].filter(({ metric, unit, bounds }) => {
    const value = metrics.find(row => row.name === metric)?.value
    return unit === '%' && value !== undefined && value > 0 && value <= 1 && bounds.some(bound => bound !== undefined && bound > 1)
  }).map(row => row.metric)
}

/**
 * Compare one trial with the current solution and with the best of the others.
 * @param objective - the measure to rank by.
 * @param trials - every row of the conversation.
 * @param trial - the row to place.
 * @returns signed differences in the metric's own unit, or nothing without a comparable value.
 */
export function standing(objective: TrialObjective | undefined, trials: readonly Trial[], trial: Trial) {
  const judged = judgedBy(trials, trial)
  const value = trial.purpose ? undefined : measuredBy(objective, judged)
  if (!objective || value === undefined) return
  const { metric, direction, baseline, target, guards } = objective
  const against = (from: number) => ({ value: from, change: change(value, from), better: better(objective, value, from) })
  const rival = leader(objective, trials.filter(row => row !== trial))
  const shares = sharesOf(objective, judged)
  return {
    metric, direction, value, ...judged !== trial && { measuredBy: judged.id }, ...trial.origin !== 'infra' && { origin: trial.origin },
    ...baseline !== undefined && { vsBaseline: against(baseline) },
    ...rival && { vsBest: {
      id: rival.trial.id, ...against(rival.value),
      ...rival.trial.origin !== trial.origin && { origin: rival.trial.origin, caution: 'Measured in another place, perhaps on other data or settings. Say so when you compare the two.' },
    } },
    ...trial.best && { best: true as const },
    ...judged.breaches && { limitsCrossed: guards!.filter(row => judged.breaches!.includes(row.metric)).map(({ metric: name, min, max }) => {
      const actual = judged.metrics.find(row => row.name === name)?.value
      return { metric: name, ...actual === undefined ? { missing: true as const } : { value: actual }, ...min !== undefined && { min }, ...max !== undefined && { max } }
    }) },
    ...shares.length && { caution: `${shares.join(', ')} should be in %, but the value is not above 1. If 0.94 means 94 %, the target, the limits and what the user sees are wrong. Let the program report 94 and start this trial again before the next one.` },
    ...target !== undefined && { target: { value: target, reached: !judged.breaches && (value === target || better(objective, value, target)) } },
  }
}

/** @param trials - every row. @returns finished runs since the best one, a sign that the direction is exhausted. */
export function withoutProgress(trials: readonly Trial[]): number {
  const best = trials.findIndex(row => row.best)
  return best < 0 ? 0 : trials.slice(best + 1).filter(row => row.origin !== 'reported' && !row.purpose && row.status === 'done').length
}

/**
 * What the conversation has spent on trials, so that an agreed number of runs or budget can be checked.
 * @param history - validated record.
 * @returns runs including failed, repeated and local ones, and the time that receipts report. Trying a result adds its time and is no run.
 */
export function spent(history: TrialHistory): { runs: number; failed: number; seconds: number; gpuSeconds: number } {
  const total = { runs: 0, failed: 0, seconds: 0, gpuSeconds: 0 }
  for (const { trial: { program, purpose }, start, outcome, previous = [] } of history.versions) {
    if (!program) continue
    const research = purpose !== 'try'
    if (research) total.runs += previous.length + Number(!!start)
    for (const receipt of [...previous.map(row => row.outcome), ...outcome ? [outcome] : []]) {
      if (research && receipt.status !== 'done') total.failed += 1
      const { seconds = 0 } = receipt
      total.seconds += seconds
      total.gpuSeconds += seconds * program.gpus
    }
  }
  // A correction is another version of the same local run.
  total.runs += [...history.latest.values()].filter(({ trial }) => trial.reportedFrom === 'local').length
  return { ...total, seconds: Math.round(total.seconds), gpuSeconds: Math.round(total.gpuSeconds) }
}

/** Checks in a row after which the answer suggests a trial that is ranked. */
const MANY_CHECKS = 2

/** @returns how many of the latest finished runs, in the order they ran, were checks. What the user tried in between makes no difference. */
function checksInRow(trials: readonly Trial[]): number {
  const latest = trials.filter(row => row.status === 'done' && row.origin !== 'reported' && row.purpose !== 'try').toSorted((a, b) => b.at.localeCompare(a.at))
  const other = latest.findIndex(row => row.purpose !== 'check')
  return other < 0 ? latest.length : other
}

const OUT_OF_MEMORY = 'The program ran out of memory. Raise memoryGiB, or read the data in parts. When the GPU memory is full, use smaller batches or a smaller model.'
const repairs: Record<TrialFailure['reason'], string> = {
  program: 'The program exited with an error. Read its output and the whole program, fix every mistake of that kind, then start this id again with the same data files and limits.',
  timeout: 'Time ran out. Raise seconds or do less work, and save checkpoints along the way.',
  memory: 'The container was ended, usually because it ran out of memory. Raise memoryGiB, or read the data in parts.',
  setup: 'The environment could not be installed. The output names the package. Correct packages, system or python, then start this id again with the same data files and limits.',
  output: 'A declared output is missing or invalid. metrics.json must map names to finite numbers. Fix the program, then start this id again with the same data files and limits.',
  lost: 'The site no longer holds the result. Use retry to run the same files again.',
  platform: 'Eidolon Infra failed, not the program. Use retry to run the same files again.',
  denied: 'The site refused the job. Check access and resource limits before trying again.',
  interrupted: 'The run ended before anything was submitted, so it used no compute. Use retry to run the same files again.',
}

/**
 * @param objective - the measure to rank by.
 * @param trials - every row of the conversation.
 * @param trial - the row to act on.
 * @param reached - whether its value meets the target.
 * @returns one next step in plain words. It never grants permission to run.
 */
export function nextStep(objective: TrialObjective | undefined, trials: readonly Trial[], trial: Trial, reached = false): string {
  if (trial.failure) return trial.failure.exitCode === 137 ? OUT_OF_MEMORY : repairs[trial.failure.reason]
  switch (trial.status) {
    case 'running': return `${trial.gpus ? `This run asks for ${String(trial.gpus)} GPU and starts when one is free. ` : ''}Wait for the notification. Do not poll.`
    case 'pending': return 'The outcome is unknown. The plugin keeps checking this run and records how it ended. Use follow only if the user asks. Never start it again before it is confirmed.'
    case 'blocked': return 'An earlier run of this id is still open. Follow or stop it before starting.'
    case 'ready': return 'Saved and not run. Start it when the user asks for a run.'
    case 'stopped': return 'Stopped before a result. Use retry for the same files or start with changes.'
    case 'failed': return trial.missing.length ? repairs.output : 'The cause is not known. Read the output. If it does not say, tell the user that the cause is unknown.'
    case 'done': break
  }
  if (trial.purpose === 'try') {
    return `${trial.samples ? 'Read it, then show' : 'It wrote no samples.jsonl, so there is nothing to show. Let the program write one line per input. Then show'} the user every answer, beside the current solution's if it ran too. `
      + 'Ask which answers are wrong and what would be right. Save what they say with conclude. It is the reason for the next change, and these inputs count as seen. A few inputs give no score.'
  }
  if (trial.purpose === 'check') {
    const checks = checksInRow(trials)
    return (trial.review ? '' : 'Say in one sentence what it showed, in conclusions of the next start or with conclude, so that the user can follow. ')
      + 'Its numbers show nothing about the goal, so do not report them as progress. Start the real trial when the user wants a result.'
      + (trial.metrics.some(row => row.name === objective?.metric) ? ' If they came from the full data, run it once with purpose compare. Only then they are ranked and count as progress.' : '')
      + (checks < MANY_CHECKS ? '' : ` The last ${String(checks)} runs were checks, so the user sees no result yet. Run the next one with purpose compare${objective ? `, and let it report "${objective.metric}"` : ' and name the measure in objective'}.`)
  }
  const crossed = trial.breaches ? `It crosses or does not report a limit: ${trial.breaches.join(', ')}. ` : ''
  const same = trial.purpose === 'final' && trials.find(({ final }) => final?.unchanged && final.id === trial.id && final.version === trial.version)
  if (same) {
    const names = repeated(objective, same, trial).map(name => `"${name}"`).join(', ')
    return `${crossed}These numbers are exactly those of "${same.id}": ${names}. They were probably measured on the same data. ${trial.review
      ? 'Unless your conclusion says why new data gave the same numbers, measure again on the data kept apart, or tell the user that the result is not confirmed on new data.'
      : 'Make the program write the results on the data kept apart under the same names, conclude this run as inconclusive and measure once more under this id. If the data was new and the numbers only happen to be equal, say so in the conclusion.'}`
  }
  // A conclusion under an earlier measure ended the work under that measure only.
  if (trial.review?.done && (!objective || trial.purpose || trial.value !== undefined || trial.final)) return 'The work ends here. Tell the user the result and stop.'
  if (!objective) return 'Set an objective so that trials can be ranked, then conclude.'
  if (trial.purpose === 'final') {
    if (!trial.metrics.some(row => row.name === objective.metric)) return `The final test has no "${objective.metric}". Report it under the same name as the trial it checks.`
    return `${crossed}${trial.review ? 'Tell' : 'Conclude, then tell'} the user this as the final result of "${trial.basedOn!.id}". Never use it to choose between trials.`
  }
  if (trial.value === undefined && !trial.final) {
    if (trial.review) return `It has no "${objective.metric}", so it is not ranked and does not count for the target. That is right for a trial from before the measure changed. Its other scores cannot be compared with the new ones.`
    return trial.origin === 'infra' ? `metrics.json has no "${objective.metric}" at its top level. Let the program write it there and start this id again with the same data files and limits, or change the objective.`
      : `The result has no "${objective.metric}". Record it again with all numbers or change the objective.`
  }
  if (crossed && !trial.review) return `${crossed}It cannot be the best. Conclude, then fix that first.`
  if (trial.review) return reached ? 'The target is met. Tell the user the result and what it was not tested on, and stop.' : trial.review.next ?? 'Choose one next change, or stop.'
  return reached ? 'The target is met. If the user wants to put it to use, conclude and measure it once on independent inputs, in a trial with purpose final. Otherwise conclude with done, tell the user the result and what it was not tested on, and stop.' : 'Conclude with keep, discard or inconclusive. Then change one thing, or stop.'
}

/**
 * Summarize a finished attempt for its background notification.
 * @param history - record after the receipt was published.
 * @param run - the attempt that ended.
 * @returns its place among the trials and one next step, or an empty object when it is not listed.
 */
export function trialOutcome(history: TrialHistory, run: string): object {
  const trials = trialsOf(history)
  const trial = trials.find(row => row.run === run)
  if (!trial) return {}
  const place = standing(history.objective, trials, trial)
  const idle = withoutProgress(trials)
  return {
    number: trial.number, title: trial.title, ...place, ...trial.failure && { failure: trial.failure },
    ...idle && { runsWithoutProgress: idle }, spent: spent(history),
    next: nextStep(history.objective, trials, trial, place?.target?.reached),
  }
}
