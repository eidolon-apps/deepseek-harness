/** Editable project references shared by the chat composer and the Host tools. */
import type { PlaygroundProjectId } from './training.ts'

/** Host-assigned Playground projects use v4 UUIDs, distinct from legacy directory digests. */
export function isProjectId(value: string): value is PlaygroundProjectId {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value)
}

/**
 * @param value - revision the user has chosen to reference.
 * @returns the editable target included in the next user message.
 */
export function projectReference(value: { projectId: PlaygroundProjectId; revision: number }): string {
  return `projectId=${value.projectId} projectRevision=${String(value.revision)}`
}

/**
 * @param text - content sent by the user, excluding tool results.
 * @returns one unambiguous target, null for malformed or competing targets, undefined when omitted.
 */
export function parseProjectTarget(text: string): { id: PlaygroundProjectId; revision: number; start: number; end: number } | null | undefined {
  const fields = text.match(/\bproject(?:Id|Revision)\s*=/gu)
  if (!fields) return
  const match = /\bprojectId=([a-f0-9-]+)\s+projectRevision=([1-9]\d*)(?![\w.-])/u.exec(text)
  const id = match?.[1]
  const revision = Number(match?.[2])
  if (!match || fields.length !== 2 || !id || !isProjectId(id) || !Number.isSafeInteger(revision)) return null
  return { id, revision, start: match.index, end: match.index + match[0].length }
}
