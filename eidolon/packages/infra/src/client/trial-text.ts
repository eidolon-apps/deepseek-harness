/** Sentences about one trial, shared by the overview, the chart, the list and the details. */
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Trial, TrialFailure, TrialFailureReason, TrialGuard, TrialObjective } from '../shared/trials.ts'
import type { NS } from './locales.ts'
import { outcomeLabel } from './TrialMark.tsx'
import { type Crossing, type Figures, startOf, trialKey, type TrialRow } from './trial-view.ts'

type T = PropsLocale<typeof NS>['t']

/** Milestones in order. The program itself runs from `executing` on. */
const stages = ['checking', 'preparing', 'uploading', 'installing', 'deployed', 'submitting', 'submitted', 'queued', 'executing', 'saving', 'reloading', 'releasing', 'unreachable', 'finished'] as const
const preparation = new Set<string | undefined>(['preparing', 'uploading', 'installing', 'deployed', 'submitting', 'submitted', 'queued'])

/** @param t - current locale. @param reported - milestone name from the Host. @returns its label, or nothing for an unknown name. */
function stageLabel(t: T, reported: string | undefined): string | undefined {
  const stage = stages.find(key => key === reported)
  switch (stage) {
    case undefined: return undefined
    case 'finished': return t('checkingReceipt')
    default: return t(stage)
  }
}

/** @param trial - one published row. @returns whether it was started and its program does not run yet. */
export function isPreparing({ status, stage }: Trial): boolean { return status === 'running' && preparation.has(stage) }

/**
 * @param t - active locale.
 * @param trial - a running trial.
 * @param figures - number formats of the active locale.
 * @param now - current time in milliseconds.
 * @returns the stage and its time, when each is known. Before the program starts, this is the time since the run was requested.
 */
export function progressText(t: T, trial: Trial, figures: Figures, now: number): { stage: string | undefined; time: string | undefined } {
  const { stage, seconds, at, percent } = trial
  if (!isPreparing(trial)) {
    return { stage: stageLabel(t, stage), time: seconds === undefined ? undefined : t('trialsElapsed', { time: figures.duration(seconds) }) }
  }
  const since = Date.parse(at)
  // The Host may run on another machine whose clock is ahead.
  const waited = Number.isNaN(since) ? undefined : Math.max(0, (now - since) / 1_000)
  let label = stageLabel(t, stage)
  if (stage === 'preparing') label = t('stagePreparing')
  if (stage === 'uploading' && percent !== undefined) label = t('stageUploading', { percent })
  if (stage === 'installing') label = t('stageInstalling')
  if (stage === 'queued' && trial.gpus) label = t('stageGpuQueue')
  return { stage: label, time: waited === undefined ? undefined : t('trialsWaited', { time: figures.duration(waited) }) }
}

/** @param t - active locale. @param row - one trial. @returns its state in a few words. */
export function stateText(t: T, { trial, outcome, aside }: Pick<TrialRow, 'trial' | 'outcome' | 'aside'>): string {
  // A provided result was never run here, so it is unverified rather than waiting for a conclusion.
  if (outcome === 'done' && trial.origin === 'reported') return t('trialUnverified')
  if (outcome === 'done' && aside) return t('trialEnded')
  return isPreparing(trial) ? t('trialPreparing') : outcomeLabel(t, outcome)
}

const failures = {
  program: ['failProgram', 'failProgramNext'], timeout: ['failTimeout', 'failTimeoutNext'], memory: ['failMemory', 'failMemoryNext'],
  setup: ['failSetup', 'failSetupNext'], output: ['failOutput', 'failOutputNext'], lost: ['failLost', 'failLostNext'],
  platform: ['failPlatform', 'failPlatformNext'], denied: ['failDenied', 'failDeniedNext'],
  interrupted: ['failInterrupted', 'failInterruptedNext'],
} as const satisfies Record<TrialFailureReason, readonly [string, string]>

/** @param failed - an attempt without a result. @returns whether it ended before anything was submitted, so the same files can run as they are. */
export function isRepeatable({ failure }: { failure?: TrialFailure | undefined }): boolean {
  return failure?.reason === 'interrupted'
}

