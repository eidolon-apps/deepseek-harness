/** Allow-listed training summaries for the local project selected by the Host. */

import { isDeepStrictEqual } from 'node:util'
import type {
  EidolonTrainingErrors, EidolonTrainingErrorsInput, EidolonTrainingSnapshotInput,
  EidolonTrainingProject, EidolonTrainingReport, EidolonTrainingRun,
  EidolonTrainingRunDetail, EidolonTrainingSnapshot,
} from '../shared/training.ts'
import { METRICS, type Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import { mistakes, MOST_SHOWN_ROWS, previewMistake } from './operations.ts'
import type { Project, Run, RunResult } from './record.ts'
import { learningSummary } from './teaching.ts'
import { runStages, type Runs } from './runs.ts'
import { report as scoreReport } from './score.ts'

const STAGES = [...runStages, 'unreachable'] as const

function projectView(project: Project, brief: Brief, latestVersion: number, versions: number[]): EidolonTrainingProject {
  const { version, standardVersion, draft, facts } = brief
  const { method, minutes } = draft
  return {
    id: project.viewId, version, latestVersion, standardVersion, versions,
    goal: draft.goal,
    ...method === undefined ? {} : { method: method.summary, gpus: method.gpus },
    ...method?.memory_gib === undefined ? {} : { memoryGiB: method.memory_gib },
    ...minutes === undefined ? {} : { minutes },
    train: facts.train, dev: facts.dev, test: facts.test,
  }
}

/** Stored measure names can include the class after a dot. */
function metricOf(stored: string): EidolonTrainingReport['metric'] {
  const metric = METRICS.find(name => stored === name || stored.startsWith(name + '.'))
  if (metric === undefined) throw new TrainingError('Unrecognized training metric', 'RECORD_DAMAGED')
  return metric
}

function report({ rows, verdict, main, limits }: RunResult['acceptance']): EidolonTrainingReport {
  const { value, errors, of } = main
  return {
    rows, verdict, metric: metricOf(main.name), value, errors, of,
    limits: limits.map(limit => ({
      isMain: limit.name === main.name, metric: metricOf(limit.name), value: limit.value, max: limit.max, verdict: limit.verdict,
    })),
  }
}

function details(run: Run, item: EidolonTrainingRun, stage: EidolonTrainingRunDetail['stage']): EidolonTrainingRunDetail {
  const { minutes, gpus, memory_gib: memoryGiB } = run
  const result = run.end?.result
  return {
    ...item, minutes, gpus, memoryGiB,
    ...stage === undefined ? {} : { stage },
    ...result === undefined ? {} : {
      acceptance: report(result.acceptance), selfTest: report(result.self_test), acceptanceUse: result.acceptance_use,
      ...result.baseline_on_acceptance === undefined ? {} : { baseline: report(result.baseline_on_acceptance) },
    },
  }
}

/**
 * Read a local record and the Host's last progress updates. Never read rows, follow a job or start a project.
 * @param project - authorized project at the time of the request.
 * @param runs - live progress from the training tools.
 * @param input - exact selection, or the current project if unqualified.
 * @returns the brief and history, or an empty state before the first brief.
 * @throws if the record is damaged or cannot be read. The Remote maps failures to a data-free state.
 */
export function readTrainingView(
  project: Project | undefined, runs: Pick<Runs, 'progress'>, input: EidolonTrainingSnapshotInput,
): EidolonTrainingSnapshot {
  const { projectId, version: targetVersion, runId } = input
  if (project === undefined || !project.brief) return { state: projectId === undefined ? 'empty' : 'mismatch' }
  const briefs = project.briefs.reverse()
  const latest = project.brief
  const records = project.runs.reverse()
  const target = records.find(run => (runId === undefined || run.id === runId)
    && (targetVersion === undefined || run.version === targetVersion))
  if (runId !== undefined && target === undefined) return { state: 'mismatch' }
  const version = targetVersion ?? (runId === undefined ? latest.version : target?.version)
  const brief = briefs.find(item => item.version === version)
  if (!brief) return { state: 'mismatch' }
  const learning = learningSummary(project, brief, target?.id)
  let selected: EidolonTrainingRunDetail | undefined
  const history = records.map((run): EidolonTrainingRun => {
    const { id, version, created, end } = run
    const live = end === undefined && !input.commitId ? runs.progress(project, id) : undefined
    const stage = STAGES.find(value => value === live?.stage)
    const seconds = end?.seconds ?? live?.seconds
    const current = stage === undefined || stage === 'unreachable' ? 'pending' : 'active'
    const item: EidolonTrainingRun = { id, version, created, status: end?.status ?? current, ...seconds === undefined ? {} : { seconds } }
    if (run === target) {
      const curve = end?.curve ?? live?.curve
      selected = { ...details(run, item, stage), ...curve && { curve } }
    }
    return item
  })
  return {
    state: 'ready', project: projectView(project, brief, latest.version, briefs.map(item => item.version)), runs: history,
    ...selected === undefined ? {} : { selected },
    ...learning ? { learning } : {},
  }
}

/**
 * @param project - authorized local project.
 * @param runs - reader of the selected run's self-test partition.
 * @param input - exact selection and zero-based offset.
 * @param maxBytes - maximum size of each file accessed.
 * @returns a transient page without unrelated columns or acceptance examples.
 */
export function readSelfTestErrors(
  project: Project | undefined, runs: Pick<Runs, 'selfTest'>, input: EidolonTrainingErrorsInput, maxBytes: number,
): EidolonTrainingErrors {
  const { runId, version, offset } = input
  if (!project || !input.projectId || !Number.isSafeInteger(offset) || offset < 0) return { state: 'mismatch' }
  if (input.commitId && project.evaluation(runId)) return { state: 'mismatch' }
  const run = project.runs.find(item => item.id === runId && item.version === version)
  if (!run || run.end?.status !== 'done' || !run.end.result) return { state: 'mismatch' }
  const { rows, brief } = runs.selfTest(project, run, { localOnly: true, maxBytes })
  if (!isDeepStrictEqual(scoreReport(brief.draft.standard, rows), run.end.result.self_test)) return { state: 'unavailable' }
  const wrong = mistakes(rows)
  if (offset !== 0 && offset >= wrong.length) return { state: 'mismatch' }
  return {
    state: 'ready', total: wrong.length, offset,
    rows: wrong.slice(offset, offset + MOST_SHOWN_ROWS).map(previewMistake),
  }
}
