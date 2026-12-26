/** Allow-listed training summaries for the local project selected by the Host. */

import type {
  EidolonTrainingProject, EidolonTrainingReport, EidolonTrainingRun,
  EidolonTrainingRunDetail, EidolonTrainingSnapshot,
} from '../shared/training.ts'
import { METRICS, type Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import { Project, type Run, type RunResult } from './record.ts'
import type { Runs } from './runs.ts'

const STAGES = ['preparing', 'checking', 'submitted', 'queued', 'training', 'acceptance', 'saving', 'unreachable', 'finished'] as const

function projectView(brief: Brief, versions: number[]): EidolonTrainingProject {
  const { version, standardVersion, draft, facts } = brief
  const { method, minutes } = draft
  return {
    version, standardVersion, versions,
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
 * @param folder - absolute directory authorized by the Session.
 * @param runs - live progress from the training tools.
 * @param maxViewBytes - maximum bytes allowed for the project record.
 * @param runId - select this run if present, or the latest when omitted.
 * @returns the brief and history, or an empty state before the first brief.
 * @throws if the record is damaged or cannot be read. The Remote maps failures to a data-free state.
 */
export function readTrainingView(folder: string, runs: Pick<Runs, 'progress'>, maxViewBytes: number, runId?: string): EidolonTrainingSnapshot {
  const project = Project.read(folder, { localOnly: true, maxViewBytes })
  if (project === undefined) return { state: 'empty' }
  const briefs = project.briefs.reverse()
  const latest = briefs[0]
  if (latest === undefined) return { state: 'empty' }
  let selected: EidolonTrainingRunDetail | undefined
  const history = project.runs.reverse().map((run, index): EidolonTrainingRun => {
    const { id, version, created, end } = run
    if (!/^run-[1-9]\d*$/u.test(id)) throw new TrainingError('Invalid training run id', 'RECORD_DAMAGED')
    const live = end === undefined ? runs.progress(project, id) : undefined
    const stage = STAGES.find(value => value === live?.stage)
    const seconds = end?.seconds ?? live?.seconds
    const current = stage === undefined || stage === 'unreachable' ? 'pending' : 'active'
    const item: EidolonTrainingRun = { id, version, created, status: end?.status ?? current, ...seconds === undefined ? {} : { seconds } }
    if (runId === undefined ? index === 0 : runId === id) selected = details(run, item, stage)
    return item
  })
  return {
    state: 'ready', project: projectView(latest, briefs.map(brief => brief.version)), runs: history,
    ...selected === undefined ? {} : { selected },
  }
}
