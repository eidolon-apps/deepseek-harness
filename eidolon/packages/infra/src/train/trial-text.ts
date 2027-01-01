/** What the agent reads about trials: one in detail, or all of them in a short list. */

import type { Trial } from '../shared/trials.ts'
import type { TrialVersion } from './history.ts'
import type { TrainingRecord } from './record.ts'
import { TrainingError } from './error.ts'
import { nextStep, spent, standing, trialsOf, withoutProgress, type RunObserver, type TrialSource } from './trials.ts'

/** Bounds on what one read adds to the conversation. The full output stays on Infra and in Playground. */
const SHOWN = { files: 20, samples: 5, tried: 20, log: 4000, cell: 400 } as const

const short = (text: string, limit: number): string => text.length > limit ? text.slice(0, limit) + '…' : text

/** A shown file is named as the program wrote it. `get` copies it for a closer look. */
function cellOf(text: string, media: object | undefined): string | { file: string } { return media ? { file: text } : short(text, SHOWN.cell) }

function listed(trial: Trial) {
  const { number, id, title, purpose, status, origin: source, value, best, breaches, review, failure, basedOn, final, declined } = trial
  return {
    number, id, title, ...purpose && { purpose }, status, ...declined && { declinedByUser: true }, ...source !== 'infra' && { origin: source }, ...value !== undefined && { value }, ...best && { best }, ...final && { finalTest: final.value }, ...final?.unchanged && { finalTestUnchanged: true }, ...breaches && { breaches },
    ...review && { verdict: review.verdict }, ...failure && { failure: failure.reason }, ...basedOn && { basedOn: basedOn.id },
  }
}

function detailed(trial: Trial, { trial: { files: sent, program } }: TrialVersion) {
  const { series, metrics, files, basedOn, final, limit: _inProgram, uses: _alsoInProgram, best: _shownInStanding, value: _alsoInStanding, breaches: _theSame, at: _time, samples: _shownBelow, log: _alsoBelow, ...facts } = trial
  return {
    ...facts, ...basedOn && { basedOn: basedOn.id }, ...final && { finalTest: { id: final.id, value: final.value, ...final.unchanged && { caution: 'Exactly the numbers of this trial, so probably not measured on new data.' } } },
    ...program && { program: { files: sent, ...program } },
    metrics: Object.fromEntries(metrics.map(row => [row.name, row.value])),
    ...series && { curves: series.map(({ name, points }) => {
      const values = points.map(point => point.value)
      return { name, points: points.length, first: values[0], last: values.at(-1), min: Math.min(...values), max: Math.max(...values) }
    }) },
    files: files.slice(0, SHOWN.files), ...files.length > SHOWN.files && { moreFiles: files.length - SHOWN.files },
  }
}

/** Where the text about one trial comes from. */
export interface TrialReader { readonly observer: (record: TrainingRecord) => RunObserver; readonly results: TrialSource }

/**
 * @param record - authorized record.
 * @param value - version to describe.
 * @param reader - live calls and stored output of this Host.
 * @param page - exact attempt and first sample row, when its output is wanted.
 * @returns the trial, its place among the others and one next step.
 */
export async function trialText(record: TrainingRecord, value: TrialVersion, { observer, results }: TrialReader, page?: { run?: string | undefined; offset: number }): Promise<object> {
  const { objective } = record.work
  const trials = trialsOf(record.work, observer(record))
  const { id, version } = value.trial
  const trial = trials.find(row => row.id === id && row.version === version)
  if (!trial) throw new TrainingError(`"${id}" was edited after this version. Read it again without run.`, 'TRIAL_OUTDATED')
  const earlier = page?.run !== undefined && page.run !== trial.run ? trial.earlier?.find(row => row.run === page.run) : undefined
  const run = earlier?.run ?? trial.run
  const limit = trial.purpose === 'try' ? SHOWN.tried : SHOWN.samples
  const evidence = page && run ? await results.evidence(record, value, run, { offset: page.offset, limit }) : undefined
  const place = earlier ? undefined : standing(objective, trials, trial)
  const siblings = trials.filter(row => row.id === id && row !== trial).map(row => ({ number: row.number, run: row.run, status: row.status }))
  return {
    trial: earlier ? { id, number: trial.number, title: trial.title, ...earlier } : detailed(trial, value),
    ...place && { standing: place }, spent: spent(record.work), ...siblings.length && { otherVersions: siblings },
    ...evidence?.log && { output: evidence.log.slice(-SHOWN.log) },
    ...evidence?.samples && { samples: { ...evidence.samples, rows: evidence.samples.rows.map(row => ({
      input: cellOf(row.input, row.inputMedia), ...row.reference !== undefined && { reference: cellOf(row.reference, row.referenceMedia) },
      outputs: Object.fromEntries(row.outputs.map(answer => [answer.name, cellOf(answer.text, answer.media)])),
    })) } },
    ...!earlier && { next: nextStep(objective, trials, trial, place?.target?.reached) },
    ...!objective && { note: 'No objective is set, so trials cannot be ranked. Give it with the next call.' },
  }
}

/** @param record - authorized record. @param observer - live calls of this Host. @returns every trial in one line each, the best one and what was spent. */
export function overview(record: TrainingRecord, observer: RunObserver): object {
  const { goal, objective } = record.work
  const trials = trialsOf(record.work, observer)
  const best = trials.find(row => row.best)
  const idle = withoutProgress(trials)
  return {
    ...goal && { goal }, ...objective && { objective },
    ...best && { best: { id: best.id, ...standing(objective, trials, best) } }, ...idle && { runsWithoutProgress: idle }, spent: spent(record.work),
    trials: trials.map(listed),
    ...!trials.length && { next: 'No trials yet. Measure the current solution or a simple one first.' },
  }
}
