/** Read-only training summaries shared by the Host and its Session workspace. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ArtifactCitation } from './artifacts.ts'
import type { LearningSummary, TextRelease } from './learning.ts'

export interface PlaygroundSession { readonly sessionId: SessionId }

/** The active Session's publication counter. Zero means it has no training decisions yet. */
export interface TrainingHead {
  readonly ownerId: SessionId
  readonly revision: number
  readonly title: string
}

/** No record information is disclosed on failed authorization or stale input. */
export interface PlaygroundFailure {
  readonly state: 'forbidden' | 'unavailable' | 'unassigned' | 'conflict' | 'mismatch' | 'archived'
}

/** The same owner-scoped summary drives discovery and the sidebar shortcut. */
export type TrainingState = PlaygroundFailure | {
  readonly state: 'ready'
  readonly head: TrainingHead
  readonly canTrain: boolean
  readonly hasContent: boolean
}

/** Published content decision, independent of revisions used for concurrency control. */
export interface PlaygroundVersion {
  /** Published brief used by this run, verified against the stored task. */
  readonly briefCommitId?: string
  /** Earliest explicitly reused input with matching file and split digests. */
  readonly inputCommitId?: string
  readonly sourceRun?: string
  readonly kind: 'plan' | 'observation' | 'brief' | 'baseline' | 'standard' | 'report-check' | 'report' | 'run' | 'submitted' | 'end' | 'report-end' | 'review' | 'evaluation' | 'delivery'
  readonly taskId?: string
  readonly runId?: string
  readonly version?: number
  readonly status?: 'done' | 'failed' | 'stopped'
  readonly commitId: string
  readonly created: string
}

/** Reachable record versions in reverse publication order. */
export type PlaygroundHistory = PlaygroundFailure | { readonly state: 'ready'; readonly versions: readonly PlaygroundVersion[] }

/** Stable name within a record's plan. Each item has its own sequence of versions. */
export type EidolonWorkId = Branded<'EidolonWorkId'>

/** Aggregate counts and location of a remotely reloaded data version. Baselines compare existing predictions. */
export interface EidolonWorkReport {
  readonly run: string
  readonly inputs?: readonly string[]
  readonly implementation?: string
  readonly seconds?: number
  readonly volume: string
  readonly path: string
  readonly indexPath?: string
  readonly digest: string
  readonly rows: number
  readonly kept: number
  readonly duplicates: number
  readonly conflicts: number
  readonly missing: number
  readonly correct?: number
  readonly compared?: number
  readonly wrong?: number
  readonly reloaded: boolean
}

/** Immutable target in the same main Session. A target alone never grants access to files or compute. */
export interface EidolonPrerequisite {
  readonly id: EidolonWorkId
  readonly version: number
}

/** A named design or a specific terminal attempt. */
export interface EidolonResearchTarget extends EidolonPrerequisite {
  /** A terminal receipt within that version. A reference without this field identifies the design alone. */
  readonly run?: string | undefined
}

/** Explicit navigation origin. It neither selects inputs nor declares execution prerequisites. */
export interface EidolonBranch {
  readonly intent: 'alternative' | 'continue'
  readonly from: EidolonResearchTarget
}

/** A human message supporting one field. Its location establishes the source, not the truth of the claim. */
export interface EidolonFact {
  readonly field: 'question' | 'criteria' | 'why' | 'method' | 'decision.conclusion' | 'decision.uncertainty'
  readonly message: ArtifactCitation
}

/** One discussion reference, scoped to this Session. It carries no rights to run or read data. */
export interface EidolonPlanSource extends EidolonResearchTarget {
  readonly relation: 'use' | 'replace' | 'revise' | 'compare'
  readonly role: string
}

/** Versioned remote Python request. Only explicitly named workspace files may be sent. */
export interface ExperimentSpec {
  readonly entry: string
  readonly outputs: readonly string[]
  readonly seconds: number
  readonly gpus: number
  readonly packages?: readonly string[] | undefined
}

/** Pinned output locations and aggregate measurements, never file contents or program output. */
export interface ExperimentResult {
  readonly volume: string
  readonly run: string
  readonly seconds: number
  readonly files: readonly { path: string; bytes: number; digest: string }[]
  readonly missing: readonly string[]
  readonly metrics: readonly { name: string; value: number }[]
  readonly digest: string
}

