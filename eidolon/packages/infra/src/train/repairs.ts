/** Which further runs the user's last approval still covers: repairs of a failed trial and more inputs for a result the user tries. Held in memory, so a restarted Host asks again. */
import { isDeepStrictEqual } from 'node:util'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { TrialFailureReason } from '../shared/trials.ts'
import type { Identity } from './identity.ts'
import type { RunnableTrial, SavedTrial, TrialHistory, TrialVersion } from './history.ts'
import type { TrainingRecord } from './record.ts'

/** Mistakes in the program or its environment, and a run that never started. More time or memory is a new request. */
const REPAIRABLE: ReadonlySet<TrialFailureReason> = new Set(['program', 'output', 'setup', 'interrupted'])

/** Largest file whose content may change between tries. It fits what a person types and no dataset. */
const TYPED_BYTES = 64 * 1024

/** One file of an order. */
export interface InputFile { readonly file: string; readonly digest: string; readonly bytes: { readonly length: number } }

/** What the user approved, attached to the latest attempt that relied on it. */
export interface RepairGrant {
  readonly run: string
  /** Tool call whose card the user confirmed. */
  readonly approval: ToolExecution['callId']
  readonly left: number
  readonly trial: RunnableTrial
  readonly data: readonly Data[]
  /** Every approved path, so that no further file leaves this computer without a card. */
  readonly paths: ReadonlySet<string>
  readonly account: Identity
}

interface Data { readonly file: string; readonly digest: string }

/**
 * Everything but Python code is data. Its paths and contents must stay as approved.
 * @param typed - also accept other contents of small files. Their digest is then left out.
 */
function dataOf(files: readonly InputFile[], typed: boolean): Data[] {
  return files.filter(({ file }) => !file.endsWith('.py'))
    .map(({ file, digest, bytes }) => ({ file, digest: typed && bytes.length <= TYPED_BYTES ? '' : digest })).sort((a, b) => a.file < b.file ? -1 : 1)
}

const tries = (trial: SavedTrial): boolean => trial.purpose === 'try'

/**
 * @param history - record with the objective.
 * @param attempt - latest attempt of a trial.
 * @returns whether the program finished without the number that the trial was run for. That is a mistake in the program, as after a failure.
 */
export function unmeasured({ objective }: TrialHistory, { trial: { purpose }, outcome }: TrialVersion): boolean {
  return !!objective && outcome?.status === 'done' && 'result' in outcome && (!purpose || purpose === 'final')
    && !outcome.result.metrics.some(({ name }) => name === objective.metric)
}

/** The most recent attempt of a trial in any of its versions. */
function latestOf(record: TrainingRecord, trial: RunnableTrial) {
  return record.work.versions.findLast(value => value.trial.id === trial.id && value.start)
}

/**
 * Decides without a card whether a trial may run again.
 * A repair after a failure, or after a run that left out the measure of the objective, changes the content of approved Python files or what is installed for them. The installation sees none of the user's files. A further try changes only what the user typed, and the program and the
 * result it uses stay as they were. Programs with internet access always ask, because they can send out what they read.
 * After an interruption there is nothing to repair, so only the identical trial is covered.
 */
export class Repairs {
  private readonly grants = new Map<string, RepairGrant>()

  /** @param limits - repaired reruns, and runs after the first when the user tries a result, that one approval covers. Zero asks every time. */
  constructor(private readonly limits: { readonly repairs: number; readonly tries: number }) {}

  /**
   * Remember an approval the user has just given. It replaces what earlier approvals of the trial left over.
   * @param run - attempt started by the approval.
   * @param approval - tool call that showed the card.
   * @param trial - approved trial.
   * @param files - its files with their digests.
   * @param account - approved site and login.
   */
  approve(run: string, approval: ToolExecution['callId'], trial: RunnableTrial, files: readonly InputFile[], account: Identity): void {
    const left = tries(trial) ? this.limits.tries : this.limits.repairs
    if (!left || trial.program.network) return
    this.grants.set(run, { run, approval, left, trial, data: dataOf(files, tries(trial)), paths: new Set(files.map(({ file }) => file)), account })
  }

  /**
   * @param record - current record of the Session.
   * @param trial - trial to start. Its latest attempt failed or left out the measure, or it is a try of the same result with other inputs.
   * @param files - its files with their digests.
   * @param account - connected site and login.
   * @param implementation - digest of the code that would run the trial. An approval does not outlast an upgrade.
   * @returns the approval that covers this rerun, or nothing when the user has to be asked.
   */
  covering(record: TrainingRecord, trial: RunnableTrial, files: readonly InputFile[], account: Identity, implementation: string): RepairGrant | undefined {
    const attempt = latestOf(record, trial)
    const { trial: last, start, outcome } = attempt ?? {}
    const grant = start && start.authorization.sessionId === record.sessionId ? this.grants.get(start.run) : undefined
    const reason = outcome && 'failure' in outcome ? outcome.failure?.reason : undefined
    const [next, approved] = [trial.program, grant?.trial.program]
    if (!grant?.left || !approved || start?.implementation !== implementation || tries(grant.trial) !== tries(trial)) return
    if (outcome?.status === 'done' && !unmeasured(record.work, attempt!)) {
      const code = new Map(last!.files.map((file, index) => [file, start.digests[index]]))
      const unchanged = files.every(({ file, digest }) => !file.endsWith('.py') || code.get(file) === digest)
      if (!tries(trial) || !unchanged || !isDeepStrictEqual(last!.program, next)) return
    } else if (outcome?.status !== 'done' && (!reason || !REPAIRABLE.has(reason))) return
    if (reason === 'interrupted' && !(isDeepStrictEqual(last, trial) && isDeepStrictEqual(files.map(file => file.digest), start.digests))) return
    // Without a request the workspace decides the size, which can be more than an approved smaller one.
    const within = next.seconds <= approved.seconds && next.gpus <= approved.gpus && !next.network
      && (['cpus', 'memoryGiB'] as const).every(key => next[key] === approved[key] || (next[key] ?? Infinity) <= (approved[key] ?? 0))
    const same = files.every(({ file }) => grant.paths.has(file)) && isDeepStrictEqual(dataOf(files, tries(trial)), grant.data)
      && isDeepStrictEqual(next.uses ?? [], approved.uses ?? [])
      && isDeepStrictEqual({ ...account }, { ...grant.account }) && account.loginKey === grant.account.loginKey
    return within && same ? grant : undefined
  }

  /** A new card replaces the earlier approval, also when the user declines it. @param record - current record. @param trial - trial that asks again. */
  revoke(record: TrainingRecord, trial: RunnableTrial): void {
    const run = latestOf(record, trial)?.start?.run
    if (run) this.grants.delete(run)
  }

  /** @param grant - approval returned by {@link covering}. @param run - attempt that uses up one rerun of it. */
  spend(grant: RepairGrant, run: string): void {
    this.grants.delete(grant.run)
    this.grants.set(run, { ...grant, run, left: grant.left - 1 })
  }

  /** @param run - an attempt. @returns how many further runs its approval still covers. */
  left(run: string): number { return this.grants.get(run)?.left ?? 0 }
}
