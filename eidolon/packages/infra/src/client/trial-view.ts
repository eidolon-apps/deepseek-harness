/** Readings derived from published trials. Nothing here ranks trials again or fills in a missing measurement. */
import type { Trial, TrialGuard, TrialObjective } from '../shared/trials.ts'

/** How a trial ended, or whose turn it is. Each state has its own mark and color. */
export type TrialOutcome = 'keep' | 'discard' | 'inconclusive' | 'done' | 'check' | 'try' | 'failed' | 'stopped' | 'running' | 'pending' | 'approval' | 'declined' | 'ready' | 'blocked'

/** @param trial - one published row. @returns the verdict when there is one, otherwise the recorded status or the refusal to run it. A finished check or try is never judged. */
function outcomeOf(trial: Trial): TrialOutcome {
  const { status, review } = trial
  if (status === 'ready' && trial.declined) return 'declined'
  if (status === 'done' && (trial.purpose === 'check' || trial.purpose === 'try')) return trial.purpose
  return status === 'done' && review ? review.verdict : status
}

/** @param trial - one published row. @returns its key across refreshes. A retry keeps the reader's place. */
export function trialKey({ id, version }: Pick<Trial, 'id' | 'version'>): string {
  return id + '@' + String(version)
}

/** A limit this trial did not keep. Without a measurement the trial left the figure out. */
export interface Crossing {
  readonly guard: TrialGuard
  readonly measured?: number | undefined
}

/** Another trial of the list. */
interface TrialLink {
  readonly key: string
  readonly number: number
}

/** One row with the figures it was judged against at the time. */
export interface TrialRow {
  readonly key: string
  readonly trial: Trial
  readonly outcome: TrialOutcome
  /** Difference from the best result before this trial, or from the starting point. */
  readonly change?: { readonly delta: number; readonly better: boolean; readonly from: 'best' | 'baseline' } | undefined
  /** The best accepted result up to and including this trial. A final test counts when the trial it tested has no comparable figure. */
  readonly best?: number | undefined
  /** The recorded starting point, when it is another trial. A missing record is never replaced by the previous trial. */
  readonly parent?: TrialLink | undefined
  /** Other trials whose results the program reads. */
  readonly uses: readonly TrialLink[]
  /** Limits that keep this trial from being the best, in the order of the objective. */
  readonly crossed: readonly Crossing[]
  /** Earlier forms of the same trial that did not finish, oldest first. This row stands for them. */
  readonly prior: readonly Trial[]
  /** It ended without a figure for the goal or a verdict, while other trials have one. For example, it only read rows. */
  readonly aside: boolean
  /** An earlier line has the same title and describes the same change, so neither tells the two apart. */
  readonly updated?: true | undefined
}

/** @param trial - one published row. @returns what it changed, or what it asks when it changed nothing. */
function aim({ title, change, hypothesis }: Trial): string {
  return JSON.stringify([title, change ?? hypothesis])
}

const POINTS = /^(?:个?百分点|pp|p\.p\.|(?:percentage )?points?)$/iu

/**
 * A measure in percentage points is itself a difference from the starting point, so a start of zero says nothing.
 * @param objective - the main measure.
 * @returns the starting point worth showing.
 */
export function startOf({ baseline, unit }: TrialObjective): number | undefined {
  return baseline === 0 && unit && POINTS.test(unit.trim()) ? undefined : baseline
}

/** @param trial - one published row. @param objective - the main measure. @returns its figure for the goal. For a check or a final check this is a figure outside the ranking. */
export function figureOf({ value, purpose, metrics }: Trial, objective: TrialObjective | undefined): number | undefined {
  return value ?? (purpose ? metrics.find(row => row.name === objective?.metric)?.value : undefined)
}

/**
 * @param trial - one published row.
 * @returns whether a person can check it with something of their own, such as an input or a real outcome: it answered single cases, or it saved a model folder. A study of settings has neither.
 */
export function isVerifiable({ status, purpose, origin, samples, files }: Trial): boolean {
  return status === 'done' && !purpose && origin === 'infra' && (!!samples || files.some(({ path }) => path.includes('/')))
}

/** @param objective - the main measure. @param value - a result, when there is one. @returns the distance to the target, zero or less once it is met. */
export function distance({ target, direction }: TrialObjective, value: number | undefined): number | undefined {
  if (value === undefined || target === undefined) return
  return direction === 'max' ? target - value : value - target
}

