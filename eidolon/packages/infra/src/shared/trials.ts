/** The research loop shared by the Host, the agent tools and the Playground: one hypothesis, one change, its evidence and a verdict. */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { MediaType, TrialMedia } from './media.ts'

/** Stable name of a trial within its conversation. Each trial has its own sequence of versions. */
export type TrialId = Branded<'TrialId'>

/** A limit no accepted trial may cross, whatever the main measure says. At least one bound is set, both inclusive. */
export interface TrialGuard {
  readonly metric: string
  readonly label?: string | undefined
  readonly unit?: string | undefined
  readonly min?: number | undefined
  readonly max?: number | undefined
}

/** The measure that ranks trials in this conversation. The user or the agent names it, never the plugin. */
export interface TrialObjective {
  /** A key of the program's `metrics.json`. */
  readonly metric: string
  readonly direction: 'max' | 'min'
  /** Words for people, for example "validation accuracy". Falls back to the metric key. */
  readonly label?: string | undefined
  /** Shown after the value. A percentage stays on the 0–100 scale the program reports. */
  readonly unit?: string | undefined
  /** The current solution, measured under the same conditions before the first change. */
  readonly baseline?: number | undefined
  readonly target?: number | undefined
  /** For example, critical errors stay at or below one, or the mean stays within a range. */
  readonly guards?: readonly TrialGuard[] | undefined
}

/** One measurement over training steps, downsampled in order by the worker. */
export interface TrialSeries {
  readonly name: string
  readonly points: readonly { readonly step: number; readonly value: number }[]
}

/**
 * Why an attempt has no accepted result. `program` is a nonzero exit, `memory` a killed container, `setup` an image or
 * dependency failure, `output` a missing or invalid declared file, `lost` a result the site no longer holds.
 */
export type TrialFailureReason = 'program' | 'timeout' | 'memory' | 'setup' | 'output' | 'lost' | 'platform' | 'denied'
  /** The run ended before anything was submitted. It used no compute, and the same files can run again. */
  | 'interrupted'

/** Safe to persist and show. Program output stays in the private order folder and is read on request. */
export interface TrialFailure {
  readonly reason: TrialFailureReason
  readonly exitCode?: number | undefined
}

/** A result of an earlier run, copied to `inputs/<as>`. A trailing slash names a directory. */
export interface TrialInput {
  readonly id: TrialId
  readonly version: number
  readonly run: string
  readonly path: string
  readonly as: string
}

/** What the evidence means for the next change. Written once per attempt, with a correction as a later review. */
export interface TrialReview {
  readonly verdict: 'keep' | 'discard' | 'inconclusive'
  readonly note: string
  /** The one change to try next. Absent when `done` is set. */
  readonly next?: string | undefined
  /** The work ends with this trial, because the target is met or nothing more is worth trying. */
  readonly done?: true | undefined
  readonly at: string
}

