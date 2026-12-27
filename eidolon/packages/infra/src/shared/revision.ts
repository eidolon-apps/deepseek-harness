/** Read-only changes to one Session proposal. Model input cannot set identities, locks or permissions. */
import { z } from 'zod'
import type { ArtifactCitation } from './artifacts.ts'
import type { ProposalVersionId, SavedProposal, SaveOperationId } from './board.ts'
import { explorationChanges, explorationSchema, type Exploration } from './exploration.ts'

export const REVISION_TOOL = 'train_suggest_revision'

const { scenario, method, updates, baseModel, materials, goal, stage } = explorationSchema.shape
const clear = z.literal('')
/** Empty text clears a field. Omission keeps it. Unknown fields are refused. */
export const revisionPatch = z.strictObject({
  scenario: scenario.or(clear), method: method.or(clear), updates: updates.or(clear), baseModel: baseModel.or(clear),
  materials: materials.or(clear), goal: goal.or(clear), stage: stage.or(clear),
})

const suggestion = z.strictObject({
  versionId: z.uuid(), operationId: z.uuid(), patch: revisionPatch, citation: z.strictObject({
    turnSeq: z.int().nonnegative(), messageSeq: z.int().nonnegative(), messageId: z.string().min(1),
  }),
})

/** Presentation fields recorded with a successful root result. */
export interface RevisionSuggestion {
  versionId: ProposalVersionId
  operationId: SaveOperationId
  citation: ArtifactCitation
  patch: z.infer<typeof revisionPatch>
}

/** @param metadata - recorded tool output. @returns the validated suggestion, if present. */
export function readSuggestion(metadata: unknown): RevisionSuggestion | undefined {
  if (!metadata || typeof metadata !== 'object' || !('eidolonRevision' in metadata)) return
  const result = suggestion.safeParse(metadata.eidolonRevision)
  if (!result.success || result.data.citation.messageSeq <= result.data.citation.turnSeq) return
  return result.data as RevisionSuggestion
}

/**
 * Apply explicit changes to the original saved version. Replacing a locked value preserves its lock.
 * @param before - authorized immutable choices.
 * @param patch - fields from a validated suggestion.
 * @returns new choices, or nothing on a no-op or invalid combination.
 */
export function revisedChoices(before: Exploration, patch: RevisionSuggestion['patch']): Exploration | undefined {
  const proposed = { ...before, ...patch }
  const entries = Object.entries(proposed).filter(([, value]) => value !== '' && value !== undefined)
  const values = Object.fromEntries(entries)
  if (before.locked) values.locked = before.locked.filter(key => Object.hasOwn(values, key))
  const revised = explorationSchema.safeParse(values)
  if (revised.success && explorationChanges(before, revised.data).length) return revised.data
}

/** @param versions - authorized versions. @param base - original record.
 * @returns latest published version of this proposal only.
 */
export function latestProposal(versions: readonly SavedProposal[], base: SavedProposal): SavedProposal {
  return versions.reduce((head, row) =>
    row.proposalId === base.proposalId && row.revision > head.revision ? row : head, base)
}