function crossings({ breaches, metrics, value, purpose }: Trial, objective: TrialObjective | undefined): Crossing[] {
  return (breaches ?? []).map(metric => ({
    guard: objective?.guards?.find(row => row.metric === metric) ?? { metric }, measured: metrics.find(row => row.name === metric)?.value,
    // A run that did not measure the goal was not a candidate, so limits it left out are no finding.
  })).filter(({ measured }) => measured !== undefined || value !== undefined || purpose === 'final')
}

/** Whether a trial says something about the goal: a verdict, a figure or a final check. */
function telling({ review, value, metrics, purpose }: Trial, objective: TrialObjective | undefined): boolean {
  if (review || purpose === 'final') return true
  // The figures of a check only show that the program works, and those of a try cover a few inputs.
  return !purpose && (objective ? value !== undefined : metrics.length > 0)
}

/** One row per trial and result. A trial that failed and was then changed gives its place to the newer form. */
function latest(trials: readonly Trial[]): { trial: Trial; prior: Trial[] }[] {
  const rows: { trial: Trial; prior: Trial[] }[] = []
  for (const trial of trials) {
    const index = rows.findLastIndex(row => row.trial.id === trial.id)
    const former = rows[index]
    const replaced = former && (former.trial.status === 'failed' || former.trial.status === 'stopped')
    if (replaced) rows.splice(index, 1)
    rows.push({ trial, prior: replaced ? [...former.prior, former.trial] : [] })
  }
  return rows
}

/**
 * @param trials - oldest first.
 * @param objective - the measure that ranks them, when the conversation has one.
 * @param approving - an approval card for a trial is open in this conversation. It belongs to the newest prepared one.
 * @returns the same order, each compared only with trials published before it.
 */
export function trialRows(trials: readonly Trial[], objective: TrialObjective | undefined, approving = false): TrialRow[] {
  let best: number | undefined
  const kept = latest(trials)
  const numbers = new Map(kept.flatMap(({ trial, prior }) =>
    [trial, ...prior].map(form => [trialKey(form), { key: trialKey(trial), number: trial.number }] as const)))
  const asked = approving ? trials.findLast(trial => outcomeOf(trial) === 'ready') : undefined
  const compared = kept.some(({ trial }) => telling(trial, objective))
  return kept.map(({ trial, prior }, index) => {
    const updated = kept.slice(0, index).some(({ trial: former }) => former.id === trial.id && aim(former) === aim(trial))
    const outcome = trial === asked ? 'approval' : outcomeOf(trial)
    const key = trialKey(trial)
    const other = (ref: Pick<Trial, 'id' | 'version'>) => {
      const link = numbers.get(trialKey(ref))
      return link && link.key !== key ? link : undefined
    }
    const parent = trial.basedOn && other(trial.basedOn)
    // Two forms of one trial can share a line.
    const uses = new Map(trial.uses?.flatMap(ref => other(ref) ?? []).filter(link => link.key !== parent?.key).map(link => [link.key, link]))
    const crossed = crossings(trial, objective)
    const ended = outcome === 'done' || outcome === 'check' || outcome === 'stopped' || outcome === 'declined'
    const row = { key, trial, outcome, prior, crossed, aside: compared && ended && !crossed.length && !telling(trial, objective),
      uses: [...uses.values()], ...parent && { parent }, ...updated && { updated } }
    // A trial that was chosen by another measure is placed by its final test.
    const placed = trial.value === undefined
      && trials.find(({ value: own, final, review }) => own === undefined && final && trialKey(final) === key && (!review || review.verdict === 'keep'))?.final
    const value = placed ? placed.value : trial.value
    if (value === undefined || !objective) return { ...row, best }
    const reference = best ?? objective.baseline
    const beats = (other: number) => objective.direction === 'max' ? value > other : value < other
    const change = reference === undefined ? undefined
      : { delta: value - reference, better: beats(reference), from: best === undefined ? 'baseline' as const : 'best' as const }
    if ((outcome === 'done' || outcome === 'keep') && !row.crossed.length && (best === undefined || beats(best))) best = value
    return { ...row, change, best }
  })
}

/**
 * @param rows - every trial of the conversation.
 * @param objective - the measure that ranks them.
 * @returns the best result that a limit kept from being adopted, while it still beats the adopted one. Readers ask about exactly this trial.
 */
export function passedOver(rows: readonly TrialRow[], objective: TrialObjective | undefined): TrialRow | undefined {
  if (!objective) return
  const better = (value: number, than: number) => objective.direction === 'max' ? value > than : value < than
  let level = rows.at(-1)?.best ?? objective.baseline
  let found: TrialRow | undefined
  for (const row of rows) {
    const { value } = row.trial
    if (!row.crossed.length || value === undefined || (level !== undefined && !better(value, level))) continue
    level = value
    found = row
  }
  return found
}

