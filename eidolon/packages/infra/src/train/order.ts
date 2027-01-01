/** One exact order for the site: the program, its files, what it continues from and the worker it gets. */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'
import { approvalQuote } from './approval.ts'
import { TrainingError } from './error.ts'
import type { EarlierAttempt, RunnableTrial, SavedTrial, TrialStart, TrialVersion } from './history.ts'
import type { Identity } from './identity.ts'
import { readLocalBytes } from './local-files.ts'
import { addedPackages, covers, PYTHON, validPaths } from './program.ts'
import type { TrainingRecord } from './record.ts'
import type { InputFile, RepairGrant, Repairs } from './repairs.ts'

/** Limits, worker sizes and folders of this Host. */
export interface RunSettings {
  /** Folder outside every working directory for orders and what programs printed. */
  readonly home: string
  /** Largest total size of the files sent with one trial. */
  readonly maxInputBytes: number
  readonly maxArtifactBytes: number
  readonly maxLogBytes: number
  readonly maxFetchBytes: number
  readonly maxMediaBytes: number
  /** Largest receipt and page of samples read on this Host. */
  readonly maxViewBytes: number
  readonly maxSeconds: number
  readonly maxGpus: number
  readonly maxCpus: number
  readonly maxMemoryMiB: number
  /** Worker of a program that names no size. */
  readonly cpuCores: number
  readonly cpuMemoryMiB: number
  /** The same for each GPU. */
  readonly gpuCores: number
  readonly gpuMemoryMiB: number
  /** Reruns of a failed trial, and further tries of a result, that one approval covers. */
  readonly repairs: number
  readonly tries: number
  readonly cpuPackages: readonly string[]
  readonly gpuPackages: readonly string[]
  readonly cpuPackageIndex: string
  readonly buildSeconds: number
  /** Time in which a request looks for an unreachable site again. */
  readonly reconnectSeconds: number
  /** Replaces huggingface.co inside the containers. */
  readonly modelHub?: string | undefined
}

/** Folder of the bundled programs that run on the site. */
export const SCRIPTS = fileURLToPath(new URL('../../train/', import.meta.url))
/** Largest input file that travels inside the call and is deleted with the run. Larger ones are stored once on the volume of the conversation. */
export const INLINE_BYTES = 64 * 1024
/** What the site runs. A new version of any of them needs a new approval. */
const IMPLEMENTATION = ['identity.py', 'launch.py', 'worker.py']

/** @param data - exact bytes or text. @returns its SHA-256 digest. */
export const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')

/** @throws {TrainingError} because the request and its approval differ. */
export function outdated(): never {
  throw new TrainingError('The trial no longer matches the approval. Read it again and request a new card.', 'TRIAL_OUTDATED')
}

/**
 * @param record - conversation that owns the trial.
 * @param trial - exact version.
 * @param run - attempt.
 * @param digests - digests of its files.
 * @param implementation - digest of the bundled programs.
 * @returns the value that ties an order on this Host to its record.
 */
export function binding(record: TrainingRecord, trial: SavedTrial, run: string, digests: readonly string[], implementation: string): string {
  return sha256(JSON.stringify([record.sessionId, trial, run, digests, implementation]))
}

/** @param version - one version. @returns its attempts with their receipts, oldest first. */
export function attempts({ previous = [], start, outcome }: TrialVersion): readonly EarlierAttempt[] {
  return start && outcome ? [...previous, { start, outcome }] : previous
}

function inputFiles(record: TrainingRecord, trial: SavedTrial, { maxInputBytes, home }: RunSettings): (InputFile & { readonly bytes: Buffer })[] {
  let remaining = maxInputBytes
  return trial.files.map(file => {
    const path = resolve(record.folder, file)
    if (!path.startsWith(record.folder + sep) || path.startsWith(resolve(home) + sep)) {
      throw new TrainingError(`Check ${approvalQuote(file)}. Only files of the working directory can be sent.`, 'DATA_UNREADABLE')
    }
    let bytes: Buffer
    try { bytes = readLocalBytes(path, remaining) } catch (cause) {
      const limit = String(Math.floor(maxInputBytes / 1024 ** 2))
      throw new TrainingError(`Cannot read ${approvalQuote(file)}. Send regular files without links, at most ${limit} MiB together. Let the program download larger data.`, 'DATA_UNREADABLE', { cause })
    }
    remaining -= bytes.length
    return { file, digest: sha256(bytes), bytes }
  })
}

