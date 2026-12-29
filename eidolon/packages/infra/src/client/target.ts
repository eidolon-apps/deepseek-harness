/** Training result references are opaque outside this plugin and never come from tool text. */
import type { SidebarRightNavigationParams } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { citedAttempt } from '../shared/research.ts'
import { readTarget, type ArtifactKind, type ArtifactOccurrence, type ArtifactCitation } from '../shared/artifacts.ts'
import type { ProposalVersionId } from '../shared/board.ts'
import type { ReusableAsset } from '../shared/assets.ts'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { EidolonTrainingSnapshot, EidolonTrainingTarget } from '../shared/training.ts'
import type { MarkedRow } from './feedback.ts'

export { readTarget }

/** Same-Session navigation only. The board verifies membership before displaying a card. */
export type EvidenceTarget = { resultSeq: SessionSeq } | { assetId: ReusableAsset['id']; messageSeq: SessionSeq }

/** A sent quote points at authorized work or an exact earlier tool result. */
export type ResearchLink =
  | { key: string; run?: string }
  | { token: string; resultSeq: SessionSeq; kind: ArtifactKind }

export type CanvasTarget =
  | { sessionId: SessionId; research: ResearchLink; citation: ArtifactCitation }
  | { sessionId: SessionId; evidence: EvidenceTarget }
  | { sessionId: SessionId; occurrence: ArtifactOccurrence; kind: ArtifactKind; error?: MarkedRow }
  | { sessionId: SessionId; versionId: ProposalVersionId; citation?: ArtifactCitation }

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    'eidolon-training': { sessionId: SessionId; training: EidolonTrainingTarget } | CanvasTarget
  }
}

/** @returns one path fragment for the stored record. Focus never changes the resource address. */
export function targetKey({ ownerId, version, runId, itemId, plan }: EidolonTrainingTarget): string {
  if (plan) return encodeURIComponent(ownerId) + '/plan/' + version
  if (itemId) return encodeURIComponent(ownerId) + '/item/' + itemId + '/' + version
  return encodeURIComponent(ownerId) + '/' + version + (runId ? '/' + runId : '')
}

/** @returns the requested training record, no selection, or null for a mismatched navigation. */
export function navigationTarget(
  sessionId: SessionId, params: SidebarRightNavigationParams,
): EidolonTrainingTarget | null | undefined {
  if (params === undefined) return
  if (!('training' in params) || params.sessionId !== sessionId) return null
  const record = readTarget(params.training)
  if (!record || record.ownerId !== sessionId) return null
  const { focus } = params.training
  if (focus === undefined) return record
  if (focus === 'overview' || focus === 'data' || focus === 'experiments' || focus === 'evaluation' || focus === 'models') {
    return { ...record, focus }
  }
  return null
}

/** @returns whether a resolved snapshot still names the exact record, brief and requested run. */
export function matchesTarget(target: EidolonTrainingTarget, value: EidolonTrainingSnapshot): boolean {
  if (target.plan || target.itemId) {
    if (value.state !== 'ready' && value.state !== 'empty') return false
    if (value.plan?.ownerId !== target.ownerId) return false
    if (target.plan) return value.plan.revision === target.version
    if (value.plan.observations?.some(row => row.id === target.itemId && row.version === target.version)) return true
    return value.plan.items.some(item => item.id === target.itemId && item.version === target.version)
  }
  if (value.state !== 'ready') return false
  if (value.record.id !== target.ownerId || value.record.version !== target.version) return false
  if (target.runId !== undefined && value.selected?.id !== target.runId) return false
  return !value.selected || value.selected.version === target.version
}

/** @param id - identifier parsed from a resource address. @returns whether it is a publication UUID. */
export function isCommitId(id: string): boolean {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(id)
}

/**
 * @param selection - the named result and optional terminal attempt chosen in the research view.
 * @param value - current authorized snapshot.
 * @returns whether both the result and the requested attempt remain available.
 */
export function matchesSelection(selection: { target: EidolonTrainingTarget; attempt?: string; delivery?: true }, value: EidolonTrainingSnapshot) {
  const { target, attempt } = selection
  if (!matchesTarget(target, value)) return false
  if (selection.delivery && (value.state !== 'ready' || !target.runId
    || (value.learning?.delivery ?? value.textRelease?.delivery)?.run !== target.runId)) return false
  if (!attempt) return true
  if (value.state !== 'ready' && value.state !== 'empty') return false
  const item = value.plan?.items.find(row => row.id === target.itemId && row.version === target.version)
  return !!item && !!citedAttempt(item, attempt)
}
