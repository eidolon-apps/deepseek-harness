/** Expected failures of the training tools. */

// The tool registry tests against the Host's constructor, shared through the LLM peer.
import { HarnessError } from '@deepseek-ai/dsh-llm'

/** Failure classes the training tools report. */
export type TrainingErrorCode =
  | 'DATA_UNREADABLE' | 'TRIAL_INVALID' | 'TRIAL_NOT_READY' | 'TRIAL_OUTDATED' | 'RUN_NOT_FOUND' | 'RUN_ACTIVE' | 'INFRA_FAILED' | 'RECORD_DAMAGED'

/** A failure whose message tells the model what to change. */
export class TrainingError extends HarnessError {
  /**
   * @param message - what is wrong and what to do about it.
   * @param code - failure class.
   * @param options - the underlying error.
   */
  constructor(message: string, code: TrainingErrorCode, options?: ErrorOptions) { super(message, code, options) }
}