/** Results of earlier runs with the digests of their receipts. The worker copies them inside the site and checks each one. */
function earlierResults(record: TrainingRecord, { files: staged, program: { uses = [] } }: RunnableTrial, account: Identity) {
  if (!validPaths([...staged, ...uses.map(use => `inputs/${use.as}`)])) {
    throw new TrainingError('A file and an earlier result would both be placed at the same path below inputs/. Rename the file or change "as".', 'TRIAL_INVALID')
  }
  return uses.map(({ id, version, run, path, as }, index) => {
    const value = record.work.versions.find(({ trial }) => trial.id === id && trial.version === version)
    const source = value && attempts(value).find(row => row.start.run === run)
    const files = source && 'result' in source.outcome ? source.outcome.result.files.filter(file => covers(path, file.path)) : []
    if (!source || !files.length) {
      throw new TrainingError(`uses[${index}] names no saved result of this conversation. Read the earlier trial and copy a path from its files.`, 'TRIAL_INVALID')
    }
    if (!sameSite(record, source.start, account)) {
      throw new TrainingError(`uses[${index}] was saved in another Eidolon Infra workspace. Reconnect to it or produce the result again.`, 'TRIAL_NOT_READY')
    }
    return { run, path, as, files }
  })
}

/** @param record - current conversation. @param start - an attempt. @param account - connected site. @returns whether this login can read what the attempt saved. */
export function sameSite(record: TrainingRecord, { authorization: { site, workspace, sessionId } }: TrialStart, account: Identity): boolean {
  return site === account.site && workspace === account.workspace && sessionId === record.sessionId
}

/** Unfinished attempts of the same program on the same inputs, newest first. Only the time and the size of the worker may differ. An upgraded plugin starts over. */
function unfinishedAttempts(record: TrainingRecord, trial: RunnableTrial, digests: readonly string[], implementation: string): string[] {
  const work = ({ program }: SavedTrial) => ({ ...program, seconds: 0, gpus: 0, cpus: undefined, memoryGiB: undefined })
  const rows = record.work.versions.filter(value => value.trial.id === trial.id)
    .flatMap(value => attempts(value).map(row => ({ ...row, trial: value.trial }))).reverse()
  const end = rows.findIndex(row => row.outcome.status === 'done' || !isDeepStrictEqual(work(row.trial), work(trial))
    || !isDeepStrictEqual(row.start.digests, digests) || row.start.implementation !== implementation)
  // An attempt that ended before the program ran left no checkpoint.
  return rows.slice(0, end < 0 ? undefined : end)
    .filter(({ outcome }) => !outcome.failure || !['interrupted', 'setup', 'denied'].includes(outcome.failure.reason)).map(row => row.start.run)
}

/** A retry repeats the same files on the same site. A new plugin version or other worker sizes only need a new card. */
function checkRetry(record: TrainingRecord, { id }: SavedTrial, retryOf: string, inputs: readonly InputFile[], account: Identity): void {
  const prior = record.work.latest.get(id)?.start
  if (prior?.run !== retryOf) outdated()
  if (!sameSite(record, prior, account)) {
    throw new TrainingError(`"${id}" ran in another Eidolon Infra workspace. Reconnect to it, or use start with a new id to run the files here.`, 'TRIAL_OUTDATED')
  }
  const changed = inputs.filter(({ digest }, index) => digest !== prior.digests[index]).map(({ file }) => approvalQuote(file))
  if (changed.length) {
    throw new TrainingError(`These files changed since "${id}" last ran: ${changed.join(', ')}. Use start with the same id to run the new files.`, 'TRIAL_OUTDATED')
  }
}

function implementationDigest(): string {
  try {
    return sha256(IMPLEMENTATION.map(file => sha256(readFileSync(join(SCRIPTS, file)))).join(''))
  } catch (cause) {
    throw new TrainingError('The launcher is incomplete. Check the installed plugin.', 'INFRA_FAILED', { cause })
  }
}

/** An order as it is shown on the card and sent after the approval. */
export interface PreparedOrder {
  readonly submission: Omit<TrialStart, 'authorization'>
  /** Exact content of the order file. */
  readonly order: string
  readonly inputs: ReturnType<typeof inputFiles>
  /** Interrupted attempts whose checkpoints the program can continue from, newest first. */
  readonly checkpointsOf: readonly string[]
  /** Earlier approval that covers this order without another card. */
  readonly repair: RepairGrant | undefined
}