/** @param t - active locale. @param failed - an attempt without a result. @returns the cause in plain words and what can be done about it. */
export function failureText(t: T, { failure }: { failure?: TrialFailure | undefined }): { cause: string; next: string } {
  if (!failure) return { cause: t('failUnknown'), next: t('failUnknownNext') }
  const { reason, exitCode } = failure
  const [cause, next] = failures[reason]
  if (reason === 'program' && exitCode !== undefined) return { cause: t('failProgramCode', { code: exitCode }), next: t(next) }
  // Without an exit code the whole environment ended, so a lack of memory is likely but not confirmed.
  if (reason === 'memory' && exitCode === undefined) return { cause: t('failMemoryLikely'), next: t(next) }
  return { cause: t(cause), next: t(next) }
}

/** @param t - active locale. @param guard - one limit. @param figures - number formats. @returns the limit without its name. */
export function limitText(t: T, { min, max, unit }: TrialGuard, figures: Figures): string {
  const parts = []
  if (min !== undefined) parts.push(t('detailLimitMin', { min: figures.value(min, unit) }))
  if (max !== undefined) parts.push(t('detailLimitMax', { max: figures.value(max, unit) }))
  return parts.join(' · ')
}

/**
 * @param t - active locale.
 * @param crossing - a limit that was not kept.
 * @param figures - number formats of the active locale.
 * @returns which limit it was, the actual figure and the allowed one.
 */
export function crossingText(t: T, { guard, measured }: Crossing, figures: Figures): string {
  const { metric, label: name = metric, min, max, unit } = guard
  if (measured === undefined) return t('crossedUnknown', { name })
  const value = figures.value(measured, unit)
  if (max !== undefined && measured > max) return t('crossedOver', { name, value, max: figures.value(max, unit) })
  return t('crossedUnder', { name, value, min: figures.value(min ?? measured, unit) })
}

/**
 * @param t - active locale.
 * @param delta - difference between two values.
 * @param near - the later value, which sets the precision.
 * @param unit - unit of both values. Percentages differ by points.
 * @param figures - number formats of the active locale.
 * @returns the size of the difference without its direction.
 */
export function gapText(t: T, delta: number, near: number, unit: string | undefined, figures: Figures) {
  return unit === '%' ? t('trialsPoints', { value: figures.gap(delta, near) }) : figures.gap(delta, near, unit)
}

/**
 * @param t - active locale.
 * @param row - one trial with the figures it was judged against.
 * @param objective - the main measure.
 * @param figures - number formats of the active locale.
 * @returns the change in words, or nothing for the first measured trial without a starting point.
 */
export function changeText(t: T, { change, trial }: TrialRow, objective: TrialObjective | undefined, figures: Figures) {
  if (!change || trial.value === undefined) return
  const versus = change.from === 'best'
  if (!versus && objective && startOf(objective) === undefined) return
  if (!change.delta) return t(versus ? 'trialsSameBest' : 'trialsSame')
  const delta = gapText(t, change.delta, trial.value, objective?.unit, figures)
  if (versus) return t(change.better ? 'trialsBeyondBest' : 'trialsBehindBest', { delta })
  return t(change.better ? 'trialsBeyondStart' : 'trialsBehindStart', { delta })
}

/** @param t - active locale. @param row - one trial. @returns how many earlier tries it stands for and how they ended, or nothing when it is the first. */
export function priorText(t: T, { trial, prior }: TrialRow): string | undefined {
  const attempts = priorAttempts(prior, trial)
  const count = attempts.length
  if (!count) return
  // Only a request from the user or the AI ends a trial as stopped.
  const stopped = attempts.filter(({ status }) => status === 'stopped').length
  if (stopped === count) return t('priorStopped', { count })
  if (stopped) return t('priorMixed', { count, stopped, failed: count - stopped })
  // Running unchanged files again repairs nothing.
  if (trial.status === 'done') return t(attempts.every(isRepeatable) ? 'priorFailed' : 'priorFixed', { count })
  return t(trial.status === 'failed' || trial.status === 'stopped' ? 'priorAgain' : 'priorFailed', { count })
}

/** One earlier try. */
interface PriorAttempt {
  readonly id: string
  readonly status: 'failed' | 'stopped'
  readonly failure?: TrialFailure | undefined
}

/** @param prior - earlier forms of the trial. @param trial - its current form. @returns every try before the current one, oldest first. */
export function priorAttempts(prior: readonly Trial[], trial: Trial): PriorAttempt[] {
  const repeats = ({ earlier = [] }: Trial) => earlier.map(({ run, status, failure }) => ({ id: run, status, failure }))
  return [
    ...prior.flatMap(form => [...repeats(form), {
      id: form.run ?? trialKey(form), status: form.status === 'stopped' ? 'stopped' as const : 'failed' as const, failure: form.failure,
    }]),
    ...repeats(trial),
  ]
}
