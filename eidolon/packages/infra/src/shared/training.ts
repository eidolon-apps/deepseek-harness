/** Read-only training summaries shared by the Host and its Session workspace. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Identifies this project's record in its original directory without exposing a filesystem path. */
export type EidolonTrainingProjectId = Branded<'EidolonTrainingProjectId'>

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
}

/** An unqualified request opens the current project. Historical selections require its exact projectId. */
export interface EidolonTrainingSnapshotInput {
  readonly sessionId: SessionId
  readonly projectId?: EidolonTrainingProjectId
  readonly version?: number
  readonly runId?: string
}

/** Selected brief, row counts after filtering, and all version numbers in descending order. */
export interface EidolonTrainingProject {
  readonly id: EidolonTrainingProjectId
  readonly latestVersion: number
  readonly version: number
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

/** Approved resources, last observed stage, and aggregate scores from this run's own evaluation. */
export interface EidolonTrainingRunDetail extends EidolonTrainingRun {
  readonly minutes: number
  readonly gpus: number
  readonly memoryGiB: number
  readonly stage?: 'preparing' | 'checking' | 'submitted' | 'queued' | 'training' | 'acceptance' | 'saving' | 'unreachable' | 'finished'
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
    readonly project: EidolonTrainingProject
    readonly runs: readonly EidolonTrainingRun[]
    readonly selected?: EidolonTrainingRunDetail
  }

/** A page of self-test errors from a specific run. The first page starts at zero. */
export interface EidolonTrainingErrorsInput {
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
