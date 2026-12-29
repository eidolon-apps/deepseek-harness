/** Conversation tools for choosing work, delivering standards and requesting one authorized remote report. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, ToolContextUnavailableError, type ToolExecution } from '@deepseek-ai/dsh-tools'
import type { EidolonWorkItem } from '../shared/training.ts'
import { advise, adviceParameter, researchReview } from './advice.ts'
import { TrainingError } from './error.ts'
import { json, locatedOutput, navigate } from './output.ts'
import { criteriaLimit, readyItem, revisePlan } from './plan.ts'
import { toolRecord } from './tool-record.ts'
import { TrainingRecord } from './record.ts'
import type { Reports } from './reports.ts'

const strings = { type: 'array', items: { type: 'string' } } as const
const reference = {
  id: { type: 'string', required: true },
  version: { type: 'integer', required: true, description: 'Exact item version from an earlier plan in this conversation.' },
} as const
const change = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Use a NEW id when choosing a material or alternative. Keep the shared design intact. Reuse only to amend the same decision. Start with a lowercase letter, up to 64 lowercase letters, digits, hyphens or underscores.' },
    title: { type: 'string' },
    question: { type: 'string', description: 'One decision this work can inform.' },
    unit: { type: 'string', description: 'Required for data, baseline and standard. What counts as one example and what was available at the time.' },
    criteria: { type: 'string', description: `Agreed decision criteria or a requested written standard, up to ${criteriaLimit} characters. Keep proposed methods separate.` },
    deliverable: { type: 'string', enum: ['proposal', 'experiment', 'standard', 'data', 'baseline'], description: 'Use proposal for any research design, alternative or comparison before execution. For a runnable program use experiment with explicit files and outputs. For reports use standard for written criteria, data for preparation, baseline for recorded predictions against references.' },
    decision: {
      type: 'object', additionalProperties: false,
      description: 'Record a judgment as a new proposal with exact sources. Include why on the item.',
      properties: {
        verdict: { type: 'string', required: true, enum: ['supported', 'refuted', 'unresolved'], description: 'How the evidence bears on the original claim, independently of further work.' },
        conclusion: { type: 'string', required: true }, uncertainty: { type: 'string', required: true },
        action: { type: 'string', required: true, enum: ['continue', 'revise', 'wait', 'stop'], description: 'Continue a useful check, revise the approach, wait for a prerequisite or end the study.' },
        next: { type: 'string', description: 'Smallest discriminating check or missing evidence. Required unless stopping. Omit for stop.' },
      },
    },
    experiment: {
      type: 'object', additionalProperties: false, description: 'Approved remote Python program. The working directory contains only files you list. Write declared files under outputs/. No network at runtime.',
      properties: {
        entry: { type: 'string', required: true, description: 'Relative Python script in files.' },
        outputs: { ...strings, required: true, description: 'Paths relative to outputs/. Optional metrics.json contains only a map of finite scalar numbers.' },
        seconds: { type: 'integer', required: true, description: 'Maximum runtime in seconds within the configured budget.' },
        gpus: { type: 'integer', required: true, description: 'GPU count. Use zero for CPU.' },
        packages: { ...strings, description: 'Only exact registry package==version requirements for the worker image.' },
      },
    },
    sources: {
      type: 'array', description: 'Pin exact earlier decision or train_inspect check versions. A check grants no file access. New choice: use shared design. Replacement: use shared parent and replace old choice. Editing a proposal\'s files, method or model requires revise pinned to its current version. Comparison: compare each candidate. Sources grant no permission.',
      items: {
        type: 'object', additionalProperties: false, properties: {
          ...reference,
          run: { type: 'string', description: 'Pin the exact finished attempt for a result. Omit for the design alone. Never substitute a later retry.' },
          role: { type: 'string', required: true, description: 'Purpose of the reference, up to 120 characters.' },
          relation: { type: 'string', required: true, enum: ['use', 'replace', 'revise', 'compare'], description: 'Use for shared context. Replace names the discarded choice, revise the material being edited. Compare at least two distinct versions.' },
        },
      },
    },
    why: { type: 'string', description: 'For a verdict, required reason for the recommendation. Otherwise why the evidence matters.' },
    method: { type: 'string', description: 'One line, at most 1000 characters. Preserve requested methods, code references and constraints. This field never executes code.' },
    model: { type: 'string', description: 'Existing model or version reference. This field never runs the model.' },
    files: { ...strings, description: 'Workspace-relative names only. On a proposal these are unverified references, never read or sent. For an experiment list every file again including the Python entry. Omit input/answer/current for both.' },
    input: { ...strings, description: 'Table reports only. Grouping columns. Empty uses all except answer and current.' },
    answer: { type: 'string', description: 'Reference column for conflicts and comparisons.' },
    current: { type: 'string', description: 'Existing prediction column for baseline comparison.' },
    missing: { ...strings, description: 'Unresolved evidence needed for this deliverable. Clear with an empty array.' },
    dependsOn: { ...strings, description: 'Other item ids whose results are prerequisites.' },
    renew: { type: 'boolean', description: 'Create a new version even with unchanged settings, for example to handle a replaced file.' },
  },
} as const

function requireAgent(exec: ToolExecution): Agent {
  if (!exec.agent) throw new ToolContextUnavailableError('Open this record in a local Session first.')
  return exec.agent
}

function requireRecord(record: TrainingRecord | undefined): TrainingRecord {
  if (!record) throw new TrainingError('Read or create a work plan first.', 'BRIEF_NOT_READY')
  return record
}

function evidence(item: EidolonWorkItem): string {
  if (item.experiment) return item.result
    ? 'Artifacts were reloaded on Infra. Metrics are program outputs, not independent validation. Check missing files.'
    : 'No verified experiment outputs. Follow the original job if its state is uncertain.'
  if (item.deliverable === 'standard') return 'Criteria only. No data or model was evaluated.'
  if (!item.report) return 'No verified result for this version. Follow any pending call before trying again.'
  if (!item.report.kept) return 'No examples remain. There is no evidence for a quality estimate.'
  if (item.deliverable === 'data') return 'Cleaning counts only. No model was evaluated.'
  return 'Exact agreement on retained recorded predictions only. Missing predictions count as wrong. This does not establish independent acceptance.'
}

/**
 * @param ctx - plugin context owning the registrations and pre-execution check.
 * @param reports - verified order, approval and job owner.
 * @param folderOf - current directory of the calling Agent.
 */
