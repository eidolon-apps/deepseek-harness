/** Project write failures are distinct from Infra submission outcomes. */
import { HarnessError } from '@deepseek-ai/dsh-error'

const messages = {
  PROJECT_CONFLICT: 'The project changed. Review the latest version before saving your draft.',
  PROJECT_NOT_FOUND: 'This project or version is no longer available. Refresh the project list.',
  PROJECT_UNLINKED: 'Link this Session to the project before making changes. Only the originating Session can record execution receipts.',
  PROJECT_DAMAGED: 'The stored project history is inconsistent. Stop writing and check the project database.',
  PROJECT_UNAVAILABLE: 'Project storage is unavailable. Check the database and connect to its active Host before retrying.',
}

/** Stable codes for authorization, recovery and version conflicts. */
export class ProjectStoreError extends HarnessError {
  /** @param code - the supported recovery action. @param options - the original storage failure. */
  constructor(code: keyof typeof messages, options?: ErrorOptions) {
    super(messages[code], code, options)
  }
}
