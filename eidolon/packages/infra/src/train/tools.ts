/** The model-facing training tools. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, ToolContextUnavailableError, type ToolExecution } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { EidolonTrainingTarget } from '../shared/training.ts'
import { RUN_TOOL } from './approval.ts'
import { baselineSchema } from './baseline.ts'
import { MARKABLE, METRICS } from './brief.ts'
import { TrainingError } from './error.ts'
import { errors, inspectTable, measureBaseline, status, TEMPLATES, writeBrief, type BriefChange } from './operations.ts'
import { Project } from './record.ts'
import type { Follower, Runs } from './runs.ts'

const text = (value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }]
/** A tool's result as the plain JSON that the registry records. */
const json = (value: object): Promise<JsonValue> => Promise.resolve(JSON.parse(JSON.stringify(value)) as JsonValue)
const output = { schema: { type: 'json' }, render: (_args: unknown, value: unknown) => text(value) } as const

/** Keep navigation out of the model-facing text and the values returned to nested tool callers. */
function located(exec: ToolExecution, project: Project, version: number, value: object, runId?: string): Promise<JsonValue> {
  if (exec.callId !== exec.rootCallId) return json(value)
  const eidolonTraining: EidolonTrainingTarget = { projectId: project.viewId, version, ...runId === undefined ? {} : { runId } }
  return json({ ...value, eidolonTraining })
}

function hasTarget(value: JsonValue): value is { [key: string]: JsonValue; eidolonTraining: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, 'eidolonTraining')
}

const locatedOutput = {
  schema: output.schema,
  render: (_args: unknown, value: JsonValue) => {
    if (!hasTarget(value)) return text(value)
    const { eidolonTraining: _navigation, ...body } = value
    return text(body)
  },
  presentationMeta: (_args: unknown, value: JsonValue) => hasTarget(value) ? { eidolonTraining: value.eidolonTraining } : null,
} as const

const filters = {
  type: 'array', description: 'Keep only rows that match all of these. `from` and `before` compare full dates such as 2025-07-01.',
  items: {
    type: 'object', additionalProperties: false,
    properties: {
      column: { type: 'string', required: true },
      op: { type: 'string', required: true, enum: ['from', 'before', 'is', 'not'] },
      value: { type: 'string', required: true },
    },
  },
} as const
const measure = {
  metric: {
    type: 'string', required: true, enum: METRICS,
    description: 'miss: rows of class `of` that got another answer. false_alarm: rows of other classes answered as `of`. wrong: any wrong answer. manual: rows handed to a person because the model is unsure.',
  },
  of: { type: 'string', description: 'The class, for miss and false_alarm only.' },
} as const
const run = { type: 'string', description: 'Run id such as run-2. Default: the newest run.' } as const

/**
 * Register the training tools.
 * @param ctx - the plugin's Context, which owns the registrations.
 * @param runs - the runs this Host follows.
 * @param folderOf - an agent's project folder.
 */
