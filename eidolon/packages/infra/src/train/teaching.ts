/** Teacher data use and user-confirmed student authorization. */
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type PreToolDecision, type ToolExecution } from '@deepseek-ai/dsh-tools'
import type { LearningSummary, TextRelease } from '../shared/learning.ts'
import { approvalQuote as quote, confirmationCard } from './approval.ts'
import type { Brief } from './brief.ts'
import { sourceComparison } from './comparison.ts'
import { TEXT_ROUTE } from './code.ts'
import { TrainingError } from './error.ts'
import { reviewSchema } from './learning.ts'
import { located, locatedOutput } from './output.ts'
import { acceptedText, type TrainingRecord, type Run } from './record.ts'
import { verifiedSample } from './review-sample.ts'
import type { Runs } from './runs.ts'
import { readTable } from './table.ts'

/** Input for previously generated examples. Teacher metadata cannot grant permission to train. */
export const teacherParameter = {
  type: 'object', additionalProperties: false,
  description: 'For generated labels, record their source and teacher invocation. Review every new version separately.',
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

/** TrainingRecord evidence suitable for the conversation or a client viewing the selected version. */
export function learningSummary(record: TrainingRecord, brief: Brief, run?: string, sessionId = record.sessionId): LearningSummary | undefined {
  const teacher = brief.draft.teacher
  if (!teacher) return
  const { model, sourceDigest, callDigest, gate, inputSource } = teacher
  const { current } = brief.draft.data
  const { comparison } = brief.facts
  const review = record.review(brief.version)
  const evaluation = run ? record.evaluation(run) : undefined
  const selected = run && evaluation ? record.run(run) : undefined
  const canDeliver = sessionId && selected?.authorization?.sessionId === sessionId && selected.gpus === 1
    && teacher.artifact === 'student.safetensors' && evaluation?.verdict === 'passed'
    && evaluation.version === brief.version && selected.end?.result?.model.verification?.weights === evaluation.weights
  const delivery = run ? record.delivery(run) : undefined
  return {
    model, sourceDigest, callDigest, ...gate ? { gate } : {},
    ...inputSource ? { inputSource } : {}, ...current ? { current } : {}, ...comparison ? { comparison } : {},
    ...review ? { review: {
      decision: review.decision, reason: review.reason, sampleSize: review.sample.length,
      ...review.sampledDisagreements === undefined ? {} : { sampledDisagreements: review.sampledDisagreements },
    } } : {},
    ...canDeliver && { canDeliver: true },
    ...delivery?.version === brief.version && { delivery: {
      run: delivery.run, action: delivery.action, state: delivery.state, name: delivery.name, rows: delivery.rows, at: delivery.at,
    } },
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
  throw new TrainingError('Review the latest teacher batch in Playground and confirm the exact version.', 'BRIEF_OUTDATED')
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

function decisionFor(record: TrainingRecord, exec: ToolExecution) {
  const args = reviewArgs.safeParse(exec.arguments)
  const brief = record.brief
  const teacher = brief?.draft.teacher
  if (!brief || !teacher || !args.success || args.data.version !== brief.version) refuse()
  const table = readTable(resolve(record.folder, brief.draft.data.file))
  const { rows, comparison, sampledDisagreements } = verifiedSample(record, brief, table)
  const coverage = { sampleSize: rows.length, ...comparison && { ...comparison, sampledDisagreements } }
  const decision = {
    kind: 'review' as const, ...args.data, trainDigest: brief.facts.digests.train,
    sessionId: record.sessionId, callId: exec.callId, sample: rows.map(row => row.id),
    ...brief.facts.comparison ? { sampledDisagreements } : {},
  }
  const preview = rows.map(exampleText)
  const source = teacher.inputSource ? ' · ' + quote(teacher.inputSource) : ''
  const student = brief.draft.method ? ' → ' + quote(brief.draft.method.summary) : ''
  const description = `${quote(teacher.model.replace(/@([0-9a-f]{8})[0-9a-f]{32,56}$/u, '@$1'))}${student}${source} · v${String(brief.version)}`
  const summary = comparison
    ? {
      en: `${comparison.disagreements} disagreements on ${comparison.compared} paired rows. Sample of ${coverage.sampleSize} rows includes ${sampledDisagreements} disagreements.`,
      zh: `${comparison.compared} 条有对照，${comparison.disagreements} 条分歧。抽样 ${coverage.sampleSize} 条，其中 ${sampledDisagreements} 条分歧。`,
    }
    : { en: 'No reference column.', zh: '未设置对照列。' }
  const accept = decision.decision === 'accept'
  const { reason: audit, displayReason: header } = confirmationCard(record, {
    en: accept
      ? `Allow student use of ${brief.facts.train} teacher-labeled training examples? Decline to stop here. Training needs separate approval.\n${summary.en}\n${description}`
      : `Reject this batch of ${brief.facts.train} examples and stop training preparations? Decline to leave the decision unchanged.\n${summary.en}\n${description}`,
    zh: accept
      ? `允许用这 ${brief.facts.train} 条教师标注训练小模型吗？拒绝会停在这里。开始训练前还会单独确认。\n${summary.zh}\n${description}`
      : `记录“停用这 ${brief.facts.train} 条标注”的决定吗？选择允许会停用这批标注，拒绝则维持原决定。\n${summary.zh}\n${description}`,
  })
  // DSH logs reason, while the interactive Web prompt receives displayReason for this request only.
  const reason = `${audit}\nSummary only. Check source rows ${decision.sample.join(', ')} before deciding. File SHA-256 ${table.digest}.`
  const instruction = excerpt(teacher.instruction, 240)
  const card = {
    en: [header.en, 'Instruction ' + instruction, 'Selected excerpts cannot establish accuracy.', ...preview.map(row => row.en), 'Reason ' + quote(decision.reason)].join('\n'),
    zh: [header.zh, '标注依据 ' + instruction, '抽样片段不能代表整批准确率。', ...preview.map(row => row.zh), '理由 ' + quote(decision.reason)].join('\n'),
  }
  return { decision, reason, card, coverage, binding: JSON.stringify([record.sessionId, record.revision, decision, reason, card]) }
}

/** Register review, independently approved evaluation and local verification for the selected record. */
export function registerTeaching(ctx: Context, runs: Runs, read: (exec: ToolExecution) => TrainingRecord | undefined): void {
  const cards = new WeakMap<ToolExecution['token'], string>()
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const prior = await next()
    if (prior.kind !== 'allow') return prior
    if (exec.name === 'train_verify') {
      const { action, run } = exec.arguments as { action?: string; run: string }
      if (action !== 'evaluate') return prior
      const record = read(exec) ?? refuse()
      const { text, binding } = await runs.evaluation(record, run, exec.signal)
      cards.set(exec.token, binding)
      return { kind: 'ask', ...confirmationCard(record, text) }
    }
    if (exec.name !== 'train_review') return prior
    const { card, reason, binding } = decisionFor(read(exec) ?? refuse(), exec)
    cards.set(exec.token, binding)
    return { kind: 'ask', reason, displayReason: card }
  })
  ctx.tools.register(defineTool({
    name: 'train_review',
    description: 'Request a decision on using teacher labels. For review, audit, preview or training always propose accept so the user can inspect disagreements and decide. Only propose reject if the user explicitly asks to exclude the batch. Summary-only clients must check the source rows. A successful return means the card has already been answered. Training needs a separate card.',
    parameters: {
      version: { type: 'integer', required: true },
      decision: { type: 'string', required: true, enum: ['accept', 'reject'], description: 'accept opens the review card. reject records an explicitly requested exclusion.' },
      reason: { type: 'string', required: true, description: 'Reason for the proposed decision, without sample content.' },
    },
    output: locatedOutput,
    presentCall: () => ({ card: 'generic', kind: 'edit', title: 'Review teacher examples' }),
    execute: async (_args, exec) => {
      const card = cards.get(exec.token)
      cards.delete(exec.token)
      const record = read(exec) ?? refuse()
      const { decision, binding, coverage } = decisionFor(record, exec)
      if (!card || card !== binding) refuse()
      record.append(decision)
      await record.commit()
      const next = decision.decision === 'accept'
        ? 'Label use is approved. If the user requested training, call train_run now for the separate training card using this version.'
        : 'Label use is rejected. Stop and discuss what to change. Do not request training.'
      return located(exec, record, decision.version, {
        decision: decision.decision, version: decision.version, trainingStarted: false, coverage,
        next: next + ' Report disagreements out of compared separately from sampledDisagreements out of sampleSize. Omit missing counts. Never claim human review.',
      })
    },
  }))
  ctx.tools.register(defineTool({
    name: 'train_verify',
    description: 'For an explicit request to reload and independently evaluate a completed bundled student, use evaluate to ask for separate GPU and CPU approval. Use check (default) to import a supplied report locally. Recompute field and critical errors. No deployment.',
    parameters: {
      run: { type: 'string', required: true },
      action: { type: 'string', enum: ['check', 'evaluate'] },
    },
    output: locatedOutput,
    presentCall: args => args.action === 'evaluate'
      ? { card: 'generic', kind: 'execute', title: 'Reload and evaluate on Eidolon Infra' }
      : { card: 'generic', kind: 'edit', title: 'Check the independent report' },
    execute: async ({ run, action }, exec) => {
      if (action === 'evaluate') {
        const card = cards.get(exec.token)
        cards.delete(exec.token)
        if (!card) throw new TrainingError('Request a separate evaluation confirmation.', 'BRIEF_OUTDATED')
        await runs.evaluate(read(exec) ?? refuse(), run, card, exec.signal)
      }
      const record = read(exec) ?? refuse()
      const summary = runs.verify(record, run)
      await record.commit()
      const source = action === 'evaluate' ? 'independent Infra reload and scoring, recomputed locally' : 'supplied report, scores recomputed locally'
      const note = `Reload reproduced all ${summary.matched} original acceptance predictions. A separate set of ${summary.rows} sealed examples was scored. Whole and critical counts are errors. Do not combine the two sets.`
        + ' Passing requires internal acceptance met, fewer whole errors, eligible critical cases and no breach of maxErrors. A negative wholeErrorChange means fewer errors.'
        + ' Internal acceptance measures teacher agreement. An unclear limit has insufficient evidence. If given, needed is the total eligible count at the observed rate, not additional examples.'
        + ' Explain the verdict using this report alone. Do not inspect files, source code or use more tools.'
      const comparison = sourceComparison(record, record.run(run))
      return located(exec, record, summary.version, { ...summary, source, note, ...comparison && { comparison } }, run)
    },
  }))
}

/** @param record - owner history. @param brief - selected version. @param run - selected execution.
 * @param session - caller's current Session.
 * @returns eligibility and the last public receipt without teaching claims or call inputs.
 */
export function textRelease(record: TrainingRecord, brief: Brief, run?: Run, session = record.sessionId): TextRelease | undefined {
  if (brief.draft.method?.code !== TEXT_ROUTE || run?.version !== brief.version || !run.end?.result) return
  const delivery = record.delivery(run.id)
  const eligible = session === record.sessionId && run.authorization.sessionId === session && run.gpus === 0 && acceptedText(brief, run.end)
  return {
    run: run.id, ...eligible && { canDeliver: true, weights: eligible },
    ...delivery && { delivery: {
      run: delivery.run, action: delivery.action, state: delivery.state, name: delivery.name, rows: delivery.rows, at: delivery.at,
    } },
  }
}
