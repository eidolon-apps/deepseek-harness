/** Expected failures of the training tools. */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Failure classes the training tools report. */
export type TrainingErrorCode =
  | 'DATA_UNREADABLE' | 'BRIEF_INVALID' | 'BRIEF_NOT_READY' | 'BRIEF_OUTDATED' | 'RUN_NOT_FOUND' | 'RUN_ACTIVE' | 'INFRA_FAILED' | 'RECORD_DAMAGED'

/** A failure whose message tells the model what to change. */
export class TrainingError extends HarnessError {
  /**
   * @param message - what is wrong and what to do about it.
   * @param code - failure class.
   * @param options - the underlying error.
   */
  constructor(message: string, code: TrainingErrorCode, options?: ErrorOptions) { super(message, code, options) }
}
