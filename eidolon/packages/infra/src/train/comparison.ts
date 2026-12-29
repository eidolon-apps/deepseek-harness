/** Freeze comparisons at the recorded brief and baseline for each run. */

import { createHash } from 'node:crypto'
import { compareTraining, type TrainingComparison } from '../shared/comparison.ts'
import type { EidolonTrainingReport } from '../shared/training.ts'
import type { Baseline } from './baseline.ts'
import { METRICS, type Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import type { TrainingRecord, Run, RunResult } from './record.ts'

/** Stored measure names can include the class after a dot. */
function metricOf(stored: string): EidolonTrainingReport['metric'] {
  const metric = METRICS.find(name => stored === name || stored.startsWith(name + '.'))
  if (metric === undefined) throw new TrainingError('Unrecognized training metric', 'RECORD_DAMAGED')
  return metric
}

/** @param result - recorded internal score.
 * @returns aggregate errors, denominators and verdicts without the class labels.
 */
export function trainingReport(result: RunResult['acceptance']): EidolonTrainingReport {
  const { rows, verdict, main, limits } = result
  const { value, errors, of } = main
  return {
    rows, verdict, metric: metricOf(main.name), value, errors, of,
    limits: limits.map(limit => ({
      isMain: limit.name === main.name, errors: limit.errors, of: limit.of, metric: metricOf(limit.name), value: limit.value, max: limit.max, verdict: limit.verdict,
    })),
  }
}

/**
 * @param record - baseline choices in publication order.
 * @param brief - a current prediction column takes precedence over an explicit baseline.
 * @param run - freeze the baseline before this run, or use the current choice for the next run.
 * @returns the exact comparator used to score the run.
 */
export function runBaseline(record: TrainingRecord, brief: Brief, run?: string): Baseline | undefined {
  const { current } = brief.draft.data
  if (current !== undefined) return { kind: 'column', column: current }
  return run === undefined ? record.baseline : record.baselineBeforeRun(run)
}

/**
 * Bind the inputs, evaluation rules and student base. Optimizer settings and student instructions may vary.
 * @param record - published history visible to the caller.
 * @param brief - exact task version.
 * @param run - run that fixed the baseline, omitted when preparing a new version.
 * @param mode - scoring permits read-only side-by-side scores across programs. Controlled retries always include the code.
 * @returns an opaque key for the comparison, never an execution credential.
 */
export function comparisonKey(record: TrainingRecord, brief: Brief, run?: Run, mode: 'strict' | 'scoring' = 'strict'): string {
  const { draft, facts } = brief
  const params = draft.method?.params
  const data = [
    record.sessionId, facts.file, facts.digests, mode === 'strict' ? facts.code : null, draft.data, draft.standard, draft.rules,
    draft.teacher, runBaseline(record, brief, run?.id), params?.model, params?.revision, ...params?.label_names ? [params.label_names] : [],
  ]
  return createHash('sha256').update(JSON.stringify(data)).digest('hex')
}

/**
 * @param record - authorized history including baseline decisions.
 * @param brief - candidate to save or submit.
 * @throws {TrainingError} if the requested source is missing or the evaluation conditions have drifted.
 */
export function requireSourceConditions(record: TrainingRecord, brief: Brief): void {
  if (!brief.sourceRun) return
  const source = record.run(brief.sourceRun)
  const base = record.briefs.find(row => row.version === brief.basedOn)
  if (!base || base.version !== source.version || source.end?.status !== 'done' || !source.end.result
    || comparisonKey(record, base, source) !== comparisonKey(record, brief)) {
    throw new TrainingError('The original data, split, baseline, code, model, teacher or evaluation changed. Restore the original conditions before retrying this comparison.', 'BRIEF_OUTDATED')
  }
}

/**
 * @param record - published history visible to this tool.
 * @param candidate - finished run being reported.
 * @returns scores against the pinned run or, for older briefs, the last completed run of the source version.
 */
export function sourceComparison(
  record: TrainingRecord, candidate: Run,
): (TrainingComparison & { previousRun: string; previousVersion: number }) | undefined {
  const briefs = record.briefs
  const source = briefs.find(item => item.version === candidate.version)
  if (source?.basedOn === undefined || candidate.end?.status !== 'done') return
  const history = record.runs
  const index = history.findIndex(item => item.id === candidate.id)
  const previous = history.findLast((item, i) => i < index && item.version === source.basedOn && item.end?.status === 'done'
    && (!source.sourceRun || item.id === source.sourceRun))
  if (!previous) return
  function evidence(run: Run) {
    const brief = briefs.find(item => item.version === run.version)
    const result = run.end?.result
    if (!brief || !result) return { state: 'unavailable' } as const
    const evaluation = record.evaluation(run.id)
    return {
      state: 'ready', record: { id: record.sessionId, version: brief.version },
      selected: {
        id: run.id, version: run.version, status: 'done', comparisonKey: comparisonKey(record, brief, run),
        scoringKey: comparisonKey(record, brief, run, 'scoring'),
        acceptance: trainingReport(result.acceptance), selfTest: trainingReport(result.self_test),
      },
      ...evaluation && { learning: { evaluation } },
    } as const
  }
  return {
    previousRun: previous.id, previousVersion: previous.version,
    ...compareTraining(evidence(previous), evidence(candidate)),
  }
}
