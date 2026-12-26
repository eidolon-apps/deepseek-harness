/** Durable, bounded evidence for teacher-assisted training. No training examples or holdout labels are stored here. */
import { z } from 'zod'

const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const count = z.int().nonnegative()
const line = z.string().trim().min(1).max(160).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
const measure = z.strictObject({ field: line, falsePositive: line, maxErrors: count })

/** A supplied teacher version, its generation inputs and optional preregistered independent check. */
export const teacherSchema = z.strictObject({
  model: line, instruction: z.string().trim().min(1).max(1000), sourceDigest: digest, callDigest: digest,
  inputSource: line.optional(),
  gate: measure.optional(), holdoutDigest: digest.optional(),
  artifact: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/u).optional(),
}).refine(v => !!v.gate === !!v.holdoutDigest, 'Provide both the holdout digest and the critical limit, or omit both.')

/** A confirmed use decision scoped to one brief and training partition. */
export const reviewSchema = z.strictObject({
  kind: z.literal('review'), at: z.iso.datetime(), version: z.int().positive(), decision: z.enum(['accept', 'reject']),
  reason: z.string().trim().min(1).max(500), trainDigest: digest, sample: z.array(z.int().positive()).min(1),
  sessionId: z.string().min(1), callId: z.string().min(1),
  sampledDisagreements: count.optional(),
})

const comparison = z.strictObject({ baseline: count, candidate: count })
/** Summary of a supplied reload report, recomputed on the Host. */
export const evaluationSchema = z.strictObject({
  kind: z.literal('evaluation'), at: z.iso.datetime(), version: z.int().positive(), run: z.string().min(1),
  digest, weights: digest, inference: digest, scoring: digest, matched: z.int().positive(),
  rows: z.int().positive(), whole: comparison, fields: z.array(comparison.extend({ field: line })).min(1),
  critical: comparison.extend({ eligible: count }), verdict: z.enum(['blocked', 'inconclusive', 'passed']),
})

/** Untrusted report from the private order folder. Only calculated aggregates reach a tool or snapshot. */
export const verificationSchema = z.object({
  weights: digest, inference: digest, scoring: digest, state: z.literal('STOPPED'), tasks: z.literal(0),
  dsh_test_matched: z.int().positive(),
  matched: z.array(z.object({ id: z.int().positive(), output: z.string() })),
  verification: z.strictObject({
    orderDigest: digest, fields: z.array(line).min(1), queries: z.array(z.string().min(1)).min(1),
    expected: z.array(z.array(z.string())), baseline: z.array(z.array(z.string())), candidate: z.array(z.array(z.string())),
    gate: measure,
  }),
})
