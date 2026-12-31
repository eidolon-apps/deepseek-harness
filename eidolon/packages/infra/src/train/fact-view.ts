/** Bind human evidence in a work item to an authorized original message in the same main Session. */
import type { Session } from '@deepseek-ai/dsh-session'
import type { ArtifactCitation } from '../shared/artifacts.ts'
import type { EidolonPlan } from '../shared/training.ts'
import type { ArtifactLocations } from './artifacts.ts'
import { findFactMessages, verifiedFactMessages } from './fact-locations.ts'
import { TrainingError } from './error.ts'
import type { Entry } from './record.ts'

/** @param locations - registered Session reader. @returns the reader required to search or publish a message link. */
export function requireFactReader(locations: ArtifactLocations | undefined): ArtifactLocations {
  if (!locations) throw new TrainingError('Message locations are unavailable. Reopen the conversation before citing a message.', 'BRIEF_NOT_READY')
  return locations
}

/**
 * @param session - authorized main Session of the edit.
 * @param quote - literal phrase supplied for one field of a user report.
 * @param locations - active reader registered by the Host.
 * @returns the original message position for publication checks, without the quoted text.
 * @throws {TrainingError} if the phrase fails to identify exactly one direct human message.
 */
export function requireFactQuote(session: Session, quote: string, locations: ArtifactLocations): ArtifactCitation {
  const messages = findFactMessages(session, quote, locations)
  if (messages.length !== 1) {
    throw new TrainingError('No change saved. A quote must match exactly one direct human message here. Use a more specific phrase or train_plan locate. Ask if the source is unclear.', 'BRIEF_INVALID')
  }
  return messages[0]!
}

/**
 * @param session - original main Session of the authorized publication.
 * @param entries - candidate edits, including any automatically refreshed items.
 * @param locations - active projection owner at the publication check.
 * @throws {TrainingError} if the message is missing, replaced or from another Session.
 */
export function checkFactMessages(session: Session, entries: readonly Entry[], locations: ArtifactLocations | undefined): void {
  const messages = entries.flatMap(entry => entry.kind === 'plan'
    ? entry.items.flatMap(item => item.facts?.map(fact => fact.message) ?? []) : [])
  if (messages.length && verifiedFactMessages(session, messages, requireFactReader(locations)).length !== messages.length) {
    throw new TrainingError('No change saved. A fact does not refer to a current human message in this conversation. Use train_plan locate again. If the source is unclear, ask the user instead of guessing.', 'BRIEF_OUTDATED')
  }
}

function address(message: ArtifactCitation) {
  return JSON.stringify([message.turnSeq, message.messageSeq, message.messageId])
}

/**
 * @param plan - an independently authorized snapshot of the training record.
 * @param session - the matching live main Session, if available.
 * @param locations - current projection owner. Without it, do not return unverified message addresses.
 * @returns the original decision with only its verifiable links. A later save request never replaces a missing link.
 */
export function visiblePlan(
  plan: EidolonPlan | undefined, session: Session | undefined, locations: ArtifactLocations | undefined,
): EidolonPlan | undefined {
  if (!plan?.items.some(item => item.facts?.length)) return plan
  const messages = plan.items.flatMap(item => item.facts?.map(fact => fact.message) ?? [])
  const valid = locations && session?.id === plan.ownerId ? verifiedFactMessages(session, messages, locations) : []
  if (valid.length === messages.length) return plan
  const available = new Set(valid.map(address))
  const items = plan.items.map(item => {
    if (!item.facts?.length) return item
    const { facts, ...rest } = item
    const kept = facts.filter(fact => available.has(address(fact.message)))
    if (kept.length === facts.length) return item
    const missing = facts.filter(fact => !available.has(address(fact.message))).map(fact => fact.field)
    return { ...rest, ...kept.length && { facts: kept }, unavailableFacts: [...new Set(missing)] }
  })
  return { ...plan, items }
}