/** Only the latest executable work can be selected. Proposals remain available for discussion. */
export interface EidolonWorkItem {
  readonly id: EidolonWorkId
  readonly version: number
  readonly title: string
  readonly question: string
  readonly unit?: string
  readonly criteria?: string
  readonly sources?: readonly EidolonPlanSource[]
  readonly branch?: EidolonBranch
  readonly facts?: readonly EidolonFact[]
  /** Message links that could not be verified when this view was read. Never substitute a later request. */
  readonly unavailableFacts?: readonly EidolonFact['field'][]
  /** Exact versions required when this work was published, separate from its approved file list. */
  readonly prerequisites?: readonly EidolonPrerequisite[]
  /** An interpretation of pinned evidence. The proposed next action never grants execution rights. */
  readonly decision?: {
    /** Evidence for the stated claim, separate from the value of another study. */
    readonly verdict?: 'supported' | 'refuted' | 'unresolved' | undefined
    readonly conclusion: string
    readonly uncertainty: string
    readonly action: 'continue' | 'revise' | 'wait' | 'stop'
    readonly next?: string | undefined
  }
  readonly why?: string
  readonly method?: string
  readonly model?: string
  readonly files: readonly string[]
  readonly input?: readonly string[]
  readonly answer?: string
  readonly current?: string
  readonly run?: string
  readonly dependsOn: readonly EidolonWorkId[]
  readonly experiment?: ExperimentSpec
  /** File digests in manifest order for this approved custom attempt. Approval alone does not establish execution. */
  readonly approvedInputs?: readonly string[]
  readonly result?: ExperimentResult
  readonly stage?: string
  readonly attempts?: readonly { run: string; status: 'failed' | 'stopped'; result?: ExperimentResult; approvedInputs?: readonly string[] }[]
  readonly deliverable: 'proposal' | 'experiment' | 'standard' | 'data' | 'baseline'
  readonly selected: boolean
  readonly missing: readonly string[]
  /** Last failed pre-approval check, indexed into files. Absent after a successful recheck or on a new version. */
  readonly inputBlock?: { readonly reason: 'reserved' | 'unverified'; readonly fileIndex: number }
  /** Ready means the selected manifest has no declared gaps. Only the native approval card can request consent. */
  readonly status: 'proposed' | 'blocked' | 'ready' | 'running' | 'pending' | 'done' | 'failed' | 'stopped'
  readonly report?: EidolonWorkReport
}

/** An authorized tool's measurements, independent of any decision or execution. */
export interface ResearchObservation {
  readonly id: EidolonWorkId
  readonly version: number
  readonly title: string
  readonly digest: string
  /** Population for table counts. Filter literals and preview cells stay out of the research record. */
  readonly inspection?:
    | undefined
    | { readonly on: 'source'; readonly filters: number }
    | { readonly on: 'training'; readonly filters: number; readonly briefVersion: number; readonly trainingDigest: string }
  readonly measurements: readonly { readonly name: string; readonly value: number }[]
}

/** Current items in proposal order, then past versions and reports newest first. */
export interface EidolonPlan {
  readonly ownerId: SessionId
  readonly revision: number
  readonly goal: string
  readonly items: readonly EidolonWorkItem[]
  /** Publication that introduced each version, with its saved goal only when that differs from the current goal. */
  readonly origins?: readonly { id: EidolonWorkId; version: number; revision: number; originalGoal?: string }[]
  /** Independent of the plan revision, newest first. Revision zero has only source checks. */
  readonly observations?: readonly ResearchObservation[]
  /** Items introduced or revised together in this publication. Omitted for older snapshots. */
  readonly changedIds?: readonly EidolonWorkId[]
}

/** Destination attached to a successful tool's presentation metadata. */
export interface EidolonTrainingTarget {
  readonly ownerId: SessionId
  readonly version: number
  readonly runId?: string
  readonly plan?: true
  readonly itemId?: EidolonWorkId
  /** Client navigation only. All sections read the same authorized version. */
  readonly focus?: 'overview' | 'data' | 'experiments' | 'evaluation' | 'models'
}

/** An unqualified request opens the current record. Historical selections require its exact ownerId. */
export interface EidolonTrainingSnapshotInput {
  readonly sessionId: SessionId
  readonly commitId?: string
  readonly version?: number
  readonly runId?: string
}

/** Selected brief, row counts after filtering, and all version numbers in descending order. */
export interface TrainingBriefView {
  readonly id: SessionId
  readonly latestVersion: number
  readonly version: number
  readonly basedOn?: number
  readonly sourceRun?: string
  readonly standardVersion: number
  readonly versions: readonly number[]
  readonly goal: string
  readonly method?: string
  readonly minutes?: number
  readonly gpus?: number
  readonly memoryGiB?: number
  readonly train: number
  readonly dev: number
  readonly test: number
}

/** A pending run has no recorded end and no live progress on this Host. */
export interface EidolonTrainingRun {
  readonly id: string
  readonly version: number
  readonly created: string
  readonly status: 'pending' | 'active' | 'done' | 'failed' | 'stopped'
  readonly seconds?: number
}

