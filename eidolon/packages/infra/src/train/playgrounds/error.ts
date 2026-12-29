/** TrainingRecord write failures are distinct from Infra submission outcomes. */
import { HarnessError } from '@deepseek-ai/dsh-error'

const messages = {
  PLAYGROUND_CONFLICT: 'The record changed. Review the latest version before saving your draft.',
  PLAYGROUND_NOT_FOUND: 'This record or version is no longer available. Refresh the record list.',
  PLAYGROUND_FORBIDDEN: 'Open the originating Session to access this training record.',
  PLAYGROUND_DAMAGED: 'The stored record history is inconsistent. Stop writing and check the record database.',
  PLAYGROUND_UNAVAILABLE: 'Playground storage is unavailable. Check the database and connect to its active Host before retrying.',
}

/** Stable codes for authorization, recovery and version conflicts. */
export class PlaygroundStoreError extends HarnessError {
  /** @param code - the supported recovery action. @param options - the original storage failure. */
  constructor(code: keyof typeof messages, options?: ErrorOptions) {
    super(messages[code], code, options)
  }
}
