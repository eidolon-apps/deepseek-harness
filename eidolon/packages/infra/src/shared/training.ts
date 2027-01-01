/** What the Host tells the Playground about one conversation. */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Trial, TrialObjective } from './trials.ts'

export interface PlaygroundSession { readonly sessionId: SessionId }

/** No record information is disclosed on failed authorization or stale input. */
export interface PlaygroundFailure { readonly state: 'forbidden' | 'unavailable' | 'mismatch' }

/** Drives the entry points of the Playground without reading the record itself. */
export type TrainingState = PlaygroundFailure | {
  readonly state: 'ready'
  /** Publications of this conversation. Zero means that nothing is recorded yet. */
  readonly revision: number
  /** Whether the agent of this conversation has the training tools. */
  readonly canTrain: boolean
}

/** Counts that the agent read from a file. A look is no decision and never ranks anything. */
export interface DataLook {
  /** Identity of the file with the columns and filters that were checked. Looks at one file with other columns have another scope. */
  readonly scope: string
  /** Path in the working directory, or only the name of a file outside it. */
  readonly file: string
  readonly digest: string
  /** Filters that were applied. Their values stay out of the record. */
  readonly filters: number
  readonly measurements: readonly { readonly name: string; readonly value: number }[]
  readonly at: string
}

/** Everything recorded in one conversation. Trials are oldest first, looks newest first. */
export type TrainingSnapshot = PlaygroundFailure | {
  readonly state: 'ready'
  readonly revision: number
  readonly goal?: string | undefined
  readonly objective?: TrialObjective | undefined
  readonly trials: readonly Trial[]
  readonly looks: readonly DataLook[]
}

export type { MediaType, TrialMedia } from './media.ts'
export type {
  Trial, TrialEvidence, TrialEvidenceInput, TrialId, TrialMediaContent, TrialMediaInput, TrialObjective,
} from './trials.ts'
export type { InfraSettings, SettingsFailure, SettingsResult } from './settings.ts'