/** Recorded percentage and upper limit, with the verdict for this measure alone. */
export interface EidolonTrainingLimit {
  /** True only when the measure and its class both match the main score. */
  readonly isMain: boolean
  readonly errors?: number
  readonly of?: number
  readonly metric: 'miss' | 'wrong' | 'false_alarm' | 'manual'
  readonly value: number | null
  readonly max: number
  readonly verdict: 'met' | 'missed' | 'unclear'
}

/** Verdict across all limits. The main measure is a percentage, null when no rows count. */
export interface EidolonTrainingReport {
  readonly rows: number
  readonly verdict: EidolonTrainingLimit['verdict']
  readonly limits: readonly EidolonTrainingLimit[]
  readonly metric: EidolonTrainingLimit['metric']
  readonly value: number | null
  readonly errors: number
  readonly of: number
}

/** Actual optimizer steps and mini-batch cross entropy reported by the training process. */
export interface TrainingCurve {
  readonly total: number
  readonly points: readonly { readonly step: number; readonly loss: number }[]
}

/** Approved resources, last observed stage, and aggregate scores from this run's own evaluation. */
export interface EidolonTrainingRunDetail extends EidolonTrainingRun {
  /** A pending order can be checked from its initiating Session at the record head. */
  readonly canCheckProgress?: true
  /** Opaque evidence of matching evaluation conditions, scoped to the record. Absent without final scores. */
  readonly comparisonKey?: string
  /** Permits showing the same measurements across different programs without recommending replacement. */
  readonly scoringKey?: string
  /** Training parameters changed from the source version. Values and arbitrary keys are omitted. */
  readonly adjustments?: readonly ('instruction' | 'lr' | 'epochs' | 'batch' | 'rank' | 'method' | 'priority_label' | 'miss_cost' | 'other')[]
  readonly minutes: number
  readonly gpus: number
  readonly memoryGiB: number
  readonly stage?: 'preparing' | 'checking' | 'submitting' | 'submitted' | 'queued' | 'training' | 'acceptance' | 'saving' | 'releasing' | 'unreachable' | 'finished'
  readonly curve?: TrainingCurve
  readonly acceptance?: EidolonTrainingReport
  readonly selfTest?: EidolonTrainingReport
  readonly baseline?: EidolonTrainingReport
  readonly acceptanceUse?: number
  readonly byClass?: readonly { label: string; name: string; actual: number; missed: number; extra: number }[]
}

/** Newest runs first. No selection when the record has no such run. */
export type EidolonTrainingSnapshot =
  | { readonly state: 'forbidden' | 'unavailable' | 'mismatch' }
  | { readonly state: 'empty'; readonly plan?: EidolonPlan }
  | {
    readonly state: 'ready'
    readonly plan?: EidolonPlan
    readonly learning?: LearningSummary
    readonly textRelease?: TextRelease
    readonly record: TrainingBriefView
    readonly runs: readonly EidolonTrainingRun[]
    readonly selected?: EidolonTrainingRunDetail
  }

/** An explicit request for the current brief's training sample. */
export interface ReviewExamplesInput extends PlaygroundSession {
  readonly revision: number
  readonly version: number
}

/** Visible only while the owner keeps the training sample open. */
export type ReviewExamples =
  | { readonly state: 'forbidden' | 'unavailable' | 'mismatch' }
  | {
    readonly state: 'ready'
    readonly rows: readonly {
      readonly id: number
      readonly input: string
      readonly answer: string
      readonly reference?: string
      readonly status: 'agree' | 'disagree' | 'missing'
    }[]
  }

/** A page of self-test errors from a specific run. The first page starts at zero. */
export interface EidolonTrainingErrorsInput {
  /** A canvas reference pins its original internal evaluation. */
  readonly commitId?: string
  readonly sessionId: SessionId
  readonly version: number
  readonly runId: string
  readonly offset: number
}

/** One wrong self-test prediction. Row numbers start at one after the table header. */
export interface EidolonTrainingErrorRow {
  readonly row: number
  readonly input: string
  readonly right: string
  readonly model: string
  readonly confidence?: number
}

/** A temporary page of up to ten mistakes, excluding examples sent for manual review. */
export type EidolonTrainingErrors =
  | { readonly state: 'forbidden' | 'unavailable' | 'mismatch' }
  | {
    readonly state: 'ready'
    readonly total: number
    readonly offset: number
    readonly rows: readonly EidolonTrainingErrorRow[]
  }

export type { ArtifactPage } from './artifacts.ts'
export type { BoardSnapshot, ExplorationPreview, ExplorationResult, LayoutInput, LayoutResult, ProposalInput, ProposalResult } from './board.ts'
export type { Exploration } from './exploration.ts'

export type { AssetList, AssetRequest, ReusableAsset } from './assets.ts'

export type { InfraSettings, SettingsFailure, SettingsResult, StudioAction, StudioConnections, StudioGrant } from './settings.ts'
