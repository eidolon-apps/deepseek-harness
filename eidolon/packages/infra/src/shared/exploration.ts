/** User choices for one goal. Evidence, execution permissions and project identities have separate owners. */
import { z } from 'zod'
import { choiceId } from './exploration-catalog.ts'

const lockable = ['scenario', 'method', 'updates', 'baseModel'] as const
const fields = [...lockable, 'materials', 'goal', 'stage'] as const
const text = z.string().trim().min(1).max(1000).regex(/^[^\p{Cc}\p{Cf}]+$/u)

/** Only an explicit value may be locked. A draft may omit either exploration axis. */
export const explorationSchema = z.strictObject({
  scenario: text.transform(value => choiceId('scenario', value)).optional(),
  method: text.transform(value => choiceId('method', value)).optional(),
  updates: text.transform(value => choiceId('updates', value)).optional(),
  baseModel: text.optional(),
  materials: text.optional(),
  goal: text.optional(),
  stage: z.enum(['define', 'prepare', 'compare', 'improve', 'reproduce', 'deliver']).optional(),
  locked: z.array(z.enum(lockable)).refine(keys => new Set(keys).size === keys.length)
    .transform(keys => lockable.filter(key => keys.includes(key))).optional(),
}).refine(value => fields.some(key => value[key] !== undefined)
  && (!value.locked || value.locked.every(key => value[key] !== undefined)))

/** Stable catalog keys and original custom choices, without derived availability. */
export type Exploration = z.infer<typeof explorationSchema>

/** A combination check can explain requirements but never authorize a submission. */
export interface ExplorationAssessment {
  readonly signal: 'preferences' | 'demonstrations' | 'labels' | 'teacher' | 'corpus' | 'relevance' | 'rewards' | 'evaluation' | 'unspecified'
  readonly issues: readonly ('chooseMethod' | 'checkCustom' | 'verifyMaterial' | 'forbiddenMaterial' | 'missingSignal' | 'verifySite' | 'noRunner' | 'verifySetup')[]
  readonly next: readonly ('prepare' | 'compare' | 'sft')[]
}

/**
 * Compare two complete choices, ignoring insertion and lock order.
 * @param before - base proposal.
 * @param after - proposed revision.
 * @returns fields whose value or lock changed, in display order.
 */
export function explorationChanges(before: Exploration, after: Exploration) {
  const locks = new Set<string>(before.locked)
  const proposed = new Set<string>(after.locked)
  function value(choice: Exploration, key: typeof fields[number]) {
    const raw = choice[key]
    if (raw && (key === 'scenario' || key === 'method' || key === 'updates')) return choiceId(key, raw)
    return raw
  }
  return fields.filter(key => value(before, key) !== value(after, key) || locks.has(key) !== proposed.has(key))
}

/**
 * @param before - proposal that established the locks.
 * @param after - proposed revision.
 * @returns prior locks needing explicit confirmation, including replacement while retaining a lock.
 */
export function lockedChanges(before: Exploration, after: Exploration) {
  const changed = explorationChanges(before, after)
  return lockable.filter(key => before.locked?.includes(key) && changed.includes(key))
}
