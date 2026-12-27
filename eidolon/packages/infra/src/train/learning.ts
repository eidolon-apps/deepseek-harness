/** Durable, bounded evidence for teacher-assisted training. No training examples or holdout labels are stored here. */
import { z } from 'zod'
import { canStart, MAX_TRIAL_INPUTS } from '../shared/learning.ts'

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

/** A private function is tied to one release, one authorized action and the training Session. */
export const deliverySchema = z.strictObject({
  kind: z.literal('delivery'), at: z.iso.datetime(), run: z.string().regex(/^run-[1-9]\d*$/u),
  version: z.int().positive(), weights: digest, request: digest, scope: digest, account: digest,
  action: z.enum(['trial', 'deploy', 'invoke', 'stop']), rows: count.max(MAX_TRIAL_INPUTS),
  name: z.string().regex(/^eidolon-student-[a-f0-9]{32}$/u),
  state: z.enum(['unknown', 'ready', 'stopped', 'released', 'cancelled']),
  app: z.string().regex(/^ap-[A-Za-z0-9_-]{1,120}$/u).optional(),
  call: digest.optional(),
}).refine(item => (item.action === 'stop') === (item.rows === 0))

/** One published intent or observation, without input text or predictions. */
export type Delivery = z.infer<typeof deliverySchema>

/** Verify the sequence independently of launcher success or process lifetime. */
export class DeliveryHistory {
  private readonly latest = new Map<string, Delivery>()
  private readonly started = new Set<string>()

  /** @param item - next record in publication order. @returns false if this intent or receipt is out of order. */
  accept(item: Delivery): boolean {
    const prior = this.latest.get(item.run)
    if (item.state === 'unknown') {
      if (item.call || this.started.has(item.request) || !canStart(prior, item.action)) return false
      if (item.action === 'trial' || item.action === 'deploy') {
        if (item.app || item.name !== 'eidolon-student-' + item.request.slice(0, 32)) return false
      } else if (item.name !== prior?.name || item.app !== prior.app || item.account !== prior.account) return false
      this.started.add(item.request)
    } else {
      if (prior?.state !== 'unknown' || item.request !== prior.request || item.action !== prior.action
        || item.name !== prior.name || item.rows !== prior.rows || item.scope !== prior.scope || item.account !== prior.account
        || (prior.app && item.app !== prior.app)) return false
      if (item.state === 'cancelled') {
        if (item.call || item.app || (item.action !== 'trial' && item.action !== 'deploy')) return false
      } else if (item.state === 'stopped') {
        if (item.call || !item.app || item.action === 'invoke') return false
      } else if (!item.call || !item.app || item.action === 'stop' || (item.state === 'released') !== (item.action === 'trial')) return false
    }
    this.latest.set(item.run, item)
    return true
  }
}
