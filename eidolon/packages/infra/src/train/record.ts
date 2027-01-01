/** The record of one conversation as a tool call sees it. */

import { createHash } from 'node:crypto'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { TrainingError } from './error.ts'
import { trialHistory, type Change, type Entry, type TrialHistory } from './history.ts'

/** A working copy can only publish to its originating main Session. */
export interface RecordBinding {
  readonly sessionId: SessionId
  readonly revision: number
  readonly entries: readonly Entry[]
  /** Title of the Workspace, for approval cards. */
  readonly workspace?: string
  /** Fails when the conversation changed since this revision. Absent for a view that cannot send anything. */
  checkDispatch?(revision: number): void
  /** @returns the new revision. */
  publish(entries: readonly Entry[]): Promise<number>
  reopen(): TrainingRecord
}

/** @param sessionId - opaque main Session identifier. @returns its name in folders and on the site. */
export function trainingKey(sessionId: SessionId): string {
  return createHash('sha256').update(sessionId).digest('hex').slice(0, 32)
}

/** @param entries - how runs ended. @returns one identity for the same receipt, whoever reports it first. */
export function receiptId(entries: readonly Entry[]): string {
  return JSON.stringify(entries.map(entry => [entry.kind, 'run' in entry ? entry.run : '']))
}

/** Local edits to one conversation's record. */
export class TrainingRecord {
  private readonly pending: Entry[] = []
  private readonly entries: Entry[]
  private current: number

  /**
   * @param directory - working directory on this Host, absent for a read-only view.
   * @param binding - the published record and the way back to it.
   */
  constructor(private readonly directory: string | undefined, private readonly binding: RecordBinding) {
    this.entries = [...binding.entries]
    this.current = binding.revision
  }

  /** @throws {TrainingError} when this view has no local directory. */
  get folder(): string {
    if (this.directory === undefined) throw new TrainingError('Open the working directory on this Host.', 'TRIAL_NOT_READY')
    return this.directory
  }

  get revision(): number { return this.current }
  get sessionId(): SessionId { return this.binding.sessionId }
  get workspace(): string | undefined { return this.binding.workspace }

  /** Name of the private folder with the orders of this conversation. */
  get key(): string { return trainingKey(this.sessionId) }
  /** Volume on the site that holds the results of this conversation. */
  get volume(): string { return `eidolon-trials-${this.key}` }

  /** Every trial with what this copy has staged. */
  get work(): TrialHistory { return trialHistory(this.entries) }

  /** Recheck the originating Session at the latest published revision before contacting the site. */
  checkDispatch(): void {
    if (!this.binding.checkDispatch) throw new TrainingError('This view cannot start work.', 'TRIAL_OUTDATED')
    this.binding.checkDispatch(this.current)
  }

  /** @returns the published record as it is now. */
  reopen(): TrainingRecord { return this.binding.reopen() }

  /** @param change - what to add with the next {@link commit}. */
  append(change: Change): void {
    const entry: Entry = { at: new Date().toISOString(), ...change }
    this.pending.push(entry)
    this.entries.push(entry)
  }

  /** Publish what was appended before answering or sending anything. */
  async commit(): Promise<void> {
    if (this.pending.length) this.current = await this.binding.publish(this.pending.splice(0))
  }
}
