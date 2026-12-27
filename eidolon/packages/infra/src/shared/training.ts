/** Read-only training summaries shared by the Host and its Session workspace. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { LearningSummary } from './learning.ts'

/** Host-assigned identity independent of a Session, directory, or project title. */
export type PlaygroundProjectId = Branded<'PlaygroundProjectId'>

/** Stable Playground identity or an older, directory-bound C1 link. */
export type EidolonTrainingProjectId = Branded<'EidolonTrainingProjectId'> | PlaygroundProjectId

/** Only currently authorized Session links are exposed. */
export interface PlaygroundProject {
  readonly projectId: PlaygroundProjectId
  readonly title: string
  readonly revision: number
  readonly linkedSessionIds: readonly SessionId[]
  readonly archived: boolean
}

/** The active Session determines the workspace on the Host. */
export interface PlaygroundSession { readonly sessionId: SessionId }

/** A query cannot modify the linked Sessions. */
export interface PlaygroundSelection extends PlaygroundSession { readonly projectId: PlaygroundProjectId }

/** The source is derived from the authorized Session directory. No client path is accepted. */
export interface LegacySelection extends PlaygroundSession { readonly workspaceId: WorkspaceId }

/** Identity and exact content the owner reviewed, with no local paths or material. */
export interface LegacyFingerprint {
  readonly sourceId: string
  readonly digest: string
}

/** Legacy execution records remain read-only until their original authority can be verified. */
export type LegacyPreview = PlaygroundFailure | { readonly state: 'missing' | 'damaged' } | {
  readonly state: 'ready'
  readonly source: LegacyFingerprint
  readonly records: number
  readonly plans: number
  readonly briefs: number
  readonly executions: readonly { readonly id: string; readonly status: 'done' | 'failed' | 'stopped' | 'pending' }[]
  readonly dependent: readonly string[]
  readonly block?: 'pending' | 'diverged' | 'empty'
  readonly imported?: PlaygroundProjectId
}

/** Source of a read-only reference. Only published decisions with evidence can be cited. */
export interface PlaygroundReference {
  readonly sourceId: PlaygroundProjectId
  readonly sourceCommit: string
  readonly purpose: 'compare' | 'review'
}

/** Only the current Session can be linked or unlinked. */
export type PlaygroundManagement =
  | { readonly sessionId: SessionId; readonly workspaceId: WorkspaceId; readonly action: 'create'; readonly title: string; readonly operationId: string }
  | { readonly sessionId: SessionId; readonly workspaceId: WorkspaceId; readonly action: 'link' | 'unlink'; readonly projectId: PlaygroundProjectId; readonly revision: number }
  | { readonly sessionId: SessionId; readonly workspaceId: WorkspaceId; readonly action: 'import'; readonly title: string; readonly source: LegacyFingerprint; readonly mode: 'decisions' }
  | { readonly sessionId: SessionId; readonly workspaceId: WorkspaceId; readonly action: 'reference'; readonly projectId: PlaygroundProjectId; readonly revision: number; readonly reference: PlaygroundReference; readonly sourceRevision: number }

/** No project information is disclosed on failed authorization or stale input. */
export interface PlaygroundFailure {
  readonly state: 'forbidden' | 'unavailable' | 'unassigned' | 'conflict' | 'mismatch' | 'archived'
}

/** Workspace directory, optionally naming the project affected by a management operation. */
export type PlaygroundProjects = PlaygroundFailure | {
  readonly state: 'ready'
  readonly workspaceId: WorkspaceId
  readonly workspaceName: string
  readonly projects: readonly PlaygroundProject[]
  readonly projectId?: PlaygroundProjectId
}

/** Published content decision, independent of revisions used for concurrency control. */
export interface PlaygroundVersion {
  readonly kind: 'created' | 'plan' | 'brief' | 'baseline' | 'standard' | 'report' | 'run' | 'submitted' | 'end' | 'report-end' | 'review' | 'evaluation' | 'delivery' | 'reference' | 'imported'
  readonly reference?: PlaygroundReference
  readonly taskId?: string
  readonly runId?: string
  readonly version?: number
  readonly status?: 'done' | 'failed' | 'stopped'
  readonly commitId: string
  readonly created: string
  readonly title: string
  readonly archived: boolean
}