/** What the reader should look at first: the active trial, or whose decision comes next. */
type Moment =
  | { readonly kind: 'running' | 'pending' | 'ready' | 'blocked' | 'review' | 'failed' | 'next' | 'ended'; readonly row: TrialRow }
  | undefined

/** A result of an earlier measure says nothing about the present one, so its conclusion does not end the work. */
function ends({ review, purpose, value }: Trial, objective: TrialObjective | undefined): boolean {
  return !!review?.done && (!objective || !!purpose || value !== undefined)
}

/**
 * @param rows - oldest first.
 * @param objective - the main measure now.
 * @returns the active trial, the state of the newest one, or nothing when no step is waiting.
 */
export function currentMoment(rows: readonly TrialRow[], objective: TrialObjective | undefined): Moment {
  const active = rows.findLast(row => row.trial.status === 'running') ?? rows.findLast(row => row.trial.status === 'pending')
  if (active) return { kind: active.trial.status === 'running' ? 'running' : 'pending', row: active }
  // After a refusal nothing is asked of the user again.
  if (rows.at(-1)?.outcome === 'declined') return
  // Trying a result leaves the research where it was.
  const row = rows.findLast(({ aside, outcome }) => !aside && outcome !== 'try')
  if (!row || row.outcome === 'declined') return
  const { status, review, origin, purpose } = row.trial
  if (status === 'ready' || status === 'blocked') return { kind: status, row }
  if (review) {
    // The conclusion that ends the work can belong to an earlier trial, such as the one that a final check measured.
    const last = [row, latestReview(rows)!].find(({ trial }) => ends(trial, objective))
    if (last) return { kind: 'ended', row: last }
    return review.next ? { kind: 'next', row } : undefined
  }
  // Nothing ran for a provided result, and a check has nothing to conclude.
  if (status === 'done') return origin === 'reported' || purpose === 'check' ? undefined : { kind: 'review', row }
  return status === 'failed' ? { kind: 'failed', row } : undefined
}

/** Why the newest measured result is not good enough yet. */
type Shortfall = { readonly row: TrialRow } & ({ readonly kind: 'limit' } | { readonly kind: 'target'; readonly gap: number; readonly value: number })

/**
 * @param rows - oldest first.
 * @param objective - the main measure now.
 * @returns what the newest measured result misses, or nothing when it keeps every limit and reaches the target. Checks and tried answers measure nothing.
 */
export function shortfallOf(rows: readonly TrialRow[], objective: TrialObjective | undefined): Shortfall | undefined {
  const row = rows.findLast(({ trial: { status, purpose }, aside }) => status === 'done' && !aside && purpose !== 'check' && purpose !== 'try')
  if (!row) return
  if (row.crossed.length) return { row, kind: 'limit' }
  const value = figureOf(row.trial, objective)
  const gap = objective && distance(objective, value)
  return gap !== undefined && gap > 0 ? { row, kind: 'target', gap, value: value! } : undefined
}

/**
 * @param rows - oldest first.
 * @param objective - the main measure now.
 * @returns whether the best result reached the target. After a final check, its figure and limits decide.
 */
export function isReached(rows: readonly TrialRow[], objective: TrialObjective | undefined): boolean {
  const best = rows.find(row => row.trial.best)?.trial
  const tested = best?.final && rows.find(row => row.key === trialKey(best.final!))
  const left = objective && distance(objective, best?.final?.value ?? best?.value)
  return left !== undefined && left <= 0 && !tested?.crossed.length
}

/** @param rows - oldest first. @returns the trial with the most recent verdict. What the user said about tried answers is none. */
export function latestReview(rows: readonly TrialRow[]): TrialRow | undefined {
  let latest: TrialRow | undefined
  for (const row of rows) {
    const { review, purpose } = row.trial
    if (review && purpose !== 'try' && (!latest || review.at >= latest.trial.review!.at)) latest = row
  }
  return latest
}

function precision(value: number): number {
  const size = Math.abs(value)
  if (size >= 1000 || Number.isInteger(value)) return 0
  if (size >= 100) return 1
  if (size >= 1) return 2
  // Small losses and rates need their leading digits.
  return size === 0 ? 0 : Math.min(8, 3 - Math.floor(Math.log10(size)) - 1)
}

