/** Teacher data use and user-confirmed student authorization. */
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type PreToolDecision, type ToolExecution } from '@deepseek-ai/dsh-tools'
import type { LearningSummary } from '../shared/learning.ts'
import { projectCard } from './approval.ts'
import type { Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import { reviewSchema } from './learning.ts'
import { located, locatedOutput } from './output.ts'
import { projectParameters } from './project-target.ts'
import type { Project } from './record.ts'
import type { Runs } from './runs.ts'
import { verifiedParts } from './split.ts'
import { readTable } from './table.ts'

/** Input for previously generated examples. Teacher metadata cannot grant permission to train. */
export const teacherParameter = {
  type: 'object', additionalProperties: false,
  description: 'For generated labels, record their source and teacher invocation. Use a linked Playground project. Review every new version separately.',
  properties: {
    model: { type: 'string', required: true, description: 'Teacher name and version.' },
    artifact: { type: 'string', description: 'Student weights filename under outputs/model. Required with gate and holdoutDigest for independent reload.' },
    instruction: { type: 'string', required: true, description: 'Generation instruction or its revision, without sensitive example text.' },
    sourceDigest: { type: 'string', required: true, description: 'SHA-256 of the inputs and generation examples.' },
    callDigest: { type: 'string', required: true, description: 'SHA-256 of the teacher invocation identifier.' },
    holdoutDigest: { type: 'string', description: 'Digest of the independent questions and answers. Supply with gate before training. Never read sealed labels.' },
    gate: {
      type: 'object', additionalProperties: false, description: 'Critical false positives on the sealed set.',
      properties: {
        field: { type: 'string', required: true }, falsePositive: { type: 'string', required: true },
        maxErrors: { type: 'integer', required: true },
      },
    },
  },
} as const

/** Project evidence suitable for the conversation or a client viewing the selected version. */
export function learningSummary(project: Project, brief: Brief, run?: string): LearningSummary | undefined {
  const teacher = brief.draft.teacher
  if (!teacher) return
  const { model, sourceDigest, callDigest, gate } = teacher
  const review = project.review(brief.version)
  const evaluation = run ? project.evaluation(run) : undefined
  return {
    model, sourceDigest, callDigest, ...gate ? { gate } : {},
    ...review ? { review: { decision: review.decision, reason: review.reason, sampleSize: review.sample.length } } : {},
    ...evaluation?.version === brief.version ? {
      evaluation: {
        run: evaluation.run, weights: evaluation.weights, inference: evaluation.inference, scoring: evaluation.scoring,
        matched: evaluation.matched, rows: evaluation.rows, whole: evaluation.whole, fields: evaluation.fields,
        critical: evaluation.critical, verdict: evaluation.verdict,
      },
    } : {},
  }
}

const reviewArgs = reviewSchema.pick({ version: true, decision: true, reason: true }).strip()

function refuse(): never {
  throw new TrainingError('Review the latest teacher batch in its linked Playground project and confirm the exact version.', 'BRIEF_OUTDATED')
}

function quote(text: string): string {
  return JSON.stringify(text).replace(/[\p{Cf}\p{Zl}\p{Zp}<>&`\[\]*]/gu, c => '\\u{' + c.codePointAt(0)!.toString(16) + '}')
}

function decisionFor(project: Project, exec: ToolExecution) {
  const args = reviewArgs.safeParse(exec.arguments)
  const brief = project.brief
  const teacher = brief?.draft.teacher
  if (!brief || !teacher || !project.sessionId || !args.success || args.data.version !== brief.version) refuse()
  const { parts } = verifiedParts(readTable(resolve(project.folder, brief.draft.data.file)), brief, project)
  if (!parts.train.length) throw new TrainingError('No training examples to review.', 'BRIEF_NOT_READY')
  // Fixed preview budget for the confirmation card. Include the first, middle and final distinct positions.
  const sample = Array.from(new Set([0, Math.floor(parts.train.length / 2), parts.train.length - 1]), i => parts.train[i]!)
  const decision = {
    kind: 'review' as const, ...args.data, trainDigest: brief.facts.digests.train,
    sessionId: project.sessionId, callId: exec.callId, sample: sample.map(row => row.id),
  }
  const preview = sample.map(row => `#${row.id}  ${quote(row.input.slice(0, 180))} → ${quote(row.answer.slice(0, 120))}`).join('\n')
  const description = `${quote(teacher.model)} · v${brief.version} · ${decision.trainDigest.slice(0, 12)}\n${quote(teacher.instruction)}\n${preview}`
  const accept = decision.decision === 'accept'
  const card = projectCard(project, {
    en: `${accept ? 'Allow' : 'Reject'} student use of ${parts.train.length} synthetic training examples? Sample excerpts follow. Training needs separate approval.\n${description}\nReason ${quote(decision.reason)}`,
    zh: `是否${accept ? '允许' : '拒绝'}学生使用这 ${parts.train.length} 条合成训练样本？以下仅展示抽样片段。训练仍需单独批准。\n${description}\n理由 ${quote(decision.reason)}`,
  })
  return { decision, card, binding: JSON.stringify([project.viewId, project.projectRevision, decision, card]) }
}

/** Register review and local verification against the same authorized project reader as the training tools. */
export function registerTeaching(ctx: Context, runs: Runs, read: (exec: ToolExecution) => Project | undefined): void {
  const cards = new WeakMap<ToolExecution['token'], string>()
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const prior = await next()
    if (exec.name !== 'train_review' || prior.kind !== 'allow') return prior
    const { card, binding } = decisionFor(read(exec) ?? refuse(), exec)
    cards.set(exec.token, binding)
    return { kind: 'ask', reason: card.en, displayReason: card }
  })
  ctx.tools.register(defineTool({
    name: 'train_review',
    description: 'Ask the user to approve or reject this teacher batch for student training. Shows excerpts of training rows. A decision never launches training.',
    parameters: {
      ...projectParameters, version: { type: 'integer', required: true },
      decision: { type: 'string', required: true, enum: ['accept', 'reject'] },
      reason: { type: 'string', required: true, description: 'Reason for the proposed decision, without sample content.' },
    },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'edit', title: 'Review teacher examples' }),
    execute: async (_args, exec) => {
      const card = cards.get(exec.token)
      cards.delete(exec.token)
      const project = read(exec) ?? refuse()
      const { decision, binding } = decisionFor(project, exec)
      if (!card || card !== binding) refuse()
      project.append(decision)
      await project.commit()
      return located(exec, project, decision.version, { decision: decision.decision, version: decision.version, trainingStarted: false })
    },
  }))
  ctx.tools.register(defineTool({
    name: 'train_verify',
    description: 'Check a supplied independent reload and evaluation receipt against a completed run and held-out set. Recompute field and critical errors. No network or deployment. A threshold pass does not certify the supplied evidence.',
    parameters: { ...projectParameters, run: { type: 'string', required: true } },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'edit', title: 'Check the independent report' }),
    execute: async ({ run }, exec) => {
      const project = read(exec) ?? refuse()
      const summary = runs.verify(project, run)
      await project.commit()
      return located(exec, project, summary.version, { ...summary, source: 'supplied report, scores recomputed locally' }, run)
    },
  }))
}
