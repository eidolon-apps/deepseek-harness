/** A job registry that starts each job at once and keeps what it reported and how it ended. */

import type { JobHandle, JobId, JobOutcome, JobSpec } from '@deepseek-ai/dsh-jobs'

/** Stands in for the `jobs` service. */
export class Jobs {
  readonly outcomes: Promise<JobOutcome>[] = []
  readonly progress: string[] = []
  readonly cancels: ((reason?: string) => void)[] = []

  start(spec: JobSpec): JobId {
    const id = `training-${String(this.outcomes.length + 1)}` as JobId
    const handle: JobHandle = { id, append: () => {}, updateProgress: line => { this.progress.push(line) } }
    const hooks = spec.run(handle)
    this.outcomes.push(hooks.done)
    this.cancels.push(hooks.cancel)
    return id
  }
}