/** Reachable project versions in reverse publication order. */
export type PlaygroundHistory = PlaygroundFailure | { readonly state: 'ready'; readonly versions: readonly PlaygroundVersion[] }

/** Stable name within a project's plan. Each item has its own sequence of versions. */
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

/** One independently deliverable version. Only the latest version can be selected. */
export interface EidolonWorkItem {
  readonly id: EidolonWorkId
  readonly version: number
  readonly title: string
  readonly question: string
  readonly unit: string
  readonly criteria: string
  readonly why?: string
  readonly method?: string
  readonly model?: string
  readonly files: readonly string[]
  readonly input?: readonly string[]
  readonly answer?: string
  readonly current?: string
  readonly run?: string
  readonly dependsOn: readonly EidolonWorkId[]
  readonly deliverable: 'standard' | 'data' | 'baseline'
  readonly selected: boolean
  readonly missing: readonly string[]
  readonly status: 'proposed' | 'blocked' | 'ready' | 'running' | 'pending' | 'done' | 'failed' | 'stopped'
  readonly report?: EidolonWorkReport
}

/** Current items in proposal order, then past versions and reports newest first. */
export interface EidolonPlan {
  readonly projectId: EidolonTrainingProjectId
  readonly revision: number
  readonly goal: string
  readonly items: readonly EidolonWorkItem[]
}

/** Destination attached to a successful tool's presentation metadata. */
export interface EidolonTrainingTarget {
  readonly projectId: EidolonTrainingProjectId
  readonly version: number
  readonly runId?: string
  readonly plan?: true
  readonly itemId?: EidolonWorkId
  /** Client navigation only. All sections read the same authorized version. */
  readonly focus?: 'overview' | 'data' | 'experiments' | 'evaluation' | 'models'
}

/** An unqualified request opens the current project. Historical selections require its exact projectId. */
export interface EidolonTrainingSnapshotInput {
  readonly sessionId: SessionId
  readonly projectId?: EidolonTrainingProjectId
  readonly commitId?: string
  readonly version?: number
  readonly runId?: string
}

/** Selected brief, row counts after filtering, and all version numbers in descending order. */
export interface EidolonTrainingProject {
  readonly id: EidolonTrainingProjectId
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
  /** A pending order can be checked from its initiating Session at the project head. */
  readonly canCheckProgress?: true
  /** Opaque evidence of matching evaluation conditions, scoped to the project. Absent without final scores. */
  readonly comparisonKey?: string
  /** Training parameters changed from the source version. Values and arbitrary keys are omitted. */
  readonly adjustments?: readonly ('instruction' | 'lr' | 'epochs' | 'batch' | 'rank' | 'method' | 'other')[]
  readonly minutes: number
  readonly gpus: number
  readonly memoryGiB: number
  readonly stage?: 'preparing' | 'checking' | 'submitting' | 'submitted' | 'queued' | 'training' | 'acceptance' | 'saving' | 'releasing' | 'unreachable' | 'finished'
  readonly curve?: TrainingCurve
  readonly acceptance?: EidolonTrainingReport
  readonly selfTest?: EidolonTrainingReport
  readonly baseline?: EidolonTrainingReport
  readonly acceptanceUse?: number
}

/** Newest runs first. No selection when the project has no such run. */
export type EidolonTrainingSnapshot =
  | { readonly state: 'forbidden' | 'unavailable' | 'mismatch' }
  | { readonly state: 'empty'; readonly plan?: EidolonPlan }
  | {
    readonly state: 'ready'
    readonly plan?: EidolonPlan
    readonly learning?: LearningSummary
    readonly project: EidolonTrainingProject
    readonly runs: readonly EidolonTrainingRun[]
    readonly selected?: EidolonTrainingRunDetail
  }

/** An explicit request for the current, linked brief's training sample. */
export interface ReviewExamplesInput extends PlaygroundSelection {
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
  readonly projectId: EidolonTrainingProjectId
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