/** Numbers in the reader's language, with units placed the same way everywhere. */
export interface Figures {
  value(value: number, unit?: string): string
  /** Size of a difference, at the precision of the values it separates. */
  gap(delta: number, near: number, unit?: string): string
  duration(seconds: number): string
  size(bytes: number): string
  time(at: string): string
}

/** @param locale - the active interface language, never the browser's. @returns formatters shared by the chart, the list and the details. */
export function figuresFor(locale: string): Figures {
  const number = (value: number, digits: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)
  const suffix = (unit: string | undefined) => unit ? (/^\p{L}/u.test(unit) ? ' ' : '') + unit : ''
  const unitOf = (style: string, value: number, digits = 0) => new Intl.NumberFormat(locale, {
    style: 'unit', unit: style, unitDisplay: 'short', maximumFractionDigits: digits,
  }).format(value).replace(/(\d)(?=\p{Script=Han})/gu, '$1 ')
  return {
    value: (value, unit) => number(value, precision(value)) + suffix(unit),
    gap: (delta, near, unit) => number(Math.abs(delta), Math.max(precision(near), precision(near - delta))) + suffix(unit),
    duration: seconds => {
      const whole = Math.max(0, Math.round(seconds))
      if (whole < 60) return unitOf('second', whole)
      const second = whole % 60
      if (whole < 600) return unitOf('minute', Math.floor(whole / 60)) + (second ? ' ' + unitOf('second', second) : '')
      const minutes = Math.round(whole / 60)
      if (minutes < 60) return unitOf('minute', minutes)
      const rest = minutes % 60
      return unitOf('hour', Math.floor(minutes / 60)) + (rest ? ' ' + unitOf('minute', rest) : '')
    },
    size: bytes => {
      const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const
      const power = Math.min(units.length - 1, bytes < 1 ? 0 : Math.floor(Math.log10(bytes) / 3))
      return unitOf(units[power]!, bytes / 1000 ** power, power ? 1 : 0)
    },
    time: at => {
      const date = new Date(at)
      return Number.isNaN(date.valueOf()) ? at : date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
    },
  }
}

/** @param guard - one limit. @param measured - value reported by a trial. @returns whether the trial stayed inside it. */
export function insideGuard({ min, max }: TrialGuard, measured: number | undefined): boolean {
  return measured !== undefined && (min === undefined || measured >= min) && (max === undefined || measured <= max)
}

/** Vertical scale of a chart. Values outside its range sit on the edge and keep their own label. */
interface Scale {
  readonly ticks: readonly number[]
  /** Share of the height measured from the top, from zero to one. */
  at(value: number): number
  clipped(value: number): boolean
}

/** Drops far outliers so that one diverged trial cannot flatten the others. */
function typical(values: readonly number[]): readonly number[] {
  if (values.length < 5) return values
  const sorted = values.toSorted((a, b) => a - b)
  const quartile = (share: number) => sorted[Math.round((sorted.length - 1) * share)]!
  const reach = (quartile(0.75) - quartile(0.25)) * 4
  return reach > 0 ? sorted.filter(value => value >= quartile(0.25) - reach && value <= quartile(0.75) + reach) : sorted
}

/**
 * @param values - at least one measured point.
 * @param anchors - values that must stay in view, such as the starting point and the target. Omit them to keep every point in range.
 * @param most - highest value that makes sense, such as 100 for a share in percent. No tick is above it unless a value is.
 * @returns a rounded scale with at most six ticks.
 */
export function scaleFor(values: readonly number[], anchors?: readonly number[], most = Infinity): Scale {
  const all = anchors ? [...typical(values), ...anchors] : values
  const bottom = Math.min(...all)
  const top = Math.max(...all)
  const span = top - bottom || Math.abs(top) || 1
  const step = [1, 2, 2.5, 5, 10].map(unit => unit * 10 ** Math.floor(Math.log10(span / 3))).find(unit => span / unit <= 4)!
  const lowest = Math.floor((bottom - span * 0.06) / step) * step
  // A measurement that cannot be negative never gets a negative axis.
  const low = bottom >= 0 ? Math.max(0, lowest) : lowest
  const high = Math.ceil((top + span * 0.06) / step) * step
  return {
    ticks: Array.from({ length: Math.round((high - low) / step) + 1 }, (_, index) => Number((low + index * step).toPrecision(12)))
      .filter(tick => tick <= most || top > most),
    at: value => Math.min(1, Math.max(0, (high - value) / (high - low))),
    clipped: value => value < low || value > high,
  }
}
