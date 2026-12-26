/** Conversation tools for choosing work, delivering standards and requesting one authorized remote report. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, ToolContextUnavailableError, type ToolExecution } from '@deepseek-ai/dsh-tools'
import type { EidolonWorkItem } from '../shared/training.ts'
import { TrainingError } from './error.ts'
import { json, locatedOutput, navigate } from './output.ts'
import { readyItem, revisePlan, workHistory } from './plan.ts'
import { projectParameters, toolProject } from './project-target.ts'
import { Project } from './record.ts'
import type { Reports } from './reports.ts'

const strings = { type: 'array', items: { type: 'string' } } as const
const change = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable name, starting with a lowercase letter. Use up to 64 lowercase letters, digits, hyphens and underscores.' },
    title: { type: 'string' },
    question: { type: 'string', description: 'One decision this work can inform.' },
    unit: { type: 'string', description: 'What counts as one example, including the available evidence at the time.' },
    criteria: { type: 'string', description: 'What to measure, critical errors, counterexamples and when to stop. Distinguish proposed from agreed limits.' },
    deliverable: { type: 'string', enum: ['standard', 'data', 'baseline'] },
    why: { type: 'string', description: 'Why this evidence could change the decision.' },
    method: { type: 'string', description: 'Preserve user-requested methods, code references and constraints. This field never executes code.' },
    model: { type: 'string', description: 'Existing model or version reference. This field never runs the model.' },
    files: { ...strings, description: 'Authorized relative project paths. No reading or upload during planning.' },
    input: { ...strings, description: 'Columns defining the grouping key. Empty uses all except answer and current.' },
    answer: { type: 'string', description: 'Reference column for conflicts and comparisons.' },
    current: { type: 'string', description: 'Existing prediction column for baseline comparison.' },
    missing: { ...strings, description: 'Unresolved evidence needed for this deliverable. Clear with an empty array.' },
    dependsOn: { ...strings, description: 'Other item ids whose results are prerequisites.' },
    renew: { type: 'boolean', description: 'Create a new version even with unchanged settings, for example to handle a replaced file.' },
  },
} as const

function requireAgent(exec: ToolExecution): Agent {
  if (!exec.agent) throw new ToolContextUnavailableError('Open this project in a local Session first.')
  return exec.agent
}

function findProject(project: Project | undefined): Project {
  if (!project) throw new TrainingError('Read or create a work plan first.', 'BRIEF_NOT_READY')
  return project
}

function evidence(item: EidolonWorkItem): string {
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
  const read = (exec: ToolExecution, folder: string) => toolProject(ctx, exec, folder, () => reports.read(folder))
  const projectFor = (exec: ToolExecution) => findProject(read(exec, folderOf(requireAgent(exec))))
  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    if (exec.name !== 'train_report' || decision.kind !== 'allow') return decision
    const { action, id, version } = exec.arguments as { action: string; id: string; version: number }
    if (action !== 'start') return decision
    const project = projectFor(exec)
    const item = readyItem(project.work, id, version)
    if (item.deliverable === 'standard') return decision
    const text = await reports.forApproval(project, item, exec)
    return { kind: 'ask', reason: text.en, displayReason: text }
  })

  ctx.tools.register(defineTool({
    name: 'train_plan',
    description: 'Read the current work plan with no arguments. To propose or change independent items, give its revision (0 initially). A new plan needs a goal and each new item needs id, title, question, unit, criteria and deliverable. Preserve omitted fields. Clear optional text with an empty string. Only select items the user chose. Planning reads no source files and never authorizes execution.',
    parameters: {
      ...projectParameters,
      revision: { type: 'integer', description: 'Expected current revision for edits.' },
      goal: { type: 'string', description: 'Shared objective. Changing it revises every item.' },
      items: { type: 'array', items: change },
      selectedIds: { ...strings, description: 'Replace the selection with these ids. New items start unselected.' },
    },
    output: locatedOutput,
    presentCall: args => args.revision === undefined
      ? { card: 'generic', kind: 'read', title: 'Read the work plan' }
      : { card: 'generic', kind: 'edit', title: 'Update the work plan' },
    execute: async ({ projectId: _project, projectRevision: _expected, ...args }, exec) => {
      const folder = folderOf(requireAgent(exec))
      let project = read(exec, folder)
      if (Object.keys(args).length > 0) {
        const update = revisePlan(project?.work ?? workHistory([]), args)
        exec.signal.throwIfAborted()
        project ??= Project.open(folder)
        project.append(update)
        await project.commit()
      }
      if (!project) return json({ revision: 0, items: [] })
      const plan = reports.summary(project)
      if (!plan) return json({ revision: 0, items: [] })
      const { revision, goal, projectId } = plan
      const latest = project.work.latest
      const items = plan.items.filter(item => latest.get(item.id)?.item.version === item.version)
      const priorCalls = plan.items.slice(items.length).filter(item => item.status === 'running' || item.status === 'pending')
        .map(({ id, version, status }) => ({ id, version, status }))
      return navigate(exec, { projectId, version: revision, plan: true }, { revision, goal, items, ...priorCalls.length ? { priorCalls } : {} })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'train_report',
    description: 'Read one exact item or deliver a selected version. Start saves a standard locally. For data or baseline it requests confirmation to send all columns of the listed CSV, TSV, JSON or JSONL files to connected Infra. It groups by input, isolates missing and conflicting records, keeps one per group, and optionally checks recorded predictions against references. It never trains, runs a model or publishes. Follow checks an existing call without resubmitting. Stop requires confirmed release.',
    parameters: {
      ...projectParameters,
      id: { type: 'string', required: true },
      version: { type: 'integer', required: true },
      action: { type: 'string', required: true, enum: ['read', 'start', 'follow', 'stop'] },
    },
    output: locatedOutput,
    presentCall: args => ({
      card: 'generic', kind: args.action === 'read' ? 'read' : 'execute', title: `Report · ${args.id} v${String(args.version)} · ${args.action}`,
    }),
    execute: async ({ id, version, action }, exec) => {
      const agent = requireAgent(exec)
      const follower = { owner: agent.id, toolCall: { callId: exec.callId, rootCallId: exec.rootCallId } }
      let project = projectFor(exec)
      const value = project.work.versions.find(entry => entry.item.id === id && entry.item.version === version)
      if (!value) throw new TrainingError('No such item version. Read the plan before continuing.', 'BRIEF_OUTDATED')
      let job
      if (action === 'start') {
        const item = readyItem(project.work, id, version)
        if (item.deliverable === 'standard') {
          project.append({ kind: 'standard', id: item.id, version })
          await project.commit()
        } else {
          const destination = await reports.destination(exec.signal)
          project = projectFor(exec)
          job = await reports.start(project, readyItem(project.work, id, version), destination, exec, follower)
        }
      } else if (action === 'follow') job = reports.resume(project, value, follower)
      else if (action === 'stop') {
        await reports.stop(project, value)
        const after = project.sessionId ? project.reopen() : projectFor(exec)
        if (after.viewId !== project.viewId) throw new TrainingError('The working directory changed. Check the original project.', 'BRIEF_OUTDATED')
        project = after
      }
      const item = reports.summary(project)?.items.find(entry => entry.id === id && entry.version === version)
      if (!item) throw new TrainingError('The report version is missing.', 'RECORD_DAMAGED')
      return navigate(exec, { projectId: project.viewId, version, itemId: item.id }, {
        goal: value.goal, item, evidence: evidence(item), ...job ? { job } : {},
      })
    },
  }))
}
