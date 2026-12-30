/** Read-only locations of human statements in an authorized main Session. */

import type { MessageId, UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import type { ArtifactCitation } from '../shared/artifacts.ts'
import { type ArtifactLocations, humanTextDigest } from './artifacts.ts'

// Unquoted summaries and asset payloads share a text block with the prompt. Their boundaries are not authenticated.
const embedded = /^[ \t]*(?:\[(?:eidolon-asset:|proposal:|artifact:|train_plan |self-test:|revise-proposal\])|eidolon(?:Proposal|Artifact)=|projectId=.* projectRevision=)/mu
const references = /^[ \t]*>.*$|@\[(?:\\.|[^\]\\\r\n])*\]\(dsh-session:[^)]*\)|(?<!\S)@(?:"[^"\r\n]*(?:"|$)|\S+)/gmu

function matches(text: string, fragment: string): boolean {
  if (!text.includes(fragment) || embedded.test(text)) return false
  let start = 0
  for (const reference of text.matchAll(references)) {
    if (contains(text.slice(start, reference.index), fragment)) return true
    start = reference.index + reference[0].length
  }
  return contains(text.slice(start), fragment)
}

function contains(text: string, fragment: string): boolean {
  return fragment === '' ? !!text.trim() : text.includes(fragment)
}

/** DSH omits empty assistant nodes from derived messages. Join by unique id and check the original surface position separately. */
function current(session: Session, fragment: string, locations: ArtifactLocations, wanted?: ReadonlySet<MessageId>): Map<MessageId, ArtifactCitation> {
  const found = new Map<MessageId, ArtifactCitation>()
  if (session.header.origin === 'side' || session.header.origin === 'subagent') return found
  const positions = locations.humanPositions(session)
  const messages = new Map<MessageId, UserMessage | null>()
  for (const message of session.deriveMessages()) {
    if (message.role !== 'user' || message.source.kind !== 'user' || (wanted && !wanted.has(message.id))) continue
    messages.set(message.id, messages.has(message.id) ? null : message)
  }
  for (const row of positions) {
    const message = messages.get(row.messageId)
    if (!message || !session.isOwnSeq(row.turnSeq) || !session.isOwnSeq(row.messageSeq)) continue
    if (!message.content.some(block => block.type === 'text' && matches(block.text, fragment))) continue
    if (humanTextDigest(row, message.content) !== row.digest) continue
    const { turnSeq, messageSeq, messageId } = row
    found.set(messageId, { turnSeq, messageSeq, messageId })
  }
  if (found.size && session.surface.replaceGeneration) {
    const missing = new Map<SessionSeq, MessageId>()
    for (const row of found.values()) missing.set(row.messageSeq, row.messageId)
    for (const seq of session.surface.nodes) missing.delete(seq)
    for (const id of missing.values()) found.delete(id)
  }
  return found
}

/**
 * @param session - authorized main Session with ArtifactLocations registered.
 * @param fragment - literal, case-sensitive text within one human text block.
 * @param locations - active reader registered by the Host.
 * @returns all matching positions in log order, or none for blank input. A match confers no authority.
 */
export function findFactMessages(session: Session, fragment: string, locations: ArtifactLocations): ArtifactCitation[] {
  if (!fragment.trim()) return []
  return [...current(session, fragment, locations).values()]
}

/**
 * @param session - authorized main Session with ArtifactLocations registered.
 * @param messages - proposed locations to verify together in one pass over the current messages.
 * @param locations - active reader registered by the Host.
 * @returns verified positions in input order, preserving repeated uses across fields.
 */
export function verifiedFactMessages(session: Session, messages: readonly ArtifactCitation[], locations: ArtifactLocations): ArtifactCitation[] {
  if (!messages.length) return []
  const found = current(session, '', locations, new Set(messages.map(row => row.messageId)))
  return messages.flatMap(({ turnSeq, messageSeq, messageId }) => {
    const row = found.get(messageId)
    if (!row || row.turnSeq !== turnSeq || row.messageSeq !== messageSeq) return []
    return [row]
  })
}

/**
 * @param session - authorized main Session with ArtifactLocations registered.
 * @param message - one explicit original statement position.
 * @param locations - active reader registered by the Host.
 * @returns whether the same turn and message still identify direct human text.
 */
export function hasFactMessage(session: Session, message: ArtifactCitation, locations: ArtifactLocations): boolean {
  return verifiedFactMessages(session, [message], locations).length === 1
}
