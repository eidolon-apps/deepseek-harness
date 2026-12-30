/** The model-facing training tools. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, ToolArgsError, ToolContextUnavailableError, validateJsonSchemaValue, type ToolExecution } from '@deepseek-ai/dsh-tools'
import { RUN_TOOL } from './approval.ts'
import { baselineSchema } from './baseline.ts'
import { MARKABLE, METRICS } from './brief.ts'
import { briefApproval } from './brief-approval.ts'
import type { ArtifactLocations } from './artifacts.ts'
import { registerDelivery } from './delivery.ts'
import { TrainingError } from './error.ts'
import { Approvals } from './execution.ts'
import { registerTeaching, teacherParameter } from './teaching.ts'
import { checkSource, errors, measureBaseline, prepareBrief, saveReviewedBrief, status, TEMPLATES, type BriefChange } from './operations.ts'
import { json, located, locatedOutput, navigate } from './output.ts'
import { toolRecord } from './tool-record.ts'
import type { Follower, Runs } from './runs.ts'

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
 * @param locations - current user-message reference index.
 * @param folderOf - an agent's working directory.
 */
export function registerTools(ctx: Context, runs: Runs, folderOf: (agent: Agent) => string, locations?: () => Pick<ArtifactLocations, 'references'> | undefined): void {
  const agentOf = (exec: ToolExecution): Agent => {
    if (exec.agent === undefined) throw new ToolContextUnavailableError(`${exec.name} needs the agent whose working directory it works in`)
    return exec.agent
  }
  const folder = (exec: ToolExecution): string => folderOf(agentOf(exec))
  const read = (exec: ToolExecution) => toolRecord(ctx, exec, folder(exec))
  const follower = (exec: ToolExecution): Follower => ({ owner: agentOf(exec).id, toolCall: { callId: exec.callId, rootCallId: exec.rootCallId } })

  registerTeaching(ctx, runs, read)
  registerDelivery(ctx, runs.delivery, read, locations)

  ctx.tools.register(defineTool({
    name: 'train_inspect',
    description: 'Check a table locally. Saves a versioned aggregate check in this Session, without changing the plan or requesting compute. Stop here for inspection alone. Cite its check id and version in sources if planning later. With input and answer, count repeated inputs and conflicting answers. A source report contains only column names and statistics. When the table matches the latest brief, the report covers only training rows and can include values, examples and monthly label shares. Use this tool to inspect the data. Never read the source rows another way.',
    parameters: {
      file: { type: 'string', required: true, description: 'CSV, TSV, JSON, or JSONL file; absolute or relative to the working directory.' },
      input: { type: 'array', items: { type: 'string' }, description: 'Columns the model would read.' },
      answer: { type: 'string', description: 'Column with the right answer.' },
      filters,
      rows: { type: 'array', items: { type: 'integer' }, description: 'Up to 10 source row numbers, starting at 1. Only matching training rows can be shown.' },
    },
    output: locatedOutput,
    presentCall: args => ({ card: 'generic', kind: 'read', title: `Check ${args.file}` }),
    execute: async (args, exec) => {
      const directory = folder(exec)
      const record = read(exec)
      const { result, check } = await checkSource(directory, args, record)
      const { id, version, digest } = check
      return navigate(exec, record, { ownerId: record.sessionId, itemId: id, version }, { ...result, check: { id, version, digest } })
    },
  }))

  const briefs = new Approvals<ReturnType<typeof prepareBrief>>()
  const briefTool = defineTool({
    name: 'train_brief',
    description: 'Save a training brief. For inspection or proposals alone use train_inspect or train_plan. New row assignments require a user decision and fix training, self-test and acceptance roles in this Session. After refusal, stop and wait for a new request. Training requires separate approval. Supply goal, data, input, answer, main and limits initially, then only changes to the latest version or based_on. Returns the version, changes, counts, outstanding requirements and limits with too few acceptance rows.',
    parameters: {
      goal: { type: 'string', description: 'What the user wants, in their own words.' },
      teacher: teacherParameter,
      data: { type: 'string', description: 'The table file.' },
      input: { type: 'array', items: { type: 'string' }, description: 'Columns the model reads.' },
      answer: { type: 'string', description: 'Column with the right answer.' },
      current: { type: 'string', description: 'Column with what is used today, if the table has one; it is compared on the same rows. An empty string removes it.' },
      filters,
      split_by_time: { type: 'string', description: 'Date column for reserving the newest input groups for acceptance and self-test. Otherwise a stable input hash assigns groups. An empty string removes the date column.' },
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
          template: { type: 'string', enum: TEMPLATES, description: 'Default text-route for one supplied text column with 2–20 labels. Built in, CPU, no code folder, supports trials and release. text-classify-small copies editable code for custom offline experiments.' },
          code: { type: 'string', description: 'Folder in the working directory with train.py and predict.py. With `template`, the name of the copy.' },
          gpus: { type: 'integer', description: '0 trains on CPUs.' },
          minutes: { type: 'integer', description: 'Single run time cap if specified together with the method. Prefer top-level minutes. Never specify both.' },
          memory_gib: { type: 'integer', description: 'Memory of the run in GiB. Leave it out at first; when a run ended for lack of memory, set more than the `memory_gib` that train_status reports for it.' },
          params: { type: 'json', description: 'Map of training parameters. Numbers, strings and booleans set keys. Set a key to null to remove it. Omitted keys carry over from the selected version.' },
        },
      },
      minutes: { type: 'integer', description: 'Most minutes one confirmation may use, training and acceptance together.' },
      chosen_by_agent: {
        type: 'array', items: { type: 'string', enum: MARKABLE },
        description: 'Top-level names only for values you chose. Use ["method"] for any proposed method parameters or summary, never dotted names. `limits` marks every limit of the call.',
      },
      preserve_from_run: { type: 'string', description: 'When improving a finished run under the same conditions, name it here. Derive its brief and preserve data, split, baseline, code, base model, teacher, sealed set and all limits. Change only student settings.' },
      based_on: { type: 'integer', description: 'Start from this version instead of the newest, when the user names an older one.' },
    },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'edit', title: 'Write the task brief' }),
    execute: async (_change, exec) => {
      const prepared = briefs.take(exec.token)
      const result = await saveReviewedBrief(prepared)
      return located(exec, prepared.record, result.version, result)
    },
  })
  ctx.on('tools/pre-execute', async (exec, next) => {
    const prior = await next()
    if (exec.name !== briefTool.name || prior.kind !== 'allow') return prior
    // defineTool validates at dispatch, after the approval prompt.
    const violations = validateJsonSchemaValue(briefTool.parameters, exec.arguments, '')
    if (violations.length) throw new ToolArgsError(violations)
    const prepared = prepareBrief(read(exec), exec.arguments as BriefChange)
    briefs.bind(exec.token, prepared)
    if (!prepared.needsDecision) return prior
    return { kind: 'ask', ...briefApproval(prepared) }
  })
  ctx.tools.register(briefTool)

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
    execute: async (args, exec) => {
      const parsed = baselineSchema.safeParse(args)
      if (!parsed.success) throw new TrainingError(`${args.kind} needs ${parsed.error.issues.map(({ path }) => path.join('.')).join(', ')}`, 'BRIEF_INVALID')
      const record = read(exec)
      const result = measureBaseline(record, parsed.data)
      await record.commit()
      return located(exec, record, result.version, result)
    },
  }))

  ctx.tools.register(defineTool({
    name: RUN_TOOL,
    description: 'Ask the user to confirm training the newest version of the brief on Eidolon Infra, and submit it when they confirm. The card shows the connected site and workspace, method, hardware and time limit. One confirmation covers one training and its acceptance. You are told when the run ends. After a refusal, do not start training another way. Show the card again only when asked.',
    parameters: { version: { type: 'integer', required: true, description: 'The newest version, which the user is asked to confirm.' } },
    output: locatedOutput,
    presentCall: args => ({ card: 'generic', kind: 'execute', title: `Train version ${String(args.version)} on Eidolon Infra` }),
    execute: async (args, exec) => {
      const { record, ...started } = await runs.startApproved(() => read(exec), args.version, follower(exec), exec)
      return located(exec, record, args.version, {
        ...started, note: 'The user approved this run. DSH queued the order locally. No further confirmation is needed. This receipt does not establish whether Infra accepted the order or training began. End the turn and wait for the background update. Do not poll or resubmit.',
      }, started.run)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'train_status',
    description: 'Report the record history and one run in detail. During a run, show its stage, elapsed seconds and the last progress line from training only. Finished runs include scores for acceptance, self-test and the baseline. For an unclear limit, `needed` gives the number of rows needed to settle it. For a finished revision, check comparison against its source run for comparable scores and regressions before suggesting a trial.',
    parameters: { run },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'read', title: 'Look at the training record' }),
    execute: (args, exec) => {
      const record = read(exec)
      const result = status(record, runs, args.run, follower(exec))
      if (record?.brief === undefined) return json(result)
      const run = record.runs.length === 0 ? undefined : record.run(args.run)
      return located(exec, record, run?.version ?? record.brief.version, result, run?.id)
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
      const record = read(exec)
      const run = record.run(args.run)
      return located(exec, record, run.version, errors(record, runs, args), run.id)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'train_stop',
    description: 'Cancel an active training run on Eidolon Infra immediately when asked, before replying. No confirmation needed. To stop a deployed private function, use train_deliver with action stop.',
    parameters: { run },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'execute', title: 'Stop the training' }),
    execute: async (args, exec) => {
      const record = read(exec)
      const target = args.run === undefined ? record.active ?? record.run() : record.run(args.run)
      await runs.stop(record, target)
      return located(exec, record, target.version, {
        run: target.id, stopped: true, minutes_limit: target.minutes, note: 'Nothing of this run is running any more. Its confirmation is used up.',
      }, target.id)
    },
  }))
}
