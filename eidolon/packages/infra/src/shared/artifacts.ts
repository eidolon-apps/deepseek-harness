/** Presentation-only, versioned destinations shared by recorded results and the Chat reader. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { ToolCallId, MessageId } from '@deepseek-ai/dsh-llm'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { EidolonTrainingProjectId, EidolonTrainingTarget, EidolonWorkId } from './training.ts'
import { isProjectId } from './project-target.ts'

/**
 * Narrow persisted metadata to a single brief, run, plan or work item.
 * @param value - tool metadata, tab parameters or decoded resource reference.
 * @returns the validated reference, or nothing for malformed input.
 */
export function readTarget(value: unknown): EidolonTrainingTarget | undefined {
  if (!value || typeof value !== 'object' || !('projectId' in value) || !('version' in value)) return
  const { projectId: id, version } = value
  if (typeof id !== 'string' || (!isProjectId(id) && !/^[0-9a-f]{64}$/u.test(id))
    || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return
  const projectId = id as EidolonTrainingProjectId
  if ('plan' in value) {
    if (value.plan !== true || 'runId' in value || 'itemId' in value) return
    return { projectId, version, plan: true }
  }
  if ('itemId' in value) {
    if ('runId' in value || typeof value.itemId !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/u.test(value.itemId)) return
    return { projectId, version, itemId: value.itemId as EidolonWorkId }
  }
  if (!('runId' in value)) return { projectId, version }
  const { runId } = value
  if (typeof runId === 'string' && /^run-[1-9]\d*$/u.test(runId)) return { projectId, version, runId }
}

const TOOLS = new Set([
  'train_inspect', 'train_brief', 'train_run', 'train_status', 'train_errors', 'train_stop',
  'train_baseline', 'train_plan', 'train_report', 'train_review', 'train_verify',
])

/** @param name - root tool name. @returns whether this plugin owns its navigation. */
export function trainingTool(name: string): boolean { return TOOLS.has(name) }

/** A single project commit may publish several independently focusable results. */
export const artifactKinds = ['brief', 'data', 'baseline', 'plan', 'report', 'review', 'run', 'evaluation'] as const
/** A kind selects the relevant part of a committed record. */
export type ArtifactKind = typeof artifactKinds[number]

/** The source of a result and, when cited, the exact user message that refers to it. */
export interface ArtifactOccurrence {
  readonly target: EidolonTrainingTarget
  readonly commitId: Branded<'EidolonCommitId'>
  readonly kinds: readonly ArtifactKind[]
  readonly turnSeq: SessionSeq
  readonly callSeq: SessionSeq
  readonly resultSeq: SessionSeq
  readonly callId: ToolCallId
  readonly citation?: {
    readonly turnSeq: SessionSeq
    readonly messageSeq: SessionSeq
    readonly messageId: MessageId
  } | undefined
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
  return 'eidolonArtifact=' + occurrence.commitId + '/' + String(occurrence.resultSeq) + '/' + kind
}

/**
 * @param tool - the paired root call.
 * @param target - its versioned record.
 * @param scored - whether an explicit status query observed a completed evaluation.
 * @returns ordered destinations, or an empty list for an incompatible call and target.
 */
export function destinations(tool: string, target: EidolonTrainingTarget, scored: boolean): ArtifactKind[] {
  if (target.plan) return tool === 'train_plan' ? ['plan'] : []
  if (target.itemId) return tool === 'train_report' ? ['report'] : []
  if (target.runId) {
    switch (tool) {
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
