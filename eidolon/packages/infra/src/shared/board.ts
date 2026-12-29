/** Local, owner-visible Playground versions and manual placements. No execution authority is portable. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { ArtifactCitation, ArtifactKind } from './artifacts.ts'
import type { ArchiveEntry } from './archive.ts'
import type { ReusableAsset } from './assets.ts'
import type { Exploration, ExplorationAssessment } from './exploration.ts'
import type { EidolonTrainingTarget, EidolonWorkId, PlaygroundFailure, PlaygroundSession } from './training.ts'

/** Stable proposal identity within one main Session. */
export type ProposalId = Branded<'EidolonProposalId'>
/** A single saved version, independent of the current head. */
export type ProposalVersionId = Branded<'EidolonProposalVersionId'>
/** Local write identity reused only for retries of the same confirmation. */
export type SaveOperationId = Branded<'EidolonSaveOperationId'>
/** Reference to a published record decision, never a directory or an execution credential. */
interface PublishedDecision {
  readonly ownerId: SessionId
  readonly commitId: Branded<'EidolonCommitId'>
}

/** The selected entry can refer to an older experiment within the published decision. */
export interface ProposalSource extends PublishedDecision {
  readonly target?: EidolonTrainingTarget
}

/** Creation uses revision zero. An edit cites its proposal and the exact head read before editing. */
export interface ProposalInput extends PlaygroundSession {
  readonly operationId: SaveOperationId
  readonly proposalId?: ProposalId
  readonly derivedFrom?: ProposalVersionId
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
  readonly derivedFrom?: ProposalVersionId
  readonly citation?: ArtifactCitation
  readonly revision: number
  readonly operationId: SaveOperationId
  readonly choices: Exploration
  readonly source?: ProposalSource
  readonly created: string
}

/** Several queries in one published commit can point to different runs or work items. */
export interface ResultAddress extends PublishedDecision {
  readonly kind: ArtifactKind
  /** Older evaluation placements did not distinguish an internal score from a retest. */
  readonly assessment?: 'internal' | 'independent'
  readonly version: number
  readonly runId?: string
  readonly itemId?: EidolonWorkId
}

/** A key cannot grant access to a record or to an unpublished proposal version. */
export type CardAddress =
  | { readonly kind: 'proposal'; readonly versionId: ProposalVersionId }
  | ResultAddress

/** @param card - one public section of a decision. @returns its identity for both layout storage and window navigation. */
export function cardKey(card: CardAddress): string {
  if (card.kind === 'proposal') return card.kind + ':' + card.versionId
  const key = [card.ownerId, card.commitId, card.kind, card.version, card.runId, card.itemId].join(':')
  return card.assessment ? key + ':' + card.assessment : key
}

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
  /** Results below this native fork offset belong to Chat history only. */
  readonly inheritedEventCount?: SessionLogOffset
  readonly artifactSeq?: SessionSeq
  readonly archive?: readonly ArchiveEntry[]
  readonly references?: readonly {
    readonly id: ReusableAsset['id']
    readonly citation: ArtifactCitation
    readonly asset?: ReusableAsset
  }[]
  readonly layout: BoardLayout | null
}

/** A successful save returns the exact version created, including on replay after a newer edit. */
export type ProposalResult = PlaygroundFailure | { readonly state: 'ready'; readonly version: SavedProposal }
/** Only the owner can change placements in the current main Session. */
export type LayoutResult = PlaygroundFailure | { readonly state: 'ready'; readonly revision: number }
/** A source pins the exact decision. An unverified description of materials is never proof of access. */
export interface ExplorationPreview extends PlaygroundSession {
  readonly choices: Exploration
  readonly source?: ProposalSource
}

/** Observations describe the selected record revision only, without raw samples, files or credentials. */
export interface SourceFacts {
  readonly title: string
  readonly goal?: string
  readonly planRevision?: number
  readonly compared?: number
  readonly training?: {
    readonly version: number
    readonly rows: number
    readonly method?: string
    readonly format: 'demonstrations' | 'labels'
  }
}

/** Client availability reports only that a site is set and the CLI installed. */
export type ExplorationResult = PlaygroundFailure | {
  readonly state: 'ready'
  readonly assessment: ExplorationAssessment
  readonly clientReady: boolean
  readonly facts?: SourceFacts
}

/** @param versionId - exact local version, checked against board membership when navigating.
 * @returns a removable, inert reference line for a user-authored message.
 */
export function proposalReference(versionId: ProposalVersionId): string {
  return '[proposal:' + versionId + ']'
}
