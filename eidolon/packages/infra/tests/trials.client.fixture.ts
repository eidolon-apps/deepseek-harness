/** Trials of one invented conversation: a model that answers refund questions. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Trial, TrialId, TrialObjective, TrialReview } from '../src/shared/trials.ts'

export const sessionId = brandString<SessionId>('main')

export const objective: TrialObjective = {
  metric: 'quality', label: 'Pass rate', unit: '%', direction: 'max', baseline: 60, target: 80,
  guards: [{ metric: 'errors', label: 'Policy errors', max: 1 }],
}

/** @param number - position in the conversation. @returns the identity of the first version of that trial. */
export function ref(number: number): Pick<Trial, 'id' | 'version'> {
  return { id: brandString<TrialId>('t' + String(number)), version: 1 }
}

/** @param number - position and day of the trial. @param extra - what differs from a finished trial without a result. @returns one published row. */
export function trial(number: number, extra: Partial<Trial> = {}): Trial {
  return {
    ...ref(number), number, title: 'Trial ' + String(number),
    hypothesis: 'Idea ' + String(number), origin: 'infra', status: 'done', at: `2027-01-0${number}T08:00:00.000Z`, run: 'run-' + String(number),
    metrics: extra.value === undefined ? [] : [{ name: 'quality', value: extra.value }], files: [], missing: [], ...extra,
  }
}

/** @param verdict - the judgment. @param note - its reason. @param day - when it was written. @returns a conclusion. */
export function verdict(verdict: TrialReview['verdict'], note: string, day = 1): TrialReview {
  return { verdict, note, at: `2027-01-0${day}T09:00:00.000Z` }
}

/** A kept trial, a failed one and the best one. */
export const history = [
  trial(1, { value: 70, review: verdict('keep', 'Works.'), basedOn: { id: brandString<TrialId>('gone'), version: 1 } }),
  trial(2, { status: 'failed', failure: { reason: 'program', exitCode: 1 }, log: true, basedOn: ref(1) }),
  trial(3, { value: 75, best: true, change: 'Half the batch size', review: verdict('keep', 'Better.', 3),
    basedOn: ref(1), metrics: [{ name: 'quality', value: 75 }, { name: 'errors', value: 0 }] }),
]