/** One row of the research loop, oldest first. Only `infra` results come with a receipt. */
export interface Trial {
  readonly id: TrialId
  readonly version: number
  /** Position in this conversation, starting at one. Display only. */
  readonly number: number
  readonly title: string
  readonly hypothesis: string
  readonly change?: string | undefined
  readonly basedOn?: { readonly id: TrialId; readonly version: number; readonly run?: string | undefined } | undefined
  /** `reported` numbers come from the user or another tool. `local` ones come from a run of the agent on this Host at the request of the user. */
  readonly origin: 'infra' | 'reported' | 'local'
  /**
   * `check` only shows that the program works. `final` measures the trial in `basedOn` once on data that chose nothing.
   * `try` answers inputs of the user with what the trial in `basedOn` made. None is ranked, so none has a `value`. Their numbers are in
   * `metrics`. A trial without a `value` is placed by its `final`.
   */
  readonly purpose?: 'check' | 'final' | 'try' | undefined
  readonly status: 'blocked' | 'ready' | 'running' | 'pending' | 'done' | 'failed' | 'stopped'
  /** When the user refused to run it. Only while it is `ready`, until it is requested again or edited. */
  readonly declined?: string | undefined
  readonly at: string
  readonly run?: string | undefined
  readonly stage?: string | undefined
  /** Share of the new data that arrived on the site, while it is sent. */
  readonly percent?: number | undefined
  /** The last line the program printed, while it runs on this Host. Untrusted text. */
  readonly line?: string | undefined
  readonly seconds?: number | undefined
  readonly gpus?: number | undefined
  /** Longest time in seconds that the program may run. Absent for a result that was only recorded. */
  readonly limit?: number | undefined
  /** Trials whose results the program reads, without the one in `basedOn`. */
  readonly uses?: readonly { readonly id: TrialId; readonly version: number }[] | undefined
  readonly metrics: readonly { readonly name: string; readonly value: number }[]
  /** Live while the attempt runs on this Host, final afterwards. */
  readonly series?: readonly TrialSeries[] | undefined
  /** The objective's metric, comparable with the other trials. Absent without an objective, for a `purpose`, or when this attempt did not report it. */
  readonly value?: number | undefined
  /** The objective's metric in the newest finished `final` trial of this one, which `id` and `version` name. */
  readonly final?: {
    readonly id: TrialId; readonly version: number; readonly value: number
    /** The objective's metric and its guards equal those of the trial exactly, so they were probably measured on the same data. Never set when all are whole numbers, which often tie. */
    readonly unchanged?: true | undefined
  } | undefined
  /** Metrics of the objective's guards this attempt crossed or did not report. It cannot be the best. */
  readonly breaches?: readonly string[] | undefined
  /** The best finished attempt within every limit whose conclusion, if any, is `keep`. Any `origin` counts. At most one trial carries it. */
  readonly best?: true | undefined
  readonly failure?: TrialFailure | undefined
  readonly files: readonly { readonly path: string; readonly bytes: number }[]
  readonly missing: readonly string[]
  /** Rows of `samples.jsonl` to read side by side. */
  readonly samples?: number | undefined
  /** The program's output is available on this Host. */
  readonly log?: true | undefined
  readonly review?: TrialReview | undefined
  /** Conclusions on this attempt that `review` corrected, oldest first. */
  readonly corrected?: readonly TrialReview[] | undefined
  /** Numbers that a later record of the same `reported` or `local` result corrected, oldest first, with the conclusion they had. */
  readonly replaced?: readonly {
    readonly version: number; readonly at: string; readonly metrics: Trial['metrics']; readonly review?: TrialReview | undefined
  }[] | undefined
  /** Earlier attempts of the same trial with unchanged inputs. */
  readonly earlier?: readonly { readonly run: string; readonly status: 'failed' | 'stopped'; readonly failure?: TrialFailure | undefined }[] | undefined
}

/** Opens the private evidence of one exact attempt. The Host checks ownership and never substitutes another run. */
export interface TrialEvidenceInput {
  readonly sessionId: string
  readonly id: TrialId
  readonly version: number
  readonly run: string
  /** First sample row, starting at zero. */
  readonly offset?: number | undefined
}

/** The same input answered by each named model or setting. Beside media the text is the path of the file. */
export interface TrialSample {
  readonly input: string
  readonly inputMedia?: TrialMedia | undefined
  readonly reference?: string | undefined
  readonly referenceMedia?: TrialMedia | undefined
  readonly outputs: readonly { readonly name: string; readonly text: string; readonly media?: TrialMedia | undefined }[]
}

/** Opens one picture, sound or video that a sample of an exact attempt shows. */
export interface TrialMediaInput extends Omit<TrialEvidenceInput, 'offset'> { readonly path: string }
export type TrialMediaContent =
  | { readonly state: 'forbidden' | 'unavailable' | 'mismatch' }
  | { readonly state: 'ready'; readonly type: MediaType; readonly data: Uint8Array }

export type TrialEvidence =
  | { readonly state: 'forbidden' | 'unavailable' | 'mismatch' }
  | {
    readonly state: 'ready'
    /** The last lines of the program's output. */
    readonly log?: string | undefined
    readonly samples?: { readonly total: number; readonly offset: number; readonly rows: readonly TrialSample[] } | undefined
  }