export function registerTools(ctx: Context, runs: Runs, folderOf: (agent: Agent) => string): void {
  const agentOf = (exec: ToolExecution): Agent => {
    if (exec.agent === undefined) throw new ToolContextUnavailableError(`${exec.name} needs the agent whose project folder it works in`)
    return exec.agent
  }
  const folder = (exec: ToolExecution): string => folderOf(agentOf(exec))
  const follower = (exec: ToolExecution): Follower => ({ owner: agentOf(exec).id, toolCall: { callId: exec.callId, rootCallId: exec.rootCallId } })

  ctx.tools.register(defineTool({
    name: 'train_inspect',
    description: 'Check a table for columns, missing values, personal information and instructions. With input and answer, count repeated inputs and conflicting answers. A source report contains only column names and statistics. When the table matches the latest brief, the report covers only training rows and can include values, examples and monthly label shares. Use this tool to inspect the data. Never read the source rows another way.',
    parameters: {
      file: { type: 'string', required: true, description: 'CSV, TSV, JSON, or JSONL file; absolute or relative to the project folder.' },
      input: { type: 'array', items: { type: 'string' }, description: 'Columns the model would read.' },
      answer: { type: 'string', description: 'Column with the right answer.' },
      filters,
      rows: { type: 'array', items: { type: 'integer' }, description: 'Up to 10 source row numbers, starting at 1. Only matching training rows can be shown.' },
    },
    output: locatedOutput,
    presentCall: args => ({ card: 'generic', kind: 'read', title: `Check ${args.file}` }),
    execute: (args, exec) => {
      const directory = folder(exec)
      const project = Project.read(directory)
      const result = inspectTable(directory, args, project)
      return project && result.version !== undefined ? located(exec, project, result.version, result) : json(result)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'train_brief',
    description: 'Record the next version of the task brief: goal, data, limits, method, and time limit. Pass only what changes; everything else carries over from the newest version, or from `based_on`. The first version needs goal, data, input, answer, main, and limits. Returns the version, what changed, the row counts, what still keeps it from being trained, and the limits that the acceptance rows are too few to confirm. The brief is kept in the project folder and is given to you again before every request.',
    parameters: {
      goal: { type: 'string', description: 'What the user wants, in their own words.' },
      data: { type: 'string', description: 'The table file.' },
      input: { type: 'array', items: { type: 'string' }, description: 'Columns the model reads.' },
      answer: { type: 'string', description: 'Column with the right answer.' },
      current: { type: 'string', description: 'Column with what is used today, if the table has one; it is compared on the same rows. An empty string removes it.' },
      filters,
      split_by_time: { type: 'string', description: 'Date column: the newest rows become self-test and acceptance. Without it rows are drawn at random. An empty string removes it.' },
      main: { type: 'object', additionalProperties: false, properties: measure, description: 'Compares versions that all keep the limits.' },
      limits: {
        type: 'array', description: 'Limits to add or change; the others stay.',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            ...measure,
            max: { oneOf: [{ type: 'number' }, { type: 'null' }], required: true, description: 'Highest allowed percentage, 0 to 100; null removes the limit.' },
            chosen_by: { type: 'string', required: true, enum: ['user', 'agent'], description: '`user` only when the user named this number or picked it. `agent` when you chose it, also after "you decide".' },
          },
        },
      },
      rules: { type: 'array', items: { type: 'string' }, description: 'Every requirement of the user that no other field holds, in their words. Replaces the list.' },
      method: {
        type: 'object', additionalProperties: false, description: 'How to train, from a template or from code that exists already.',
        properties: {
          summary: { type: 'string', description: 'One sentence the user understands; it is on the card. Required the first time a method is set, also with a template.' },
          template: { type: 'string', enum: TEMPLATES, description: 'Copy this template into the project folder and use it as `code`. The skill says what each fits.' },
          code: { type: 'string', description: 'Folder in the project folder with train.py and predict.py. With `template`, the name of the copy.' },
          gpus: { type: 'integer', description: '0 trains on CPUs.' },
          memory_gib: { type: 'integer', description: 'Memory of the run in GiB. Leave it out at first; when a run ended for lack of memory, set more than the `memory_gib` that train_status reports for it.' },
          params: { type: 'json', description: 'Object of parameters handed to the code; keys you pass are added to the earlier ones.' },
        },
      },
      minutes: { type: 'integer', description: 'Most minutes one confirmation may use, training and acceptance together.' },
      chosen_by_agent: {
        type: 'array', items: { type: 'string', enum: MARKABLE },
        description: 'Arguments of this call whose values you chose because the user did not say. `limits` marks every limit of the call.',
      },
      based_on: { type: 'integer', description: 'Start from this version instead of the newest, when the user names an older one.' },
    },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'edit', title: 'Write the task brief' }),
    // The schema above admits exactly the fields of an amendment; `params` is checked with the draft.
    execute: (args, exec) => {
      const project = Project.open(folder(exec))
      const result = writeBrief(project, structuredClone(args) as BriefChange)
      return located(exec, project, result.version, result)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'train_baseline',
    description: 'Measure, on the self-test rows and against the limits of the brief, how well a way without training does: a column of the table that holds what is used today, keyword rules, or always the same answer. Use it before proposing to train. The last one measured is also compared with every trained model on the acceptance rows.',
    parameters: {
      kind: { type: 'string', required: true, enum: ['column', 'keywords', 'constant'] },
      column: { type: 'string', description: 'For column.' },
      rules: {
        type: 'array', description: 'For keywords: the first rule with a word that the input contains gives the answer.',
        items: { type: 'object', additionalProperties: false, properties: { answer: { type: 'string', required: true }, words: { type: 'array', required: true, items: { type: 'string' } } } },
      },
      otherwise: { type: 'string', description: 'For keywords: the answer when no word matches.' },
      answer: { type: 'string', description: 'For constant.' },
    },
    output: locatedOutput,
    presentCall: args => ({ card: 'generic', kind: 'other', title: `Measure a way without training: ${args.kind}` }),
    execute: (args, exec) => {
      const parsed = baselineSchema.safeParse(args)
      if (!parsed.success) throw new TrainingError(`${args.kind} needs ${parsed.error.issues.map(({ path }) => path.join('.')).join(', ')}`, 'BRIEF_INVALID')
      const project = Project.open(folder(exec))
      const result = measureBaseline(project, parsed.data)
      return located(exec, project, result.version, result)
    },
  }))

  ctx.tools.register(defineTool({
    name: RUN_TOOL,
    description: 'Ask the user to confirm training the newest version of the brief on Eidolon Infra, and submit it when they confirm. The user sees a card with the method, the hardware, and the time limit. One confirmation pays for one training and its acceptance. Returns at once; you are told when the run ends. A refusal means that the user did not confirm: do not start it another way, and show the card again only when they ask for it.',
    parameters: { version: { type: 'integer', required: true, description: 'The newest version, which the user is asked to confirm.' } },
    output: locatedOutput,
    presentCall: args => ({ card: 'generic', kind: 'execute', title: `Train version ${String(args.version)} on Eidolon Infra` }),
    execute: (args, exec) => {
      const project = Project.read(folder(exec))
      if (project === undefined) throw new TrainingError('the approved project is no longer here', 'BRIEF_OUTDATED')
      const started = runs.startApproved(project, args.version, follower(exec), exec)
      return located(exec, project, args.version, {
        ...started, note: 'Submitted. It continues when this computer sleeps. You are told when it ends; until then answer questions with train_status.',
      }, started.run)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'train_status',
    description: 'Report the project history and one run in detail. During a run, show its stage, elapsed seconds and the last progress line from training only. Finished runs include scores for acceptance, self-test and the baseline. For an unclear limit, `needed` gives the number of rows needed to settle it.',
    parameters: { run },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'read', title: 'Look at the training record' }),
    execute: (args, exec) => {
      const project = Project.read(folder(exec))
      const result = status(project, runs, args.run, follower(exec))
      if (project?.brief === undefined) return json(result)
      const run = project.runs.length === 0 ? undefined : project.run(args.run)
      return located(exec, project, run?.version ?? project.brief.version, result, run?.id)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'train_errors',
    description: 'Review mistakes from a finished self-test. For a correction, pass the run and requested source row numbers to see only those mistakes. Without rows, get a summary of wrong answers, monthly counts and examples with their other columns.',
    parameters: {
      run,
      rows: { type: 'array', items: { type: 'integer' }, description: 'Up to 10 source record numbers per call, starting at 1 after the header. Only matching self-test mistakes are returned.' },
      answer: { type: 'string', description: 'Only rows with this right answer.' },
      limit: { type: 'integer', description: 'Examples to show. Default 10.' },
    },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'read', title: 'Look at wrong answers' }),
    execute: (args, exec) => {
      const project = Project.open(folder(exec))
      const run = project.run(args.run)
      return located(exec, project, run.version, errors(project, runs, args), run.id)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'train_stop',
    description: 'Stop a run on Eidolon Infra. Needs no confirmation. Call it as soon as the user says to stop, before replying.',
    parameters: { run },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'execute', title: 'Stop the training' }),
    execute: async (args, exec) => {
      const project = Project.open(folder(exec))
      const target = args.run === undefined ? project.active ?? project.run() : project.run(args.run)
      await runs.stop(project, target)
      return located(exec, project, target.version, {
        run: target.id, stopped: true, minutes_limit: target.minutes, note: 'Nothing of this run is running any more. Its confirmation is used up.',
      }, target.id)
    },
  }))
}
