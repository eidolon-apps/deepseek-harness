/** One conversation with its record, its runs and a scripted site, without tools or a model. */

import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach } from 'vitest'
import { readyTrial, type SavedTrial, saveTrial } from '../../src/train/history.ts'
import type { RunSettings } from '../../src/train/order.ts'
import { trialId } from '../../src/train/program.ts'
import { Results } from '../../src/train/results.ts'
import { Runs } from '../../src/train/runs.ts'
import { trialsOf } from '../../src/train/trials.ts'
import { openRecord, playgroundHost } from '../playground-host.ts'
import { Jobs } from './jobs.ts'
import { Site, type Script } from './site.ts'

type ProgramSpec = NonNullable<SavedTrial['program']>

export const sessionId = brandString<SessionId>('session-one')

/** Folders and context of the current test. A test that restarts the Host replaces `ctx`. */
export const world = {} as { ctx: Context; root: string; folder: string }
beforeEach(() => {
  world.ctx = new Context()
  world.root = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-trials-')))
  world.folder = join(world.root, 'work')
  mkdirSync(world.folder)
  writeFileSync(join(world.folder, 'main.py'), 'print("first")')
})
afterEach(async () => {
  await world.ctx.fiber.dispose()
  rmSync(world.root, { recursive: true, force: true })
})

/** Dispose the running Host. The next laboratory opens the same files. */
export async function shutDown() {
  await world.ctx.fiber.dispose()
  world.ctx = new Context()
}

/** @param limits - settings that differ from the usual ones. @returns a record, the module that runs its trials and the scripted site. */
export async function laboratory(limits: Partial<RunSettings> = {}) {
  const { ctx, root } = world
  const storage = await playgroundHost(ctx, root)
  const { store, registry, workspaceId } = storage
  registry.owners.set(sessionId, workspaceId)
  const settings = {
    home: join(root, 'orders'), cpuCores: 1, cpuMemoryMiB: 1024, gpuCores: 2, gpuMemoryMiB: 4096, maxSeconds: 7200, maxGpus: 1, maxCpus: 8, maxMemoryMiB: 16384,
    maxInputBytes: 4096, maxArtifactBytes: 1000, maxLogBytes: 8192, maxViewBytes: 65536, maxFetchBytes: 4096, maxMediaBytes: 4096, repairs: 3, tries: 2,
    cpuPackages: ['numpy==2.2.6'], gpuPackages: ['numpy==2.2.6', 'torch==2.9.1'], cpuPackageIndex: 'https://packages.invalid/cpu', buildSeconds: 120, reconnectSeconds: 0,
    modelHub: 'https://models.invalid', ...limits,
  }
  const site = new Site()
  const jobs = new Jobs()
  const results = new Results(site.infra, settings)
  const runs = new Runs(site.infra, jobs, settings, results)
  /** @returns the run module of a restarted Host or of one with other settings. It knows only what was recorded. */
  const restarted = (other: Partial<RunSettings> = {}, registry = jobs) => new Runs(site.infra, registry, { ...settings, ...other }, results)
  /** The published record, read again. */
  const record = () => openRecord(store, workspaceId, sessionId, world.folder)
  const latest = (id: string) => record().work.latest.get(id)
  /** Every row of the trial list. */
  const trials = (observer = runs) => {
    const current = record()
    return trialsOf(current.work, observer.observer(current))
  }
  /** Files and purpose of the next trial. */
  const inputs: { files: string[]; try?: string | undefined } = { files: ['main.py'] }
  const base: ProgramSpec = { entry: 'main.py', outputs: ['metrics.json'], seconds: 60, gpus: 0 }

  /** Save a trial and submit it as an approved tool call does. `meanwhile` happens while the card is open. No card means that none was needed. */
  async function launch(id: string, spec: Partial<ProgramSpec> = {}, retry = false, runner = runs, meanwhile: () => void | Promise<void> = () => {}) {
    const target = record()
    const entry = retry ? undefined : saveTrial(target.work, {
      id, title: 'Trial ' + id, hypothesis: 'Does it help?', files: [...inputs.files], program: { ...base, ...spec },
      ...inputs.try && { purpose: 'try', basedOn: { id: trialId.parse(inputs.try), version: 1 } },
    }, true)
    if (entry) target.append(entry)
    await target.commit()
    const { trial: { version }, start } = target.work.latest.get(id)!
    const retryOf = retry ? start!.run : undefined
    const trial = readyTrial(target.work, id, version, retryOf)
    const exec = { token: Symbol() as ToolExecution['token'], signal: new AbortController().signal, callId: brandString<ToolExecution['callId']>(randomUUID()) } as ToolExecution
    const card = await runner.forApproval(target, trial, exec, retryOf)
    await meanwhile()
    await runner.start(record(), trial, await runner.destination(exec.signal), exec, {})
    return card!
  }

  /** Submit and wait for the end. */
  async function run(id: string, script: Script, spec?: Partial<ProgramSpec>, retry?: boolean) {
    site.script = script
    const card = await launch(id, spec, retry)
    const outcome = await jobs.outcomes.at(-1)!
    return { card, outcome, told: outcome.result === undefined ? undefined : JSON.parse(outcome.result), value: latest(id)! }
  }
  return { ctx, folder: world.folder, ...storage, settings, site, jobs, results, runs, restarted, record, latest, trials, inputs, launch, run }
}
