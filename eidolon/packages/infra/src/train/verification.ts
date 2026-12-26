/** Verify supplied replay material against the frozen order and student artifact before counting new errors. */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { TrainingError } from './error.ts'
import { evaluationSchema, verificationSchema } from './learning.ts'
import { readLocalFile, type Project, type Run } from './record.ts'
import type { Prediction } from './score.ts'

const digest = (content: string) => createHash('sha256').update(content).digest('hex')

/** @returns identity of predictions keyed by acceptance row, independent of the output order. */
export function predictionDigest(predictions: readonly Prediction[]): string {
  const rows = predictions.toSorted((a, b) => a.id - b.id).map(({ id, output }) => [id, output])
  return digest(JSON.stringify(rows))
}

const inputs = z.array(z.object({ id: z.int().positive(), input: z.string() }))
const orderSchema = z.object({ run: z.string(), volume: z.string(), artifact: z.string(), train: inputs, dev: inputs, test: inputs })

function invalid(): never {
  throw new TrainingError('The independent report does not match the student, order or sealed evaluation. Check the original files.', 'RECORD_DAMAGED')
}

function load(path: string, maxBytes: number) {
  try {
    const text = readLocalFile(path, maxBytes)
    return { value: JSON.parse(text) as object, digest: digest(text) }
  } catch (_error) {
    // Do not include the private path or sealed values in a tool failure.
    throw new TrainingError('The order or independent report is missing or unreadable. Check the original Host and report size.', 'DATA_UNREADABLE')
  }
}

function compare({ fields, queries, expected, baseline, candidate, gate }: z.infer<typeof verificationSchema>['verification']) {
  const rows = queries.length
  const index = fields.indexOf(gate.field)
  if (index < 0 || new Set(fields).size !== fields.length || new Set(queries).size !== rows) invalid()
  for (const matrix of [expected, baseline, candidate]) {
    if (matrix.length !== rows || matrix.some(row => row.length !== fields.length)) invalid()
  }
  const eligible = expected.filter(row => row[index] !== gate.falsePositive).length
  const count = (outputs: string[][]) => {
    const errors = fields.map(() => 0)
    let whole = 0
    let critical = 0
    for (const [i, truth] of expected.entries()) {
      const prediction = outputs[i]!
      let wrong = false
      for (const [j, label] of truth.entries()) {
        if (label === prediction[j]) continue
        wrong = true
        errors[j] = errors[j]! + 1
        if (index === j && prediction[j] === gate.falsePositive) critical++
      }
      if (wrong) whole++
    }
    return { whole, critical, errors }
  }
  const original = count(baseline)
  const student = count(candidate)
  return {
    rows, whole: { baseline: original.whole, candidate: student.whole },
    fields: fields.map((field, i) => ({ field, baseline: original.errors[i]!, candidate: student.errors[i]! })),
    critical: { eligible, baseline: original.critical, candidate: student.critical },
  }
}

/**
 * @param project - linked project selected by this message.
 * @param run - completed student run.
 * @param path - immutable private order on the original Host.
 * @param maxBytes - per-file read limit of this installation.
 * @returns recomputed aggregates only. The report supplier remains responsible for new predictions.
 */
export function verifyReport(project: Project, run: Run, path: string, maxBytes: number) {
  const brief = project.briefs.find(value => value.version === run.version)
  const teacher = brief?.draft.teacher
  const result = run.end?.result
  const model = result?.model.verification
  if (!project.sessionId || !brief || !teacher?.gate || !run.authorization || !result || !model || !run.end?.releaseDigest) {
    throw new TrainingError('Select a completed student with a registered holdout, critical rule and saved weights digest.', 'BRIEF_NOT_READY')
  }
  if (project.evaluation(run.id)) throw new TrainingError('This run already has an evaluation. Read train_status instead.', 'BRIEF_OUTDATED')
  const orderFile = load(path, maxBytes)
  const report = load(path.replace(/\.json$/u, '.verification.json'), maxBytes)
  const source = orderSchema.safeParse(orderFile.value)
  const parsed = verificationSchema.safeParse(report.value)
  if (!source.success || !parsed.success) invalid()
  const order = source.data
  const { weights, verification, matched, inference, scoring, dsh_test_matched: total } = parsed.data
  if (orderFile.digest !== run.authorization.scopeDigest || orderFile.digest !== verification.orderDigest
    || order.run !== run.id || order.volume !== result.model.volume || order.artifact !== teacher.artifact
    || model.weights !== weights || model.predictions !== predictionDigest(matched)
    || total !== matched.length || total !== order.test.length || total !== brief.facts.test
    || new Set([teacher.callDigest, inference, scoring]).size !== 3) invalid()
  const ids = new Set(matched.map(row => row.id))
  if (ids.size !== total || order.test.some(row => !ids.has(row.id))) invalid()
  const { fields, queries, expected, baseline, gate } = verification
  if (!isDeepStrictEqual(teacher.gate, gate)
    || digest(JSON.stringify([fields, queries, expected, baseline])) !== teacher.holdoutDigest) invalid()
  const seen = new Set(queries)
  for (const batch of [order.train, order.dev, order.test]) if (batch.some(row => seen.has(row.input))) invalid()
  const stats = compare(verification)
  let verdict: z.infer<typeof evaluationSchema>['verdict'] = 'inconclusive'
  if (stats.critical.candidate > gate.maxErrors || stats.whole.candidate > stats.whole.baseline || result.acceptance.verdict === 'missed') {
    verdict = 'blocked'
  } else if (stats.critical.eligible && stats.whole.candidate < stats.whole.baseline && result.acceptance.verdict === 'met') {
    verdict = 'passed'
  }
  const summary = evaluationSchema.omit({ at: true }).parse({
    kind: 'evaluation', version: run.version, run: run.id, digest: report.digest,
    weights, inference, scoring, matched: total, ...stats, verdict,
  })
  project.append(summary)
  return summary
}
