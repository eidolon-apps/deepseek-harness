/** Read-only training summaries shared by the Host and its Session workspace. */

import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Omit runId to read the latest run. The Host resolves the directory from the Session. */
export interface EidolonTrainingSnapshotInput {
  readonly sessionId: SessionId
  readonly runId?: string
}

/** Latest brief, row counts after filtering, and version numbers in descending order. */
export interface EidolonTrainingProject {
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
  | { readonly state: 'empty' | 'forbidden' | 'unavailable' }
  | {
    readonly state: 'ready'
    readonly project: EidolonTrainingProject
    readonly runs: readonly EidolonTrainingRun[]
    readonly selected?: EidolonTrainingRunDetail
  }
