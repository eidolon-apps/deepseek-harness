/** Local, owner-visible Playground versions and manual placements. No execution authority is portable. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { ArtifactKind } from './artifacts.ts'
import type { Exploration, ExplorationAssessment } from './exploration.ts'
import type { EidolonWorkId, PlaygroundFailure, PlaygroundProjectId, PlaygroundSession } from './training.ts'

/** Stable proposal identity within one main Session. */
export type ProposalId = Branded<'EidolonProposalId'>
/** A single saved version, independent of the current head. */
export type ProposalVersionId = Branded<'EidolonProposalVersionId'>
/** Local write identity reused only for retries of the same confirmation. */
export type SaveOperationId = Branded<'EidolonSaveOperationId'>
/** Reference to a published project decision, never a directory or an execution credential. */
export interface ProposalSource {
  readonly projectId: PlaygroundProjectId
  readonly commitId: Branded<'EidolonCommitId'>
}

/** Creation uses revision zero. An edit cites its proposal and the exact head read before editing. */
export interface ProposalInput extends PlaygroundSession {
  readonly operationId: SaveOperationId
  readonly proposalId?: ProposalId
  readonly revision: number
  readonly choices: Exploration
  readonly confirmedLocks?: NonNullable<Exploration['locked']>
  readonly source?: ProposalSource
}

/** A reachable revision. The caller may use the operation id to reconcile an interrupted reply. */
export interface SavedProposal {
  readonly proposalId: ProposalId
  readonly versionId: ProposalVersionId
  readonly parent: ProposalVersionId | null
  readonly revision: number
  readonly operationId: SaveOperationId
  readonly choices: Exploration
  readonly source?: ProposalSource
  readonly created: string
}

/** Several queries in one published commit can point to different runs or work items. */
export interface ProjectCard extends ProposalSource {
  readonly kind: ArtifactKind
  readonly version: number
  readonly runId?: string
  readonly itemId?: EidolonWorkId
}

/** A key cannot grant access to a project or to an unpublished proposal version. */
export type CardAddress =
  | { readonly kind: 'proposal'; readonly versionId: ProposalVersionId }
  | ProjectCard

/** Canvas units only. The viewport and current selection belong to the window. */
export interface Placement {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly hidden: boolean
}

/** The previous placement permits a stale revision to merge edits of independent cards. */
export interface LayoutInput extends PlaygroundSession {
  readonly revision: number
  readonly changes: readonly { readonly address: CardAddress; readonly previous: Placement | null; readonly next: Placement | null }[]
}

/** Only manually adjusted cards need a stored placement. */
export interface BoardLayout {
  readonly revision: number
  readonly items: readonly { readonly address: CardAddress; readonly placement: Placement }[]
}

/** Malformed layout records must not hide proposals or force an automatic repair. */
export type BoardSnapshot = PlaygroundFailure | {
  readonly state: 'ready'
  readonly versions: readonly SavedProposal[]
  readonly layout: BoardLayout | null
}

/** A successful save returns the exact version created, including on replay after a newer edit. */
export type ProposalResult = PlaygroundFailure | { readonly state: 'ready'; readonly version: SavedProposal }
/** Only the owner can change placements in the current main Session. */
export type LayoutResult = PlaygroundFailure | { readonly state: 'ready'; readonly revision: number }
/** No client-supplied data or site claims participate in the Host check. */
export type ExplorationResult = PlaygroundFailure | { readonly state: 'ready'; readonly assessment: ExplorationAssessment }
