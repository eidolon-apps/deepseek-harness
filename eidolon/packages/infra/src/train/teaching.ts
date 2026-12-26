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
import { verifiedSample } from './review-sample.ts'
import type { Runs } from './runs.ts'
import { readTable } from './table.ts'

/** Input for previously generated examples. Teacher metadata cannot grant permission to train. */
export const teacherParameter = {
  type: 'object', additionalProperties: false,
  description: 'For generated labels, record their source and teacher invocation. Use a linked Playground project. Review every new version separately.',
  properties: {
    model: { type: 'string', required: true, description: 'Teacher name and version.' },
    inputSource: { type: 'string', description: 'Optional input dataset name and revision, up to 160 characters. No file paths, URLs or raw examples.' },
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
  const { model, sourceDigest, callDigest, gate, inputSource } = teacher
  const { current } = brief.draft.data
  const { comparison } = brief.facts
  const review = project.review(brief.version)
  const evaluation = run ? project.evaluation(run) : undefined
  return {
    model, sourceDigest, callDigest, ...gate ? { gate } : {},
    ...inputSource ? { inputSource } : {}, ...current ? { current } : {}, ...comparison ? { comparison } : {},
    ...review ? { review: {
      decision: review.decision, reason: review.reason, sampleSize: review.sample.length,
      ...review.sampledDisagreements === undefined ? {} : { sampledDisagreements: review.sampledDisagreements },
    } } : {},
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

function excerpt(text: string, length: number): string {
  return text.length > length ? quote(text.slice(0, length)) + '…' : quote(text)
}

function exampleText(row: ReturnType<typeof verifiedSample>['rows'][number]) {
  const prefix = `#${String(row.id)} ${quote(row.input)}`
  const teacher = quote(row.answer)
  if (row.status === 'missing') return { en: `${prefix} · No reference · Teacher ${teacher}.`, zh: `${prefix} · 无对照 · 教师 ${teacher}。` }
  const agrees = row.status === 'agree'
  const prior = quote(row.reference)
  return {
    en: `${prefix} · ${agrees ? 'Match' : 'Disagreement'} · Reference ${prior} · Teacher ${teacher}.`,
    zh: `${prefix} · ${agrees ? '一致' : '分歧'} · 对照 ${prior} · 教师 ${teacher}。`,
  }
}

function decisionFor(project: Project, exec: ToolExecution) {
  const args = reviewArgs.safeParse(exec.arguments)
  const brief = project.brief
  const teacher = brief?.draft.teacher
  if (!brief || !teacher || !project.sessionId || !args.success || args.data.version !== brief.version) refuse()
  const table = readTable(resolve(project.folder, brief.draft.data.file))
  const { rows, comparison, sampledDisagreements } = verifiedSample(project, brief, table)
  const coverage = comparison && { ...comparison, sampledDisagreements }
  const decision = {
    kind: 'review' as const, ...args.data, trainDigest: brief.facts.digests.train,
    sessionId: project.sessionId, callId: exec.callId, sample: rows.map(row => row.id),
    ...brief.facts.comparison ? { sampledDisagreements } : {},
  }
  const preview = rows.map(exampleText)
  const source = teacher.inputSource ? ' · ' + quote(teacher.inputSource) : ''
  const student = brief.draft.method ? ' → ' + quote(brief.draft.method.summary) : ''
  const description = `${quote(teacher.model)}${student}${source} · v${String(brief.version)} · ${decision.trainDigest.slice(0, 12)}`
  const summary = comparison
    ? {
      en: `${comparison.disagreements} disagreements on ${comparison.compared} paired rows. Sample includes ${sampledDisagreements} disagreements.`,
      zh: `${comparison.compared} 条有对照，${comparison.disagreements} 条分歧。抽样中含 ${sampledDisagreements} 条分歧。`,
    }
    : { en: 'No reference column.', zh: '未设置对照列。' }
  const accept = decision.decision === 'accept'
  const header = projectCard(project, {
    en: `${accept ? 'Allow' : 'Reject'} student use of ${brief.facts.train} teacher-labeled training examples? Training needs separate approval.\n${description}\n${summary.en}`,
    zh: `是否${accept ? '允许' : '拒绝'}学生使用这 ${brief.facts.train} 条教师标注的训练样本？训练另批。\n${description}。\n${summary.zh}`,
  })
  // DSH logs reason, while the interactive Web prompt receives displayReason for this request only.
  const reason = `${header.en}\nSummary only. Check source rows ${decision.sample.join(', ')} before deciding. File SHA-256 ${table.digest}.`
  const instruction = excerpt(teacher.instruction, 240)
  const card = {
    en: [header.en, 'Instruction ' + instruction, 'Selected excerpts cannot establish accuracy.', ...preview.map(row => row.en), 'Reason ' + quote(decision.reason)].join('\n'),
    zh: [header.zh, '标注依据 ' + instruction, '抽样片段不能代表整批准确率。', ...preview.map(row => row.zh), '理由 ' + quote(decision.reason)].join('\n'),
  }
  return { decision, reason, card, coverage, binding: JSON.stringify([project.viewId, project.projectRevision, decision, reason, card]) }
}

/** Register review and local verification against the same authorized project reader as the training tools. */
export function registerTeaching(ctx: Context, runs: Runs, read: (exec: ToolExecution) => Project | undefined): void {
  const cards = new WeakMap<ToolExecution['token'], string>()
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const prior = await next()
    if (exec.name !== 'train_review' || prior.kind !== 'allow') return prior
    const { card, reason, binding } = decisionFor(read(exec) ?? refuse(), exec)
    cards.set(exec.token, binding)
    return { kind: 'ask', reason, displayReason: card }
  })
  ctx.tools.register(defineTool({
    name: 'train_review',
    description: 'Ask to allow or reject the teacher batch for student use. Web shows training excerpts prioritizing disagreements with current. Summary-only clients must check the source rows. Approval does not certify accuracy or launch training.',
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
      const { decision, binding, coverage } = decisionFor(project, exec)
      if (!card || card !== binding) refuse()
      project.append(decision)
      await project.commit()
      return located(exec, project, decision.version, {
        decision: decision.decision, version: decision.version, trainingStarted: false, ...coverage ? { coverage } : {},
      })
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
