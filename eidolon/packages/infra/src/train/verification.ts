/** Verify supplied replay material against the frozen order and student artifact before counting new errors. */
import { createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { relative, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { TrainingError } from './error.ts'
import type { Identity } from './identity.ts'
import { evaluationSchema, verificationSchema } from './learning.ts'
import { readLocalFile, type Project, type Run } from './record.ts'
import { releaseDigest } from './release.ts'
import type { Prediction } from './score.ts'

const digest = (content: string) => createHash('sha256').update(content).digest('hex')

/** @returns identity of predictions keyed by acceptance row, independent of the output order. */
export function predictionDigest(predictions: readonly Prediction[]): string {
  const rows = predictions.toSorted((a, b) => a.id - b.id).map(({ id, output }) => [id, output])
  return digest(JSON.stringify(rows))
}

const inputs = z.array(z.object({ id: z.int().positive(), input: z.string() }))
const orderSchema = z.object({ run: z.string(), volume: z.string(), identity: z.unknown(), artifact: z.string(), train: inputs, dev: inputs, test: inputs })
const sealed = verificationSchema.shape.verification.omit({ orderDigest: true, candidate: true })
  .extend({ holdoutDigest: verificationSchema.shape.verification.shape.orderDigest })

function invalid(): never {
  throw new TrainingError('The independent report does not match the student, order or sealed evaluation. Check the original files.', 'RECORD_DAMAGED')
}

function load(path: string, maxBytes: number) {
  try {
    const text = readLocalFile(path, maxBytes)
    return { value: JSON.parse(text) as object, digest: digest(text) }
  } catch (_error) {
    // Do not include the private path or sealed values in a tool failure.
    throw new TrainingError('The order, sealed set or report is unavailable. Check the original Host and file size. Never ask for sealed rows.', 'DATA_UNREADABLE')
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

function student(project: Project, run: Run, path: string, maxBytes: number) {
  const brief = project.briefs.find(value => value.version === run.version)
  const teacher = brief?.draft.teacher
  const result = run.end?.result
  const model = result?.model.verification
  if (!project.sessionId || !brief || !teacher?.gate || !run.authorization || !result || !model || !run.end?.releaseDigest) {
    throw new TrainingError('Select a completed student with a registered holdout, critical rule and saved weights digest.', 'BRIEF_NOT_READY')
  }
  if (project.evaluation(run.id)) throw new TrainingError('This run already has an evaluation. Read train_status instead.', 'BRIEF_OUTDATED')
  const orderFile = load(path, maxBytes)
  const source = orderSchema.safeParse(orderFile.value)
  if (!source.success || orderFile.digest !== run.authorization.scopeDigest) invalid()
  const order = source.data
  if (order.run !== run.id || order.volume !== result.model.volume || order.artifact !== teacher.artifact) invalid()
  function checkSet({ fields, queries, expected, baseline, gate }: z.infer<typeof sealed> | z.infer<typeof verificationSchema>['verification']) {
    if (!isDeepStrictEqual(teacher?.gate, gate)
      || digest(JSON.stringify([fields, queries, expected, baseline])) !== teacher?.holdoutDigest) invalid()
    const seen = new Set(queries)
    for (const batch of [order.train, order.dev, order.test]) if (batch.some(row => seen.has(row.input))) invalid()
  }
  return { checkSet, order, orderFile, brief, model, result, teacher }
}

/**
 * @param project - project that owns the approved order.
 * @param run - completed student from the initiating Session.
 * @param path - original order.
 * @param file - Host-configured holdout outside the project.
 * @param maxBytes - per-file size limit.
 * @returns exact inputs bound to one independent evaluation. Never expose file paths or sealed data.
 */
export function evaluationScope(project: Project, run: Run, path: string, file: string, maxBytes: number) {
  const { checkSet, orderFile, order, teacher } = student(project, run, path, maxBytes)
  const directory = relative(realpathSync(project.folder), file)
  if (!directory.startsWith('..' + sep)) throw new TrainingError('Keep the sealed set outside the training workspace.', 'BRIEF_INVALID')
  if (run.authorization?.sessionId !== project.sessionId) {
    throw new TrainingError('Request the independent evaluation in the Session that trained the student.', 'BRIEF_OUTDATED')
  }
  if (existsSync(path.replace(/\.json$/u, '.verification.json'))) {
    throw new TrainingError('An independent report is already available. Use train_verify with action check.', 'BRIEF_OUTDATED')
  }
  if (existsSync(path.replace(/\.json$/u, '.verification.submitting'))) {
    throw new TrainingError('Independent evaluation already requested. Check the site and original report before continuing.', 'RUN_ACTIVE')
  }
  if (run.gpus !== 1 || order.artifact !== 'student.safetensors') {
    throw new TrainingError('Automatic evaluation requires the bundled single-GPU student. Supply a separate report for other methods.', 'BRIEF_NOT_READY')
  }
  const holdout = load(file, maxBytes)
  const parsed = sealed.safeParse(holdout.value)
  if (!parsed.success || parsed.data.holdoutDigest !== teacher.holdoutDigest
    || releaseDigest(path, maxBytes, true) !== run.end?.releaseDigest) invalid()
  const { fields, queries, expected, baseline, gate } = parsed.data
  checkSet(parsed.data)
  if (fields.length !== 1 || fields[0] !== gate.field || new Set(queries).size !== queries.length
    || [expected, baseline].some(matrix => matrix.length !== queries.length || matrix.some(row => row.length !== 1))) invalid()
  return {
    rows: queries.length, matched: order.test.length, orderDigest: orderFile.digest, fileDigest: holdout.digest,
    matches: (identity: Identity) => isDeepStrictEqual(identity, order.identity),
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
  const { checkSet, order, orderFile, brief, model, result, teacher } = student(project, run, path, maxBytes)
  const report = load(path.replace(/\.json$/u, '.verification.json'), maxBytes)
  const parsed = verificationSchema.safeParse(report.value)
  if (!parsed.success) invalid()
  const { weights, verification, matched, inference, scoring, dsh_test_matched: total } = parsed.data
  if (orderFile.digest !== verification.orderDigest
    || model.weights !== weights || model.predictions !== predictionDigest(matched)
    || total !== matched.length || total !== order.test.length || total !== brief.facts.test
    || new Set([teacher.callDigest, inference, scoring]).size !== 3) invalid()
  const ids = new Set(matched.map(row => row.id))
  if (ids.size !== total || order.test.some(row => !ids.has(row.id))) invalid()
  checkSet(verification)
  const { gate } = verification
  const stats = compare(verification)
  const { acceptance } = result
  const wholeErrorChange = stats.whole.candidate - stats.whole.baseline
  const criticalExceeded = stats.critical.candidate > gate.maxErrors
  let verdict: z.infer<typeof evaluationSchema>['verdict'] = 'inconclusive'
  if (criticalExceeded || wholeErrorChange > 0 || acceptance.verdict === 'missed') {
    verdict = 'blocked'
  } else if (stats.critical.eligible && wholeErrorChange < 0 && acceptance.verdict === 'met') {
    verdict = 'passed'
  }
  const summary = evaluationSchema.omit({ at: true }).parse({
    kind: 'evaluation', version: run.version, run: run.id, digest: report.digest,
    weights, inference, scoring, matched: total, ...stats, verdict,
  })
  project.append(summary)
  // The tool explains the recorded decision without adding fields to the durable evaluation.
  const basis = {
    internalAcceptance: acceptance,
    independent: { wholeErrorChange, criticalField: gate.field, maxErrors: gate.maxErrors, criticalExceeded },
  }
  return { ...summary, basis }
}