/**
 * @param record - conversation that owns the trial.
 * @param trial - version to run.
 * @param settings - limits and worker sizes.
 * @param account - connected site and login.
 * @param run - new attempt.
 * @param repairs - earlier approvals, unless automatic compute makes them unnecessary.
 * @param retryOf - failed attempt that is repeated with the same files.
 * @returns the exact order. Preparing the same request again gives the same bytes.
 * @throws {TrainingError} when a limit, file or earlier result does not allow it.
 */
export function prepareOrder(
  record: TrainingRecord, trial: RunnableTrial, settings: RunSettings, account: Identity, run: string, repairs?: Repairs, retryOf?: string,
): PreparedOrder {
  const spec = trial.program
  const { maxSeconds, maxGpus, maxCpus, maxMemoryMiB } = settings
  if (spec.seconds > maxSeconds || spec.gpus > maxGpus || (spec.cpus ?? 0) > maxCpus || (spec.memoryGiB ?? 0) * 1024 > maxMemoryMiB) {
    throw new TrainingError(`Request at most ${maxSeconds} seconds, ${maxGpus} GPUs, ${maxCpus} CPU cores and ${Math.floor(maxMemoryMiB / 1024)} GiB of memory for this workspace.`, 'TRIAL_INVALID')
  }
  const inputs = inputFiles(record, trial, settings)
  const digests = inputs.map(file => file.digest)
  const implementation = implementationDigest()
  const local = binding(record, trial, run, digests, implementation)
  const { gpus, seconds } = spec
  const cpu = spec.cpus ?? (gpus ? settings.gpuCores * gpus : settings.cpuCores)
  const memory = spec.memoryGiB ? spec.memoryGiB * 1024 : gpus ? settings.gpuMemoryMiB * gpus : settings.cpuMemoryMiB
  if (retryOf) checkRetry(record, trial, retryOf, inputs, account)
  const repair = repairs?.covering(record, trial, inputs, account, implementation)
  const checkpointsOf = unfinishedAttempts(record, trial, digests, implementation)
  const environment = gpus ? settings.gpuPackages : settings.cpuPackages
  const covered = trial.purpose === 'try'
    ? 'The user approved further tries of this result. Only typed inputs and repairs after a failure may differ. The limits, network access, earlier results and login are unchanged.'
    : 'The last run failed, never started or left out the measure of the objective, and the approved data files, limits, network access, earlier results and login are unchanged.'
  const order = JSON.stringify({
    app: `eidolon-${run}`, run, local, implementation, identity: account, volume: record.volume,
    seconds, cpu, memory, python: PYTHON, gpus,
    files: inputs.map(({ file, digest, bytes }) => ({ file, digest, content: bytes.toString('base64') })),
    inlineBytes: INLINE_BYTES, spec, uses: earlierResults(record, trial, account), checkpointsOf,
    controlCpu: settings.cpuCores, controlMemory: settings.cpuMemoryMiB,
    logLimit: settings.maxLogBytes, artifactLimit: settings.maxArtifactBytes, receiptLimit: settings.maxViewBytes, mediaLimit: settings.maxMediaBytes,
    environment, added: addedPackages(environment, spec.packages), buildSeconds: settings.buildSeconds,
    ...!gpus && settings.cpuPackageIndex && { packageIndex: settings.cpuPackageIndex },
    // The published record pins this file by its digest, so the reason for a run without a card stays verifiable.
    ...repair && { approval: { call: repair.approval, after: repair.run, left: repair.left - 1, reason: `No new confirmation. ${covered}` } },
    ...spec.network && settings.modelHub !== undefined && { modelHub: settings.modelHub },
  })
  if (Buffer.byteLength(order) > orderLimit(settings)) {
    throw new TrainingError('The order exceeds the recovery size limit. Send fewer or smaller files.', 'TRIAL_INVALID')
  }
  return {
    submission: {
      kind: 'start', id: trial.id, version: trial.version, run, local, implementation, orderHash: sha256(order), digests, seconds, cpu, memory, ...retryOf && { retryOf },
    },
    order, inputs, checkpointsOf, repair,
  }
}

/** @param settings - limits of this Host. @returns most bytes of one order file, with its files encoded as text. */
export function orderLimit({ maxInputBytes, maxViewBytes }: RunSettings): number { return maxInputBytes * 2 + maxViewBytes }
