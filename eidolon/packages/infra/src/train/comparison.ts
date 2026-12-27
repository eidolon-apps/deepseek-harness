/** Freeze comparisons at the recorded brief and baseline for each run. */

import { createHash } from 'node:crypto'
import { compareTraining, type TrainingComparison } from '../shared/comparison.ts'
import type { EidolonTrainingReport } from '../shared/training.ts'
import type { Baseline } from './baseline.ts'
import { METRICS, type Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import type { Project, Run, RunResult } from './record.ts'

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
      isMain: limit.name === main.name, metric: metricOf(limit.name), value: limit.value, max: limit.max, verdict: limit.verdict,
    })),
  }
}

/**
 * @param project - baseline choices in publication order.
 * @param brief - a current prediction column takes precedence over an explicit baseline.
 * @param run - freeze the baseline before this run, or use the current choice for the next run.
 * @returns the exact comparator used to score the run.
 */
export function runBaseline(project: Project, brief: Brief, run?: string): Baseline | undefined {
  const { current } = brief.draft.data
  if (current !== undefined) return { kind: 'column', column: current }
  return run === undefined ? project.baseline : project.baselineBeforeRun(run)
}

/**
 * Bind the inputs, evaluation rules and student base. Optimizer settings and student instructions may vary.
 * @param project - published history visible to the caller.
 * @param brief - exact task version.
 * @param run - run that fixed the baseline, omitted when preparing a new version.
 * @returns an opaque key for the comparison, never an execution credential.
 */
export function comparisonKey(project: Project, brief: Brief, run?: Run): string {
  const { draft, facts } = brief
  const params = draft.method?.params
  const data = [
    project.viewId, facts.file, facts.digests, facts.code, draft.data, draft.standard, draft.rules,
    draft.teacher, runBaseline(project, brief, run?.id), params?.model, params?.revision,
  ]
  return createHash('sha256').update(JSON.stringify(data)).digest('hex')
}

/**
 * @param project - authorized history including baseline decisions.
 * @param brief - candidate to save or submit.
 * @throws {TrainingError} if the requested source is missing or the evaluation conditions have drifted.
 */
export function requireSourceConditions(project: Project, brief: Brief): void {
  if (!brief.sourceRun) return
  const source = project.run(brief.sourceRun)
  const base = project.briefs.find(row => row.version === brief.basedOn)
  if (!base || base.version !== source.version || source.end?.status !== 'done' || !source.end.result
    || comparisonKey(project, base, source) !== comparisonKey(project, brief)) {
    throw new TrainingError('The original data, split, baseline, code, model, teacher or evaluation changed. Restore the original conditions before retrying this comparison.', 'BRIEF_OUTDATED')
  }
}

/**
 * @param project - published history visible to this tool.
 * @param candidate - finished run being reported.
 * @returns scores against the pinned run or, for older briefs, the last completed run of the source version.
 */
export function sourceComparison(
  project: Project, candidate: Run,
): (TrainingComparison & { previousRun: string; previousVersion: number }) | undefined {
  const briefs = project.briefs
  const source = briefs.find(item => item.version === candidate.version)
  if (source?.basedOn === undefined || candidate.end?.status !== 'done') return
  const history = project.runs
  const index = history.findIndex(item => item.id === candidate.id)
  const previous = history.findLast((item, i) => i < index && item.version === source.basedOn && item.end?.status === 'done'
    && (!source.sourceRun || item.id === source.sourceRun))
  if (!previous) return
  function evidence(run: Run) {
    const brief = briefs.find(item => item.version === run.version)
    const result = run.end?.result
    if (!brief || !result) return { state: 'unavailable' } as const
    const evaluation = project.evaluation(run.id)
    return {
      state: 'ready', project: { id: project.viewId, version: brief.version },
      selected: {
        id: run.id, version: run.version, status: 'done', comparisonKey: comparisonKey(project, brief, run),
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
