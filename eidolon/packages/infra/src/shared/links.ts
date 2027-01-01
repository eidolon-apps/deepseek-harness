/** Ways to point at recorded work: from a tool result to the Playground, and from a message back to a trial. */
import { z } from 'zod'
import type { Trial, TrialId } from './trials.ts'

/** What the Playground opens for a tool result. */
export type PlaygroundLink =
  | { readonly trial: Pick<Trial, 'id' | 'version'> }
  /** Scope of a look at a file. */
  | { readonly look: string }

/** Pattern of a trial id. Tool input, stored entries and links accept the same names. */
export const TRIAL_ID = /^[a-z][a-z0-9_-]{0,63}$/u

/** Field of a tool result's presentation metadata that holds the link. */
export const LINK = 'eidolonPlayground'

const link = z.object({ [LINK]: z.union([
  z.strictObject({ trial: z.strictObject({
    id: z.string().regex(TRIAL_ID).transform(id => id as TrialId), version: z.int().positive(),
  }) }),
  z.strictObject({ look: z.string().min(1).max(200) }),
]) })

/**
 * @param meta - recorded presentation metadata of a tool result, which the model never sees.
 * @returns the destination, or nothing for a result without one.
 */
export function readLink(meta: unknown): PlaygroundLink | undefined {
  return link.safeParse(meta).data?.[LINK]
}

/**
 * @param trial - the trial that a request is about.
 * @returns the line that names exactly this trial and attempt in a message to the agent.
 */
export function trialCitation({ id, version, run }: Pick<Trial, 'id' | 'version' | 'run'>): string {
  return '[train_trial ' + id + '@' + String(version) + (run ? ' run ' + run : '') + ']'
}
