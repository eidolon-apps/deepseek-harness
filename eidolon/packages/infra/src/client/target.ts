/** Training result references are opaque outside this plugin and never come from tool text. */
import type { SidebarRightNavigationParams } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { readTarget, type ArtifactKind, type ArtifactOccurrence, type ArtifactCitation } from '../shared/artifacts.ts'
import type { ProposalVersionId } from '../shared/board.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonTrainingSnapshot, EidolonTrainingTarget } from '../shared/training.ts'
import type { MarkedRow } from './feedback.ts'

export { readTarget }

/** Same-Session navigation only. The board verifies membership before displaying a card. */
export type CanvasTarget =
  | { sessionId: SessionId; occurrence: ArtifactOccurrence; kind: ArtifactKind; error?: MarkedRow }
  | { sessionId: SessionId; versionId: ProposalVersionId; citation?: ArtifactCitation }

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    'eidolon-training': { sessionId: SessionId; training: EidolonTrainingTarget } | CanvasTarget
  }
}

/** @returns one path fragment for the stored record. Focus never changes the resource address. */
export function targetKey({ projectId, version, runId, itemId, plan }: EidolonTrainingTarget): string {
  if (plan) return projectId + '/plan/' + version
  if (itemId) return projectId + '/item/' + itemId + '/' + version
  return projectId + '/' + version + (runId ? '/' + runId : '')
}

/** @returns the requested training record, no selection, or null for a mismatched navigation. */
export function navigationTarget(
  sessionId: SessionId, params: SidebarRightNavigationParams,
): EidolonTrainingTarget | null | undefined {
  if (params === undefined) return
  if (!('training' in params) || params.sessionId !== sessionId) return null
  const record = readTarget(params.training)
  if (!record) return null
  const { focus } = params.training
  if (focus === undefined) return record
  if (focus === 'overview' || focus === 'data' || focus === 'experiments' || focus === 'evaluation' || focus === 'models') {
    return { ...record, focus }
  }
  return null
}

/** @returns whether a resolved snapshot still names the exact project, brief and requested run. */
export function matchesTarget(target: EidolonTrainingTarget, value: EidolonTrainingSnapshot): boolean {
  if (target.plan || target.itemId) {
    if (value.state !== 'ready' && value.state !== 'empty') return false
    if (value.plan?.projectId !== target.projectId) return false
    if (target.plan) return value.plan.revision === target.version
    return value.plan.items.some(item => item.id === target.itemId && item.version === target.version)
  }
  if (value.state !== 'ready') return false
  if (value.project.id !== target.projectId || value.project.version !== target.version) return false
  if (target.runId !== undefined && value.selected?.id !== target.runId) return false
  return !value.selected || value.selected.version === target.version
}
