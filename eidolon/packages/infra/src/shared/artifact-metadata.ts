/** Decode only the published references this paired root result can produce. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { z } from 'zod'
import { artifactKinds, destinations, readTarget, type ArtifactOccurrence } from './artifacts.ts'
import { isProjectId } from './project-target.ts'

/** Legacy folder digests cannot address published Workspace commits. */
export const destination = z.unknown().transform(value => {
  const target = readTarget(value)
  if (target && isProjectId(target.projectId)) return target
}).nonoptional()
/** A revision can supply multiple distinct destinations in one message. */
export const published = z.strictObject({
  commitId: z.uuid().transform(brandString<ArtifactOccurrence['commitId']>),
  kinds: z.array(z.enum(artifactKinds)).min(1).max(artifactKinds.length).refine(values => new Set(values).size === values.length),
})
const metadata = z.object({
  eidolonTraining: destination,
  eidolonArtifacts: published.extend({ format: z.literal(1) }),
})

/**
 * @param name - the tool that owns the paired call.
 * @param meta - recorded presentation metadata, independent of the model-facing message.
 * @returns exact immutable destinations in publication order, or nothing for unknown or ambiguous records.
 */
export function readPublication(name: string, meta: unknown) {
  const decoded = metadata.safeParse(meta)
  if (!decoded.success) return
  const { eidolonTraining: target, eidolonArtifacts: { commitId, kinds } } = decoded.data
  const expected = destinations(name, target, kinds.includes('evaluation'))
  if (kinds.length !== expected.length || kinds.some((kind, index) => kind !== expected[index])) return
  return { target, commitId, kinds, ...name === 'train_verify' && { assessment: 'independent' as const } }
}
