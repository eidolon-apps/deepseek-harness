/** Older publications are observations in this chat. Their identifiers never select an execution record. */
import { z } from 'zod'
import { brandNumber, brandString } from '@deepseek-ai/dsh-brand'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { EidolonWorkId } from './training.ts'
import { destinations } from './artifacts.ts'
import { published } from './artifact-metadata.ts'

const count = z.int().nonnegative()
const location = z.strictObject({
  projectId: z.uuid(), version: z.int().positive(), plan: z.literal(true).optional(),
  itemId: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u).transform(brandString<EidolonWorkId>).optional(),
  runId: z.string().regex(/^run-[1-9]\d*$/u).optional(),
}).refine(row => [row.runId, row.itemId, row.plan].filter(Boolean).length <= 1)
const recorded = z.object({
  eidolonTraining: location, eidolonArtifacts: published.extend({ format: z.literal(1) }),
})
const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const model = z.object({
  volume: z.string().regex(/^eidolon-train-[a-z0-9-]+$/u),
  path: z.string().regex(/^run-[1-9]\d*\/model$/u),
  verification: z.object({ weights: digest }),
})
const proof = z.object({ weights: digest, digest, scoring: digest })
const retest = z.object({
  rows: z.int().positive(), whole: z.object({ candidate: count, baseline: count }),
  critical: z.object({ candidate: count, baseline: count, eligible: count }),
  verdict: z.enum(['blocked', 'inconclusive', 'passed']),
}).refine(row => row.whole.candidate <= row.rows && row.whole.baseline <= row.rows
  && row.critical.eligible <= row.rows && row.critical.candidate <= row.critical.eligible && row.critical.baseline <= row.critical.eligible)
const score = z.object({ name: z.string().regex(/^[a-z_]+$/u), errors: count, of: count }).refine(row => row.errors <= row.of)
const coverage = z.object({ compared: count, disagreements: count }).refine(row => row.disagreements <= row.compared)
const delivery = z.object({ action: z.enum(['trial', 'deploy', 'invoke', 'stop']), rows: count })
const split = z.strictObject({ train: count, dev: count, test: count })
const seq = count.transform(brandNumber<SessionSeq>)

/** Allow only aggregate counts and exact chat anchors in the historical index. */
export const archiveSchema = published.extend({
  version: z.int().positive(), runId: z.string().regex(/^run-[1-9]\d*$/u).optional(),
  turnSeq: seq, resultSeq: seq, callId: z.string().min(1).transform(brandString<ToolCallId>),
  independent: z.boolean(), score: score.optional(), coverage: coverage.optional(), retest: retest.optional(),
  at: z.number(), split: split.optional(), delivery: delivery.optional(), model: model.optional(), proof: proof.optional(),
})
export type ArchiveEntry = z.infer<typeof archiveSchema>

/** @param name - paired tool. @param meta - logged tool metadata.
 * @returns a display-only publication after checking the exact destinations.
 */
export function archivedPublication(name: string, meta: unknown) {
  const read = recorded.safeParse(meta)
  if (!read.success) return
  const { eidolonTraining, eidolonArtifacts: { kinds, commitId } } = read.data
  const { version, runId, itemId, plan } = eidolonTraining
  const expected = destinations(name, { ...runId && { runId }, ...itemId && { itemId }, ...plan && { plan } }, kinds.includes('evaluation'))
  if (kinds.length !== expected.length || kinds.some((kind, i) => kind !== expected[i])) return
  return { version, ...runId && { runId }, commitId, kinds, independent: name === 'train_verify' }
}

/** @param name - paired root tool. @param text - recorded payload. @param entry - matched metadata.
 * @returns only measurements whose recorded identity matches. Other text stays in the source chat.
 */
export function measurements(name: string, text: string, entry: NonNullable<ReturnType<typeof archivedPublication>>) {
  let value: unknown
  try { value = JSON.parse(text) } catch (_nonJsonResult) { return {} }
  const identity = { version: z.literal(entry.version), run: z.literal(entry.runId) }
  if (name === 'train_verify') {
    const data = z.object(identity).safeParse(value).success && retest.safeParse(value)
    const checked = proof.safeParse(value)
    if (data && data.success) return { retest: data.data, ...checked.success && { proof: checked.data } }
  } else if (name === 'train_deliver') {
    const data = z.object(identity).safeParse(value).success && delivery.safeParse(value)
    if (data && data.success) return { delivery: data.data }
  } else if (name === 'train_status' && entry.kinds.includes('evaluation')) {
    const data = z.object({ detail: z.object({ ...identity, acceptance: z.object({ main: score }) }) }).safeParse(value)
    const verified = z.object({ detail: z.object({ ...identity, state: z.literal('done'), model }) }).safeParse(value)
    if (data.success) return {
      score: data.data.detail.acceptance.main,
      ...verified.success && verified.data.detail.model.path === entry.runId + '/model' && { model: verified.data.detail.model },
    }
  } else if (name === 'train_review') {
    const data = z.object({ version: identity.version, coverage }).safeParse(value)
    if (data.success) return { coverage: data.data.coverage }
  } else if (name === 'train_brief') {
    const data = z.object({ version: identity.version, brief: z.array(z.string()) }).safeParse(value)
    const line = data.success && data.data.brief[2]
    const parts = line && / Rows: (\d+) training, (\d+) self-test, (\d+) acceptance, \d+ left out\.$/u.exec(line)
    if (parts) {
      const result = split.safeParse({ train: Number(parts[1]), dev: Number(parts[2]), test: Number(parts[3]) })
      if (result.success) return { split: result.data }
    }
  }
  return {}
}
