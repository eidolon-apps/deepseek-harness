/** Presentation-only, versioned destinations shared by recorded results and the Chat reader. */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { ToolCallId, MessageId } from '@deepseek-ai/dsh-llm'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { ProposalVersionId } from './board.ts'
import type { EidolonTrainingTarget, EidolonWorkId } from './training.ts'

/**
 * Narrow persisted metadata to a single brief, run, plan or work item.
 * @param value - tool metadata, tab parameters or decoded resource reference.
 * @returns the validated reference, or nothing for malformed input.
 */
export function readTarget(value: unknown): EidolonTrainingTarget | undefined {
  if (!value || typeof value !== 'object' || !('ownerId' in value) || !('version' in value)) return
  const { ownerId: id, version } = value
  if (typeof id !== 'string' || !id.trim()
    || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return
  const ownerId = id as SessionId
  if ('plan' in value) {
    if (value.plan !== true || 'runId' in value || 'itemId' in value) return
    return { ownerId, version, plan: true }
  }
  if ('itemId' in value) {
    if ('runId' in value || typeof value.itemId !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/u.test(value.itemId)) return
    return { ownerId, version, itemId: value.itemId as EidolonWorkId }
  }
  if (!('runId' in value)) return { ownerId, version }
  const { runId } = value
  if (typeof runId === 'string' && /^run-[1-9]\d*$/u.test(runId)) return { ownerId, version, runId }
}

/** Tools publishing or inspecting Session records. Revision suggestions have their own projection. */
export const recordTools = [
  'train_inspect', 'train_brief', 'train_run', 'train_status', 'train_errors', 'train_stop',
  'train_baseline', 'train_plan', 'train_report', 'train_review', 'train_verify', 'train_deliver',
] as const
const TOOLS = new Set<string>(recordTools)

/** @param name - root tool name. @returns whether this plugin owns its navigation. */
export function trainingTool(name: string): boolean { return TOOLS.has(name) }

/** A single record commit may publish several independently focusable results. */
export const artifactKinds = ['brief', 'data', 'baseline', 'plan', 'report', 'review', 'run', 'evaluation', 'delivery'] as const
/** A kind selects the relevant part of a committed record. */
export type ArtifactKind = typeof artifactKinds[number]

/** A real human message in the owning Session. */
export interface ArtifactCitation {
  readonly turnSeq: SessionSeq
  readonly messageSeq: SessionSeq
  readonly messageId: MessageId
}

/** @param text - one user text block. @returns the single canonical proposal mention, without granting access. */
export function proposalMention(text: string) {
  const matches = text.matchAll(/^(\[proposal:|eidolonProposal=)([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})(\]?)$/gmu)
  const first = matches.next().value
  if (!first || !matches.next().done || (first[1] === '[proposal:') !== (first[3] === ']')) return
  const end = first.index + first[0].length
  const request = text.startsWith('\n[revise-proposal]\n', end) ? '\n[revise-proposal]' : ''
  return { start: first.index, end: end + request.length, versionId: first[2] as ProposalVersionId, ...request && { revise: true } }
}

/** @param text - user text including ordinary DSH Markdown quotes. @returns one candidate, pending Session verification. */
export function artifactMention(text: string) {
  const matches = text.matchAll(/^(?:> )?(\[artifact:|eidolonArtifact=)([0-9a-f-]{36})\/(\d{1,16})\/([a-z]+)(\]?)$/gmu)
  const first = matches.next().value
  if (!first || !matches.next().done || (first[1] === '[artifact:') !== (first[5] === ']')) return
  const kind = artifactKinds.find(value => value === first[4])
  const resultSeq = Number(first[3])
  if (!kind || !Number.isSafeInteger(resultSeq) || String(resultSeq) !== first[3]) return
  const token = artifactToken(first[2]!, resultSeq, kind)
  return { start: first.index, end: first.index + first[0].length, token, resultSeq, kind }
}

/** The source of a result and, when cited, the exact user message that refers to it. */
export interface ArtifactOccurrence {
  readonly target: EidolonTrainingTarget
  readonly commitId: Branded<'EidolonCommitId'>
  readonly kinds: readonly ArtifactKind[]
  readonly turnSeq: SessionSeq
  readonly callSeq: SessionSeq
  readonly resultSeq: SessionSeq
  readonly callId: ToolCallId
  readonly assessment?: 'independent' | undefined
  /** Sole user request preceding this plan call. It does not certify the resulting claims. */
  readonly request?: ArtifactCitation | undefined
  readonly citation?: ArtifactCitation | undefined
}

/**
 * @param entry - one successful root call and its immutable destinations.
 * @param previous - earlier positions in this turn, or a newest-first Session index.
 * @returns only sections that have not already appeared in this turn.
 */
export function firstPublication(entry: ArtifactOccurrence, previous: Iterable<ArtifactOccurrence>) {
  const { turnSeq, target, commitId } = entry
  let { kinds } = entry
  for (const prior of previous) {
    if (prior.citation) continue
    if (prior.turnSeq !== turnSeq) break
    const other = prior.target
    if (prior.commitId !== commitId || other.ownerId !== target.ownerId || other.version !== target.version
      || other.runId !== target.runId || other.itemId !== target.itemId) continue
    kinds = kinds.filter(kind => !prior.kinds.includes(kind) || (kind === 'evaluation' && prior.assessment !== entry.assessment))
    if (!kinds.length) return
  }
  return kinds === entry.kinds ? entry : { ...entry, kinds }
}

/** Newest first. The next request excludes the oldest entry already returned. */
export interface ArtifactPage {
  readonly entries: readonly ArtifactOccurrence[]
  readonly beforeSeq?: SessionSeq
}

/**
 * @param occurrence - a previously returned, authorized position.
 * @param kind - the specific part to reference in the next message.
 * @returns a single editable line, resolved only against this Session's prior results.
 */
export function artifactReference(occurrence: ArtifactOccurrence, kind: ArtifactKind): string {
  return artifactToken(occurrence.commitId, occurrence.resultSeq, kind)
}

function artifactToken(commitId: string, resultSeq: number, kind: ArtifactKind): string {
  return '[artifact:' + commitId + '/' + String(resultSeq) + '/' + kind + ']'
}

/**
 * @param tool - the paired root call.
 * @param target - its versioned record.
 * @param scored - whether an explicit status query observed a completed evaluation.
 * @returns ordered destinations, or an empty list for an incompatible call and target.
 */
export function destinations(tool: string, target: Pick<EidolonTrainingTarget, 'plan' | 'runId' | 'itemId'>, scored: boolean): ArtifactKind[] {
  if (target.plan) return tool === 'train_plan' ? ['plan'] : []
  if (target.itemId && tool === 'train_plan') return ['plan']
  if (target.itemId) return tool === 'train_report' || (tool === 'train_inspect' && target.itemId.startsWith('check-')) ? ['report'] : []
  if (target.runId) {
    switch (tool) {
      case 'train_deliver': return ['delivery']
      case 'train_verify':
      case 'train_errors': return ['evaluation']
      case 'train_run':
      case 'train_stop': return ['run']
      case 'train_status': return scored ? ['run', 'evaluation'] : ['run']
      default: return []
    }
  }
  switch (tool) {
    case 'train_brief': return ['brief', 'data']
    case 'train_baseline': return ['baseline']
    case 'train_inspect': return ['data']
    case 'train_review': return ['review']
    case 'train_status': return ['brief']
    default: return []
  }
}