export function registerWorkTools(ctx: Context, reports: Reports, folderOf: (agent: Agent) => string): void {
  const read = (exec: ToolExecution, folder: string) => toolRecord(ctx, exec, folder)
  const recordFor = (exec: ToolExecution) => requireRecord(read(exec, folderOf(requireAgent(exec))))
  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    if (exec.name !== 'train_report' || decision.kind !== 'allow') return decision
    const { action, id, version, retryOf, run } = exec.arguments as { action: string; id: string; version: number; retryOf?: string; run?: string }
    if (action !== 'start' && action !== 'retry') return decision
    if (run !== undefined || (action === 'retry') !== !!retryOf) throw new TrainingError('Only a retry requires the exact prior run id.', 'BRIEF_INVALID')
    const record = recordFor(exec)
    const item = readyItem(record.work, id, version, retryOf)
    if (item.deliverable === 'standard') return decision
    return { kind: 'ask', ...await reports.forApproval(record, item, exec, retryOf) }
  })

  ctx.tools.register(defineTool({
    name: 'train_plan',
    description: 'Read with {}. To save a decision include revision (0 on first edit) and items. Pin earlier versions in items[].sources. Put judgments in items[].decision. Never select proposals. For review only use lookup or advise. Never executes.',
    parameters: {
      advise: adviceParameter,
      lookup: { type: 'object', additionalProperties: false, properties: reference },
      revision: { type: 'integer', description: 'Required for every edit. Copy the plan revision from the latest result, including 0 for a new plan. Distinct from item version.' },
      goal: { type: 'string', description: 'Required on creation. Omit on follow-up unless the goal changes. A change revises plans, preserving past judgments.' },
      items: { type: 'array', items: change, description: 'New items require id, title, question and deliverable. Table reports and standards require unit and criteria. Experiments require files and experiment.' },
      selectedIds: { ...strings, description: 'Complete selection of reports and experiments. Exclude proposals. Selection is for review and never by itself requests a start.' },
    },
    output: locatedOutput,
    presentCall: args => args.revision === undefined
      ? { card: 'generic', kind: 'read', title: args.advise ? 'Review the next step' : 'Read the work plan' }
      : { card: 'generic', kind: 'edit', title: 'Update the work plan' },
    execute: async (args, exec) => {
      const folder = folderOf(requireAgent(exec))
      const record = read(exec, folder)
      if (args.advise) {
        if (Object.keys(args).length !== 1) throw new TrainingError('Request advice separately from edits or lookup.', 'BRIEF_INVALID')
        const last = record.active ?? record.runs.at(-1)
        return json(advise(args.advise, {
          plan: reports.summary(record),
          ...record.brief && { specialist: { version: last?.version ?? record.brief.version,
            ...last && { run: last.id }, active: !!last && !last.end } },
        }))
      }
      if (args.lookup) {
        if (Object.keys(args).length !== 1) throw new TrainingError('Read the historical item separately from edits.', 'BRIEF_INVALID')
        const { id, version } = args.lookup
        const check = record.work.observations.find(entry => entry.check.id === id && entry.check.version === version)?.check
        if (check) return navigate(exec, record, { ownerId: record.sessionId, itemId: check.id, version }, { revision: record.work.revision, check })
        const saved = record.work.versions.find(entry => entry.item.id === id && entry.item.version === version)
        const view = reports.summary(record)
        const item = view?.items.find(entry => entry.id === id && entry.version === version)
        if (!saved || !item || !view) throw new TrainingError('No such item version in this conversation.', 'BRIEF_OUTDATED')
        return navigate(exec, record, { ownerId: view.ownerId, itemId: item.id, version }, { revision: record.work.revision, goal: saved.goal, item, ...researchReview(view, [item]) })
      }
      if (Object.keys(args).length > 0) {
        const update = revisePlan(record.work, args)
        exec.signal.throwIfAborted()
        record.append(update)
        await record.commit()
      }
      const plan = reports.summary(record)
      const create = 'First save needs revision 0, goal and items. Save independent choices separately from their later conclusions. Use unselected proposals for a study, including its decision criteria.'
      if (!plan) return json({ revision: 0, items: [], create })
      const { revision, goal, ownerId } = plan
      const observations = plan.observations?.map(({ id, version, title }) => ({ id, version, title }))
      if (!revision) return json({ revision, items: [], observations, create })
      const latest = record.work.latest
      const items = plan.items.filter(item => latest.get(item.id)?.item.version === item.version)
      const past = plan.items.slice(items.length)
      const earlier = Object.keys(args).length ? [] : past.map(({ id, version, title }) => ({ id, version, title }))
      const priorCalls = past.filter(item => item.status === 'running' || item.status === 'pending')
        .map(({ id, version, status }) => ({ id, version, status }))
      const changed = Object.keys(args).length && plan.changedIds ? new Set(plan.changedIds) : undefined
      const focus = changed ? items.filter(row => changed.has(row.id)) : undefined
      return navigate(exec, record, { ownerId, version: revision, plan: true }, {
        ...researchReview(plan, focus),
        revision, goal, items, ...observations && { observations }, ...earlier.length ? { earlier } : {}, ...priorCalls.length ? { priorCalls } : {},
      })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'train_report',
    description: 'Only start on a request to execute or produce the result. Stop before this call for preparation, planning or scope review. Start saves a standard locally or asks for one approval. Follow reconnects. Never retry an unknown outcome.',
    parameters: {
      id: { type: 'string', required: true },
      version: { type: 'integer', required: true, description: 'Item version returned by train_plan.' },
      run: { type: 'string', description: 'For follow or stop, pass the current run from read. Required after a retry to avoid acting on another attempt.' },
      retryOf: { type: 'string', description: 'Required only for retry. Exact run of a stopped or failed experiment. Needs fresh approval and unchanged inputs.' },
      action: { type: 'string', required: true, enum: ['read', 'start', 'follow', 'stop', 'retry'], description: 'Start for requested delivery. Follow an existing call without resubmitting. Verify release after stop.' },
    },
    output: locatedOutput,
    presentCall: args => ({
      card: 'generic', kind: args.action === 'read' ? 'read' : 'execute', title: `Work item · ${args.id} · ${args.action}`,
    }),
    execute: async ({ id, version, action, retryOf, run }, exec) => {
      const agent = requireAgent(exec)
      const follower = { owner: agent.id, toolCall: { callId: exec.callId, rootCallId: exec.rootCallId } }
      let record = recordFor(exec)
      const value = record.work.versions.find(entry => entry.item.id === id && entry.item.version === version)
      if (!value) throw new TrainingError('No such item version. Read the plan before continuing.', 'BRIEF_OUTDATED')
      if (value.item.deliverable === 'proposal') throw new TrainingError('Use train_plan lookup to read a proposal. It has no report.', 'BRIEF_NOT_READY')
      if (action === 'follow' || action === 'stop') {
        if ((run !== undefined || value.previous?.length) && run !== value.start?.run) {
          throw new TrainingError('Read this item and specify the current attempt before following or stopping it.', 'BRIEF_OUTDATED')
        }
      } else if (run !== undefined) {
        throw new TrainingError('Use run only when following or stopping an existing attempt.', 'BRIEF_INVALID')
      }
      let job
      if (action === 'start' || action === 'retry') {
        const item = readyItem(record.work, id, version, retryOf)
        if (item.deliverable === 'standard') {
          record.append({ kind: 'standard', id: item.id, version })
          await record.commit()
        } else {
          const destination = await reports.destination(exec.signal)
          record = recordFor(exec)
          job = await reports.start(record, readyItem(record.work, id, version, retryOf), destination, exec, follower, retryOf)
        }
      } else if (action === 'follow') job = reports.resume(record, value, follower)
      else if (action === 'stop') {
        await reports.stop(record, value)
        const after = record.reopen()
        if (after.sessionId !== record.sessionId) throw new TrainingError('The working directory changed. Check the original record.', 'BRIEF_OUTDATED')
        record = after
      }
      const item = reports.summary(record)?.items.find(entry => entry.id === id && entry.version === version)
      if (!item) throw new TrainingError('The report version is missing.', 'RECORD_DAMAGED')
      return navigate(exec, record, { ownerId: record.sessionId, version, itemId: item.id }, {
        goal: value.goal, item, evidence: evidence(item), ...job ? { job } : {},
      })
    },
  }))
}
