/** Session access, project privacy and lifecycle of the read-only training workspace. */

import { randomUUID } from 'node:crypto'
import { cpSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { remoteMethods, type PeerScope, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { amend, type Brief } from '../src/train/brief.ts'
import { ArtifactLocations } from '../src/train/artifacts.ts'
import * as training from '../src/train/index.ts'
import { writeBrief, type BriefChange } from '../src/train/operations.ts'
import { revisePlan } from '../src/train/plan.ts'
import { Project, RECORD_FOLDER, type RunResult } from '../src/train/record.ts'
import { Runs } from '../src/train/runs.ts'
import { localBinding } from '../src/train/self-test.ts'
import { divide } from '../src/train/split.ts'
import { readTable } from '../src/train/table.ts'
import { projectHost } from './project-host.ts'
import { Jobs } from './support/jobs.ts'
import { ScriptedInfra } from './support/scripted-infra.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    'training-viewer': { readonly kind: 'training-viewer' }
  }
}

const sessionId = SessionId('training-owner')
let ctx: Context
let folder: string
let record: string

beforeEach(() => {
  ctx = new Context()
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-training-view-')))
  record = join(folder, RECORD_FOLDER, 'project.jsonl')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await ctx.fiber.dispose()
  rmSync(folder, { recursive: true, force: true })
})

async function loadTraining() {
  const register = vi.fn<(tool: ToolDefinition) => void>()
  const python = vi.fn()
  const start = vi.fn()
  ctx.provide('eidolonInfra', { python, available: () => true })
  ctx.provide('jobs', { start })
  ctx.provide('workingDirectory', { get: () => folder })
  ctx.provide('skills', { register: vi.fn() })
  ctx.provide('tools', { register })
  ctx.provide('systemPrompt', { section: vi.fn(), context: vi.fn(), getSectionOrder: () => 0, getContextOrder: () => 0 })
  const plugin = ctx.plugin(training, { home: join(folder, 'orders') })
  await plugin.await()
  return { plugin, register, python, start }
}

it.each([false, true])('waits for registration before publishing remote readers, disposal during load: %s', async dispose => {
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  ctx.provide('remoteAccess', { allows: () => true })
  const gate = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<Context>()
  const register = ArtifactLocations.register
  vi.spyOn(ArtifactLocations, 'register').mockImplementationOnce(async scope => {
    const result = await register(scope)
    entered.resolve(scope)
    await gate.promise
    return result
  })
  const activating = loadTraining()
  const scope = await entered.promise
  expect(ctx.get('eidolonBoard')).toBeUndefined()
  expect(ctx.get('eidolonTraining')).toBeUndefined()
  const release = dispose ? scope.fiber.dispose() : scope.fiber.await()
  gate.resolve()
  await activating
  await release
  expect(Boolean(ctx.get('eidolonBoard'))).toBe(!dispose)
  expect(Boolean(ctx.get('eidolonTraining'))).toBe(!dispose)
})

async function host() {
  await ctx.plugin(Connection).await()
  const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  const caller = (peer: PeerScope = owner) => {
    const invocation: RemoteInvocation = {
      service: 'eidolonTraining', request: { namespace: 'eidolonTraining', method: 'snapshot', args: {} },
      peer, signal: peer.signal, uplink: () => { throw new Error('A snapshot never opens an uplink') },
    }
    return ctx.extend({ invocation }).eidolonTraining
  }
  const get = vi.fn((id: SessionId) => id === sessionId ? { id } : undefined)
  const allows = vi.fn(() => true)
  const projection = {
    values: { workingDirectory: folder, workingDirectoryHost: null },
    asOfSeq: 2, meta: { workingDirectory: { seq: 2 }, workingDirectoryHost: { seq: 2 } },
  }
  const getProjections = vi.fn(() => projection)
  const getProjectionsFromCache = vi.fn(() => projection)
  const stat = vi.fn(async (id: SessionId) => id === sessionId ? { header: { id }, eventCount: 3 } : undefined)
  ctx.provide('sessions', { get })
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  Object.assign(ctx.sessionProjections, { getProjections, getProjectionsFromCache })
  ctx.provide('sessionPersistence', { stat })
  ctx.provide('remoteAccess', { allows })
  const plugin = await loadTraining()
  const read = (runId?: string) => caller().snapshot({
    sessionId, ...runId === undefined ? {} : { runId, projectId: Project.read(folder)!.viewId },
  }, owner.signal)
  return { ...plugin, owner, caller, read, get, allows, stat, projection, getProjections, getProjectionsFromCache }
}

function brief(version = 1): Brief {
  const digest = 'f'.repeat(64)
  return {
    version, standardVersion: version,
    draft: amend(undefined, {
      goal: 'Give a yes/no answer for 10 cases', data: '/private/source.csv', input: ['private-input'], answer: 'private-answer',
      main: { metric: 'miss', of: 'private-label' },
      limits: [{ metric: 'miss', of: 'private-label', max: 5, chosen_by: 'user' }],
      minutes: 5, method: { summary: 'Model A/1', code: 'private-code', gpus: 1, memory_gib: 16, params: { token: 'private-token' } },
      rules: ['private-rule'],
    }),
    facts: {
      file: digest, digests: { train: digest, test: digest, dev: digest }, train: 70, dev: 10, test: 20,
      filtered: 0, empty: 0, longest: 100, classes: { 'private-label': 20, '0': 20, a: 60 },
    },
  }
}

function history() {
  const project = Project.open(folder)
  project.append({ kind: 'brief', brief: brief() })
  project.append({ kind: 'baseline', baseline: { kind: 'constant', answer: 'private-answer' } })
  const run = { kind: 'run', version: 1, minutes: 5, gpus: 1, memory_gib: 16 } as const
  const result: RunResult['acceptance'] = {
    rows: 20, verdict: 'missed', main: { name: 'miss.private-label', value: 0, errors: 0, of: 10 },
    limits: [
      { name: 'miss.private-label', value: 0, errors: 0, of: 10, max: 5, verdict: 'unclear', needed: 52 },
      { name: 'miss.private-label-2', value: 0, errors: 0, of: 10, max: 5, verdict: 'unclear', needed: 52 },
      { name: 'manual', value: 35, errors: 7, of: 20, max: 20, verdict: 'missed' },
    ],
  }
  project.append({ ...run, id: 'run-1' })
  project.append({
    kind: 'end', id: 'run-1', status: 'done', seconds: 44,
    result: {
      acceptance: result, acceptance_use: 2, self_test: { ...result, rows: 10 },
      baseline_on_acceptance: { ...result, verdict: 'missed', main: { ...result.main, value: 10, errors: 1 } },
      model: { volume: 'private-volume', path: '/private/model' },
    },
  })
  project.append({ ...run, id: 'run-2' })
  project.append({ kind: 'end', id: 'run-2', status: 'failed', error: 'private-error' })
  project.append({ ...run, id: 'run-3' })
  project.append({ kind: 'end', id: 'run-3', status: 'stopped', seconds: 0 })
  project.append({ kind: 'brief', brief: brief(2) })
  project.append({ ...run, id: 'run-4', version: 2 })
  project.append({ kind: 'submitted', id: 'run-4' })
}

it('keeps the CLI training tools available without Remote services', async () => {
  const { register } = await loadTraining()
  expect(register.mock.calls.map(([tool]) => tool.name)).toEqual([
    'train_review', 'train_verify', 'train_deliver',
    'train_inspect', 'train_brief', 'train_baseline', 'train_run', 'train_status', 'train_errors', 'train_stop', 'train_plan', 'train_report',
  ])
  expect(ctx.get('eidolonTraining')).toBeUndefined()
})

it('opens a plan without a classifier and binds it to the Session directory without reading sources', async () => {
  const { caller, owner, read, allows, python, start } = await host()
  const project = Project.open(folder)
  project.append(revisePlan(project.work, {
    revision: 0, goal: 'Compare recordings', selectedIds: ['timing'],
    items: [{
      id: 'timing', title: 'Timing', question: 'How long?', unit: 'event', criteria: 'Measure after onset',
      deliverable: 'baseline', files: ['private/missing.wav'], model: 'trigger v2', missing: ['timestamps'],
    }],
  }))
  const input = { sessionId, projectId: project.viewId }
  const snapshot = await caller().snapshot(input, owner.signal)
  expect(snapshot).toMatchObject({
    state: 'empty', plan: { projectId: input.projectId, revision: 1, items: [{ id: 'timing', files: ['missing.wav'], status: 'blocked' }] },
  })
  expect(JSON.stringify(snapshot)).not.toContain('private')
  expect(await caller().snapshot({ ...input, version: 1 }, owner.signal)).toEqual({ state: 'mismatch' })
  project.append({ kind: 'brief', brief: brief() })
  expect(await read()).toMatchObject({ state: 'ready', project: { version: 1 }, plan: { revision: 1 } })
  allows.mockReturnValue(false)
  expect(await read()).toEqual({ state: 'forbidden' })
  expect(start).not.toHaveBeenCalled()
  expect(python).not.toHaveBeenCalled()
})

it('declares the Session resource and refuses unbound, shared, or denied calls before looking up a Session', async () => {
  const { caller, get, stat, allows, owner, read } = await host()
  const markers = [...remoteMethods(ctx.eidolonTraining)]
  expect(markers.map(marker => marker.method).sort()).toEqual(['followProjects', 'history', 'legacyProject', 'manageProject', 'projects', 'reviewExamples', 'selfTestErrors', 'snapshot'])
  for (const marker of markers) expect(marker.resources?.session?.({ sessionId })).toBe(sessionId)
  const guest = ctx.connection.createPeer({ principal: { kind: 'training-viewer' } })
  expect(await ctx.eidolonTraining.snapshot({ sessionId }, owner.signal)).toEqual({ state: 'forbidden' })
  expect(await caller(guest).snapshot({ sessionId }, guest.signal)).toEqual({ state: 'forbidden' })
  allows.mockReturnValue(false)
  expect(await read()).toEqual({ state: 'forbidden' })
  expect(allows).toHaveBeenCalledWith({ kind: 'session', id: sessionId })
  expect(get).not.toHaveBeenCalled()
  expect(stat).not.toHaveBeenCalled()
})

it('uses only the Host projection and never creates a project when the Session folder has none', async () => {
  const { caller, owner, read, getProjections, plugin } = await host()
  const input = { sessionId, cwd: '/private/other-folder' }
  expect(await caller().snapshot(input, owner.signal)).toEqual({ state: 'empty' })
  expect(getProjections).toHaveBeenCalledWith({ id: sessionId }, ['workingDirectory', 'workingDirectoryHost'])
  expect(readdirSync(folder)).toEqual([])
  Project.open(folder)
  expect(await read()).toEqual({ state: 'empty' })
  await plugin.dispose()
  expect(ctx.get('eidolonTraining')).toBeUndefined()
})

it('refuses unverified, non-local and aborted Session reads without opening a project', async () => {
  const { caller, read, owner, getProjections } = await host()
  const open = vi.spyOn(Project, 'read')
  expect(await caller().snapshot({ sessionId: SessionId('absent') }, owner.signal)).toEqual({ state: 'unavailable' })
  expect(await caller().snapshot({ sessionId }, AbortSignal.abort())).toEqual({ state: 'unavailable' })
  getProjections.mockImplementationOnce(() => { throw new Error('/private/session') })
  expect(await read()).toEqual({ state: 'unavailable' })
  ctx.sessionProjections.getProjections = vi.fn().mockReturnValue({ values: { workingDirectory: folder, workingDirectoryHost: { id: 'remote' } } })
  expect(await read()).toEqual({ state: 'unavailable' })
  expect(open).not.toHaveBeenCalled()
})

it('reads stored Sessions only from a matching projection at the current event count', async () => {
  const { read, get, stat, projection, getProjectionsFromCache } = await host()
  get.mockReturnValue(undefined)
  expect(await read()).toEqual({ state: 'empty' })
  expect(getProjectionsFromCache).toHaveBeenCalledWith({ id: sessionId }, ['workingDirectory', 'workingDirectoryHost'])
  projection.meta.workingDirectory.seq = 1
  expect(await read()).toEqual({ state: 'unavailable' })
  stat.mockResolvedValueOnce({ header: { id: SessionId('other') }, eventCount: 3 })
  expect(await read()).toEqual({ state: 'unavailable' })
  expect(getProjectionsFromCache).toHaveBeenCalledTimes(2)
})

it('returns the latest brief before any run without reading data or code', async () => {
  const { read } = await host()
  Project.open(folder).append({ kind: 'brief', brief: brief() })
  expect(await read()).toEqual({
    state: 'ready', runs: [], project: {
      id: Project.read(folder)!.viewId, latestVersion: 1,
      version: 1, standardVersion: 1, versions: [1], goal: 'Give a yes/no answer for 10 cases', method: 'Model A/1',
      minutes: 5, gpus: 1, memoryGiB: 16, train: 70, dev: 10, test: 20,
    },
  })
})

it('reads progress and aggregate history without starting, resuming, following or mutating a run', async () => {
  const { read, start, python } = await host()
  history()
  const before = readFileSync(record)
  const progress = vi.spyOn(Runs.prototype, 'progress').mockReturnValue({ stage: 'training', seconds: 12, line: 'private-log' })
  const resume = vi.spyOn(Runs.prototype, 'resume')
  const open = vi.spyOn(Project, 'open')
  const snapshot = await read()
  expect(snapshot).toMatchObject({
    state: 'ready', project: { version: 2, versions: [2, 1] },
    runs: [
      { id: 'run-4', status: 'active' }, { id: 'run-3', status: 'stopped', seconds: 0 },
      { id: 'run-2', status: 'failed' }, { id: 'run-1', status: 'done', seconds: 44 },
    ],
    selected: { id: 'run-4', status: 'active', stage: 'training', seconds: 12 },
  })
  expect(progress).toHaveBeenCalledTimes(1)
  const selected = await read('run-1')
  expect(selected).toMatchObject({
    project: { version: 1, latestVersion: 2, versions: [2, 1] },
    selected: {
      id: 'run-1', version: 1, status: 'done', seconds: 44, acceptanceUse: 2,
      acceptance: {
        rows: 20, metric: 'miss', verdict: 'missed', value: 0, of: 10, errors: 0,
        limits: [
          { isMain: true, metric: 'miss', value: 0, max: 5, verdict: 'unclear' },
          { isMain: false, metric: 'miss', value: 0, max: 5, verdict: 'unclear' },
          { isMain: false, metric: 'manual', value: 35, max: 20, verdict: 'missed' },
        ],
      },
      selfTest: { rows: 10 }, baseline: { metric: 'miss', verdict: 'missed', value: 10 },
    },
  })
  const failed = await read('run-2')
  expect(failed).toMatchObject({ selected: { status: 'failed' } })
  expect(JSON.stringify([snapshot, selected, failed])).not.toContain('private')
  expect(await read('not-here')).not.toHaveProperty('selected')
  progress.mockReturnValue({ stage: 'private-stage', line: 'private-output' })
  const unknown = await read()
  expect(JSON.stringify(unknown)).not.toContain('private')
  progress.mockReturnValue(undefined)
  expect(await read()).toMatchObject({ selected: { id: 'run-4', status: 'pending' } })
  expect(open).not.toHaveBeenCalled()
  expect(resume).not.toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
  expect(python).not.toHaveBeenCalled()
  expect(readFileSync(record)).toEqual(before)
})

it('distinguishes a removed Session folder from an existing empty folder', async () => {
  const { read } = await host()
  rmSync(folder, { recursive: true })
  expect(await read()).toEqual({ state: 'unavailable' })
})

it('opens the requested version only and refuses mismatches, duplicate runs, and a copied or recreated project', async () => {
  const { caller, owner, read, projection } = await host()
  history()
  const project = Project.read(folder)!
  const target = { sessionId, projectId: project.viewId, version: 1 }
  expect(target.projectId).toMatch(/^[0-9a-f]{64}$/u)
  const snapshot = (input: Parameters<training.EidolonTraining['snapshot']>[0]) => caller().snapshot(input, owner.signal)
  expect(await snapshot(target)).toMatchObject({
    state: 'ready', project: { id: target.projectId, version: 1, latestVersion: 2 }, selected: { id: 'run-3', version: 1 },
  })
  expect(await snapshot({ sessionId, runId: 'run-1' })).toEqual({ state: 'mismatch' })
  expect(await snapshot({ ...target, runId: 'run-4' })).toEqual({ state: 'mismatch' })
  expect(await snapshot({ ...target, version: 3 })).toEqual({ state: 'mismatch' })
  project.append({ kind: 'brief', brief: brief(3) })
  const third = await snapshot({ ...target, version: 3 })
  expect(third).toMatchObject({ state: 'ready', project: { version: 3, latestVersion: 3 } })
  expect(third).not.toHaveProperty('selected')

  const copy = join(folder, 'copy')
  cpSync(join(folder, RECORD_FOLDER), join(copy, RECORD_FOLDER), { recursive: true })
  projection.values.workingDirectory = copy
  expect(await snapshot({ ...target, runId: 'run-1' })).toEqual({ state: 'mismatch' })
  expect(await read()).toMatchObject({ state: 'ready', project: { id: Project.read(copy)!.viewId } })
  projection.values.workingDirectory = folder
  project.append({ kind: 'run', id: 'run-1', version: 1, minutes: 2, gpus: 0, memory_gib: 4 })
  expect(await snapshot(target)).toEqual({ state: 'unavailable' })
  rmSync(record)
  expect(await snapshot(target)).toEqual({ state: 'mismatch' })
  history()
  expect(await snapshot({ ...target, runId: 'run-1' })).toEqual({ state: 'mismatch' })
})

const change: BriefChange = {
  goal: 'Route cases', data: 'cases.csv', input: ['text'], answer: 'answer', split_by_time: 'time',
  main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 20, chosen_by: 'user' }],
  method: { summary: 'Small classifier', code: 'method', gpus: 0 }, minutes: 3,
}

function cases() {
  const rows = Array.from({ length: 100 }, (_, i) => {
    const id = i + 1
    const day = new Date(Date.UTC(2026, 0, id)).toISOString().slice(0, 10)
    const input = id > 85 ? 'acceptance-private' : 'case'
    return [input + String(id), id % 2 === 0 ? 'a' : 'b', day, 'private-other-column'].join(',')
  })
  writeFileSync(join(folder, 'cases.csv'), ['text,answer,time,other', ...rows].join('\n'))
  mkdirSync(join(folder, 'method'))
  for (const name of ['train.py', 'predict.py']) writeFileSync(join(folder, 'method', name), '# offline fixture\n')
  writeFileSync(join(folder, 'method', 'requirements.txt'), 'scikit-learn==1.10.0\n')
}

/** Complete a run using the existing in-process fake, without starting the launcher. */
async function completed() {
  cases()
  const home = join(folder, 'orders')
  const jobs = new Jobs()
  const infra = new ScriptedInfra()
  infra.oracle = input => input === 'case85' ? 'x'.repeat(2100) : 'wrong'
  const runs = new Runs(infra, jobs, { home, cpuCores: 2, cpuMemoryMiB: 4096, gpuCores: 4, gpuMemoryMiB: 24576 })
  writeBrief(folder, change)
  const project = Project.read(folder)!
  runs.start(project, 1, {}, infra.identity)
  await expect(jobs.outcomes[0]).resolves.toMatchObject({ status: 'completed' })
  const input = { sessionId, projectId: project.viewId, version: 1, runId: 'run-1', offset: 0 }
  const prefix = join(home, project.id, input.runId)
  return { input, project, order: prefix + '.json', result: prefix + '.result.json', table: join(folder, 'cases.csv') }
}

it('puts only a scoped destination in presentation metadata and leaves model text and nested values unchanged', async () => {
  const { register } = await loadTraining()
  const tools = new Map(register.mock.calls.map(([tool]) => [tool.name, tool]))
  async function invoke(name: string, args: object, nested = false) {
    const tool = tools.get(name)!
    const exec = { agent: { id: 'offline' }, callId: 'call', rootCallId: nested ? 'root' : 'call' } as unknown as ToolRunContext
    const value = await tool.execute(args, exec) as JsonValue
    return { value, message: tool.output.render(args, value), meta: tool.output.presentationMeta?.(args, value) }
  }
  expect((await invoke('train_status', {})).meta).toBeNull()
  const { input } = await completed()
  const { projectId, runId } = input
  const runTarget = { eidolonTraining: { projectId, runId, version: 1 } }
  const updated = await invoke('train_brief', { minutes: 4 })
  const briefTarget = { eidolonTraining: { projectId, version: 2 } }
  expect(updated.meta).toEqual(briefTarget)
  expect((await invoke('train_baseline', { kind: 'constant', answer: 'a' })).meta).toEqual(briefTarget)
  expect((await invoke('train_inspect', { file: 'cases.csv' })).meta).toEqual(briefTarget)
  expect((await invoke('train_errors', { run: runId })).meta).toEqual(runTarget)
  const summary = await invoke('train_status', { run: runId })
  const nested = await invoke('train_status', { run: runId }, true)
  expect(summary.meta).toEqual(runTarget)
  expect(nested.meta).toBeNull()
  expect(summary.message).toEqual([{ type: 'text', text: JSON.stringify(nested.value) }])
  expect(JSON.stringify([nested, summary.message, updated.message])).not.toContain(projectId)
})

it('reads only a transient self-test page for one exact completed run, with no hidden columns or acceptance data', async () => {
  const { caller, owner, read, start, python } = await host()
  const { input } = await completed()
  writeBrief(folder, { minutes: 4 })
  const before = readFileSync(record)
  const reader = vi.spyOn(Runs.prototype, 'selfTest')
  expect(await read('run-1')).toMatchObject({ selected: { selfTest: { errors: 15 } } })
  expect(reader).not.toHaveBeenCalled()
  const page = (offset: number) => caller().selfTestErrors({ ...input, offset }, owner.signal)
  const first = await page(0)
  const last = await page(10)
  if (first.state !== 'ready' || last.state !== 'ready') throw new Error(JSON.stringify([first, last]))
  expect(first).toMatchObject({ offset: 0, total: 15 })
  expect(last).toMatchObject({ offset: 10, total: 15 })
  expect(first.rows).toHaveLength(10)
  expect(last.rows).toHaveLength(5)
  expect(first.rows[0]).toMatchInlineSnapshot(`
    {
      "confidence": 0.95,
      "input": "case71",
      "model": "wrong",
      "right": "b",
      "row": 71,
    }
  `)
  expect([...first.rows, ...last.rows].map(item => item.row)).toEqual(Array.from({ length: 15 }, (_, i) => i + 71))
  expect(last.rows.at(-1)?.model).toBe('x'.repeat(2000) + '…')
  expect(JSON.stringify([first, last])).not.toMatch(/private|cases\.csv|other_columns|epoch|model_path/u)
  expect(await page(15)).toEqual({ state: 'mismatch' })
  expect(readFileSync(record)).toEqual(before)
  expect(start).not.toHaveBeenCalled()
  expect(python).not.toHaveBeenCalled()
})

it('requires owner and Session access, a local directory, exact run and version, and a valid offset before reading rows', async () => {
  const { owner, caller, allows, projection } = await host()
  history()
  const input = { sessionId, projectId: Project.read(folder)!.viewId, runId: 'run-1', version: 1, offset: 0 }
  const reader = vi.spyOn(Runs.prototype, 'selfTest')
  const page = (args = input) => caller().selfTestErrors(args, owner.signal)
  const guest = ctx.connection.createPeer({ principal: { kind: 'training-viewer' } })
  expect(await caller(guest).selfTestErrors(input, guest.signal)).toEqual({ state: 'forbidden' })
  allows.mockReturnValueOnce(false)
  expect(await page()).toEqual({ state: 'forbidden' })
  expect(await caller().selfTestErrors(input, AbortSignal.abort())).toEqual({ state: 'unavailable' })
  for (const runId of ['run-2', 'run-3', 'run-4', 'run-99', '../run-1']) {
    expect(await page({ ...input, runId })).toEqual({ state: 'mismatch' })
  }
  for (const offset of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) expect(await page({ ...input, offset })).toEqual({ state: 'mismatch' })
  expect(await page({ ...input, version: 2 })).toEqual({ state: 'mismatch' })
  const other = join(folder, 'copy')
  cpSync(join(folder, RECORD_FOLDER), join(other, RECORD_FOLDER), { recursive: true })
  projection.values.workingDirectory = other
  expect(await page()).toEqual({ state: 'mismatch' })
  expect(reader).not.toHaveBeenCalled()
  expect(await page({ ...input, projectId: Project.read(other)!.viewId })).toEqual({ state: 'unavailable' })
})

it('refuses missing bindings, changed data, and inconsistent results while keeping the summary available', async () => {
  const { caller, owner, read } = await host()
  const { input, order, table, result, project } = await completed()
  const page = () => caller().selfTestErrors(input, owner.signal)
  const original = readFileSync(order, 'utf8')
  const saved = JSON.parse(original) as { local?: string }
  expect(saved.local).toBe(localBinding(project, project.brief!, input.runId))
  delete saved.local
  writeFileSync(order, JSON.stringify(saved))
  expect(await page()).toEqual({ state: 'unavailable' })
  expect(await read()).toMatchObject({ state: 'ready', selected: { status: 'done' } })
  writeFileSync(order, original)
  const outcome = JSON.parse(readFileSync(result, 'utf8')) as { dev: { id: number; output: string }[] }
  const item = outcome.dev[0]!
  item.output = 'b'
  writeFileSync(result, JSON.stringify(outcome))
  expect(await page()).toEqual({ state: 'unavailable' })
  item.output = 'wrong'
  item.id = 99
  writeFileSync(result, JSON.stringify(outcome))
  expect(await page()).toEqual({ state: 'unavailable' })
  item.id = 71
  writeFileSync(result, JSON.stringify(outcome))
  expect(await page()).toMatchObject({ state: 'ready' })
  writeFileSync(table, readFileSync(table, 'utf8').replace('case71', 'changed-private-input'))
  expect(await page()).toEqual({ state: 'unavailable' })
})

it('refuses links, oversized files, and an untrusted replacement table even when its bytes match', async () => {
  const { caller, owner } = await host()
  const { input, order, result, table } = await completed()
  const page = () => caller().selfTestErrors(input, owner.signal)
  for (const path of [order, result, table]) {
    const other = path + '.copy'
    renameSync(path, other)
    symlinkSync(other, path)
    expect(await page()).toEqual({ state: 'unavailable' })
    rmSync(path)
    linkSync(other, path)
    expect(await page()).toEqual({ state: 'unavailable' })
    rmSync(path)
    writeFileSync(path, ' '.repeat(4 * 1024 * 1024 + 1) + readFileSync(other, 'utf8'))
    expect(await page()).toEqual({ state: 'unavailable' })
    renameSync(other, path)
  }
  expect(await page()).toMatchObject({ state: 'ready' })
  cpSync(table, join(folder, 'replacement.csv'))
  const original = readFileSync(record, 'utf8')
  writeFileSync(record, original.replace('cases.csv', 'replacement.csv'))
  expect(await page()).toEqual({ state: 'unavailable' })
  writeFileSync(record, original.replace('cases.csv', '../outside.csv'))
  expect(await page()).toEqual({ state: 'unavailable' })
})

it('refuses oversized records in the workspace and preserves ordinary tool reads', async () => {
  const { read } = await host()
  const project = Project.open(folder)
  project.append({ kind: 'brief', brief: brief() })
  project.append({ kind: 'run', id: 'run-1', version: 1, minutes: 2, gpus: 0, memory_gib: 4 })
  project.append({ kind: 'end', id: 'run-1', status: 'failed', error: 'x'.repeat(4 * 1024 * 1024) })
  expect(await read()).toEqual({ state: 'unavailable' })
  expect(Project.read(folder)?.run().end?.status).toBe('failed')
})

it('returns no record text, path or partial summary for a damaged record', async () => {
  const { read } = await host()
  mkdirSync(join(folder, RECORD_FOLDER))
  writeFileSync(record, 'unfinished-private-entry')
  expect(await read()).toEqual({ state: 'unavailable' })
})

it('refuses records redirected through a linked project directory or file', async () => {
  const { read } = await host()
  const other = join(folder, 'other')
  Project.open(other).append({ kind: 'brief', brief: brief() })
  symlinkSync(join(other, RECORD_FOLDER), join(folder, RECORD_FOLDER), 'dir')
  expect(await read()).toEqual({ state: 'unavailable' })
  rmSync(join(folder, RECORD_FOLDER))
  mkdirSync(join(folder, RECORD_FOLDER))
  symlinkSync(join(other, RECORD_FOLDER, 'project.jsonl'), record, 'file')
  expect(await read()).toEqual({ state: 'unavailable' })
})

it('scopes project reads, membership and updates to the authorized Session and expected Workspace', async () => {
  const { caller, owner, get, allows } = await host()
  const { registry, store, workspaceId, other } = await projectHost(ctx, folder)
  const session = { sessionId }
  const remote = caller()
  const { signal } = owner
  const guest = ctx.connection.createPeer({ principal: { kind: 'training-viewer' } })
  const create = { ...session, workspaceId, action: 'create' as const, title: 'A', operationId: randomUUID() }
  expect(await caller(guest).manageProject(create, signal)).toEqual({ state: 'forbidden' })
  expect(await remote.projects(session, signal)).toEqual({ state: 'unassigned' })
  registry.owners.set(sessionId, workspaceId)
  expect(await remote.manageProject({ ...create, workspaceId: other }, signal)).toEqual({ state: 'mismatch' })
  expect(store.list(workspaceId)).toEqual([])
  const stream = remote.followProjects(session, signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({ state: 'ready', projects: [] })
  const result = await remote.manageProject(create, signal)
  if (result.state !== 'ready' || !result.projectId) throw new Error('missing created project')
  const { projectId } = result
  const target = { ...session, projectId }
  const first = { projectId, title: 'A', revision: 1, linkedSessionIds: [sessionId] }
  expect((await stream.next()).value).toMatchObject({ state: 'ready', projects: [first] })
  expect(await remote.manageProject(create, signal)).toEqual(result)
  const second = SessionId('second')
  registry.owners.set(second, workspaceId)
  get.mockImplementation(id => ({ id }))
  expect(await remote.manageProject({ sessionId: second, workspaceId, projectId, action: 'link', revision: 1 }, signal))
    .toMatchObject({ state: 'ready', projects: [{ linkedSessionIds: [sessionId, second], revision: 2 }] })
  expect((await stream.next()).value).toMatchObject({ projects: [{ revision: 2 }] })
  expect(await remote.manageProject({ ...target, workspaceId, action: 'unlink', revision: 1 }, signal)).toEqual({ state: 'conflict' })
  expect(await remote.manageProject({ ...target, workspaceId, action: 'unlink', revision: 2 }, signal))
    .toMatchObject({ state: 'ready', projects: [{ linkedSessionIds: [second], revision: 3 }] })
  const history = await remote.history(target, signal)
  if (history.state !== 'ready') throw new Error('missing history')
  expect(history.versions).toMatchObject([{ kind: 'created', title: 'A' }])
  expect(await remote.snapshot({ ...target, commitId: history.versions[0]!.commitId }, signal)).toEqual({ state: 'empty' })
  const rows = { ...target, version: 1, runId: 'run-1', offset: 0 }
  expect(await remote.selfTestErrors(rows, signal)).toEqual({ state: 'forbidden' })
  expect(await remote.selfTestErrors({ ...rows, commitId: history.versions[0]!.commitId }, signal)).toEqual({ state: 'forbidden' })
  expect(await remote.snapshot({ ...target, commitId: randomUUID() }, signal)).toEqual({ state: 'mismatch' })
  expect(store.get(projectId)?.revision).toBe(3)
  registry.owners.set(second, other)
  expect(await remote.projects(session, signal)).toMatchObject({ projects: [{ linkedSessionIds: [] }] })
  expect(await remote.history({ sessionId: second, projectId }, signal)).toEqual({ state: 'mismatch' })
  registry.archivedSessionIds.push(sessionId)
  expect(await remote.manageProject({ ...target, workspaceId, action: 'link', revision: 3 }, signal)).toEqual({ state: 'archived' })
  allows.mockReturnValue(false)
  expect(await remote.history(target, signal)).toEqual({ state: 'forbidden' })
  await stream.return?.()
})

it('reveals current training excerpts only to the linked owner while the file and project remain unchanged', async () => {
  const { caller, owner, allows } = await host()
  const { registry, store, workspaceId, other } = await projectHost(ctx, folder)
  registry.owners.set(sessionId, workspaceId)
  const initial = await store.create({ name: 'Review', operationId: randomUUID(), sessionId, workspaceId })
  const { projectId } = initial
  const file = 'samples.csv'
  const path = join(folder, file)
  const content = ['text,answer,prior,time,private', ...Array.from({ length: 40 }, (_, index) =>
    [index < 28 ? 'Row ' + index : 'Held out', 'a', index === 4 ? 'b' : 'a', index + 100, 'Ignored'].join(','))].join('\n')
  writeFileSync(path, content)
  const draft = amend(undefined, {
    goal: 'Review cases', data: file, input: ['text'], answer: 'answer', current: 'prior', split_by_time: 'time',
    teacher: { model: 'fixture', instruction: 'Label', sourceDigest: 'a'.repeat(64), callDigest: 'b'.repeat(64) },
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 2, chosen_by: 'user' }],
  })
  const facts = divide(readTable(path), draft.data, projectId).facts
  const issued = await store.publish({ projectId, sessionId, revision: 1, operationId: randomUUID(), entries: [
    { kind: 'brief', at: new Date().toISOString(), brief: { version: 1, standardVersion: 1, draft, facts } },
  ] })
  const input = { sessionId, projectId, revision: issued.revision, version: 1 }
  const read = (request = input) => caller().reviewExamples(request, owner.signal)
  const examples = await read()
  expect(examples).toMatchObject({ state: 'ready' })
  if (examples.state !== 'ready') throw new Error('Expected linked training examples')
  expect(examples.rows).toHaveLength(3)
  expect(examples.rows[0]).toEqual({ id: 5, input: 'Row 4', answer: 'a', reference: 'b', status: 'disagree' })
  expect(JSON.stringify(examples)).not.toMatch(/Held out|Ignored/u)
  expect(JSON.stringify(await caller().snapshot(input, owner.signal))).not.toContain('Row 4')
  expect(await read({ ...input, version: 2 })).toEqual({ state: 'mismatch' })
  expect(await read({ ...input, revision: 1 })).toEqual({ state: 'mismatch' })
  const guest = ctx.connection.createPeer({ principal: { kind: 'training-viewer' } })
  expect(await caller(guest).reviewExamples(input, guest.signal)).toEqual({ state: 'forbidden' })
  allows.mockReturnValue(false)
  expect(await read()).toEqual({ state: 'forbidden' })
  allows.mockReturnValue(true)
  registry.owners.set(sessionId, other)
  expect(await read()).toEqual({ state: 'mismatch' })
  registry.owners.set(sessionId, workspaceId)
  writeFileSync(path, content.replace(',b,', ',a,'))
  expect(await read()).toEqual({ state: 'unavailable' })
  writeFileSync(path, content)
  const next = await store.link({ projectId, sessionId, revision: input.revision, linked: false })
  expect(await read({ ...input, revision: next.revision })).toEqual({ state: 'forbidden' })
})

it('preserves an explicit C1 link in a Workspace without claiming the directory or opening C1 by default', async () => {
  const { caller, owner } = await host()
  const { registry, store, workspaceId } = await projectHost(ctx, folder)
  registry.owners.set(sessionId, workspaceId)
  history()
  const projectId = Project.read(folder)!.viewId
  expect(await caller().snapshot({ sessionId }, owner.signal)).toEqual({ state: 'empty' })
  expect(await caller().snapshot({ sessionId, projectId }, owner.signal)).toMatchObject({ state: 'ready', project: { id: projectId } })
  expect(store.list(workspaceId)).toEqual([])
})

it('requires an exact reviewed directory, retains the original, and imports decisions only once across competing confirmations', async () => {
  const { caller, owner, projection, allows, start } = await host()
  const { registry, workspaceId, store, other } = await projectHost(ctx, folder)
  registry.owners.set(sessionId, workspaceId)
  const scope = { sessionId, workspaceId }
  const { signal } = owner
  const remote = caller()
  expect(await remote.legacyProject(scope, signal)).toEqual({ state: 'missing' })
  history()
  expect(await remote.legacyProject(scope, signal)).toMatchObject({ state: 'ready', block: 'pending' })
  const sourceProject = Project.read(folder)!
  sourceProject.append({ kind: 'end', id: 'run-4', status: 'stopped' })
  const recordBefore = readFileSync(record)
  const inventory = await remote.legacyProject(scope, signal)
  if (inventory.state !== 'ready') throw new Error('expected the local record')
  expect(inventory).toMatchObject({ briefs: 2, plans: 0, records: 3 })
  expect(inventory.executions).toHaveLength(4)
  expect(JSON.stringify(inventory)).not.toContain('private')
  const request = { ...scope, action: 'import' as const, title: 'Review', source: inventory.source, mode: 'decisions' as const }
  expect(await remote.manageProject({ ...request, workspaceId: other }, signal)).toEqual({ state: 'mismatch' })
  expect(await remote.manageProject({ ...request, source: { ...request.source, digest: '0'.repeat(64) } }, signal))
    .toEqual({ state: 'conflict' })
  expect(store.list(workspaceId)).toHaveLength(0)
  const [first, repeated] = await Promise.all([remote.manageProject(request, signal), remote.manageProject(request, signal)])
  if (first.state !== 'ready' || !first.projectId) throw new Error('missing imported decisions')
  expect(first).toEqual(repeated)
  expect(store.list(workspaceId)).toHaveLength(1)
  expect(readFileSync(record)).toEqual(recordBefore)
  expect(store.legacyFrozen(sourceProject.id)).toBe(true)
  const projectId = first.projectId
  const historyVersions = store.history(projectId)
  expect(historyVersions.map(row => row.kind)).toEqual(['brief', 'baseline', 'brief', 'imported'])
  expect(await remote.snapshot({ sessionId, projectId }, signal)).toMatchObject({ state: 'ready', project: { version: 2 }, runs: [] })
  expect(await remote.snapshot({ sessionId, projectId, commitId: historyVersions[2]!.commitId }, signal))
    .toMatchObject({ state: 'ready', project: { version: 1 } })
  expect(await remote.snapshot({ sessionId, projectId: sourceProject.viewId }, signal)).toMatchObject({ state: 'ready', runs: expect.any(Array) })
  expect(await remote.legacyProject(scope, signal)).toMatchObject({ state: 'ready', imported: projectId })
  const copy = join(folder, 'copy')
  cpSync(join(folder, RECORD_FOLDER), join(copy, RECORD_FOLDER), { recursive: true })
  projection.values.workingDirectory = copy
  expect(await remote.legacyProject(scope, signal)).toMatchObject({ state: 'ready', block: 'diverged' })
  expect(await remote.manageProject(request, signal)).toEqual({ state: 'conflict' })
  projection.values.workingDirectory = folder
  sourceProject.append({ kind: 'brief', brief: brief(3) })
  expect(await remote.legacyProject(scope, signal)).toMatchObject({ block: 'diverged' })
  expect(await remote.manageProject(request, signal)).toEqual({ state: 'conflict' })
  allows.mockReturnValue(false)
  expect(await remote.legacyProject(scope, signal)).toEqual({ state: 'forbidden' })
  expect(start).not.toHaveBeenCalled()
})

it('pins a published standard for an explicit purpose and hides its source after unlinking', async () => {
  const { caller, owner, start, python } = await host()
  const { registry, workspaceId, store } = await projectHost(ctx, folder)
  registry.owners.set(sessionId, workspaceId)
  const scope = { sessionId, workspaceId }
  const { signal } = owner
  const remote = caller()
  const legacy = Project.open(folder)
  legacy.append(revisePlan(legacy.work, {
    revision: 0, goal: 'Inspect transfers', selectedIds: ['handover'],
    items: [{ id: 'handover', title: 'Transfer', question: 'Transferred?', unit: 'case', criteria: 'Count requests', deliverable: 'standard' }],
  }))
  const planPreview = await remote.legacyProject(scope, signal)
  if (planPreview.state !== 'ready') throw new Error('missing plan')
  const task = legacy.work.latest.get('handover')!.item
  legacy.append({ kind: 'standard', id: task.id, version: task.version })
  const command = { ...scope, action: 'import' as const, mode: 'decisions' as const, title: 'Criteria', source: planPreview.source }
  expect(await remote.manageProject(command, signal)).toEqual({ state: 'conflict' })
  const preview = await remote.legacyProject(scope, signal)
  if (preview.state !== 'ready') throw new Error('missing standard')
  const from = await remote.manageProject({ ...command, source: preview.source }, signal)
  if (from.state !== 'ready' || !from.projectId) throw new Error('no imported standard')
  const sourceId = from.projectId
  const source = store.history(sourceId)
  const target = await store.create({ ...scope, name: 'Comparison', operationId: randomUUID() })
  const reference = { sourceId, sourceCommit: source[0]!.commitId, purpose: 'compare' as const }
  const input = { ...scope, action: 'reference' as const, projectId: target.projectId, revision: 1, reference, sourceRevision: 1 }
  expect(await remote.manageProject({ ...input, reference: { ...reference, sourceCommit: source[1]!.commitId } }, signal)).toEqual({ state: 'conflict' })
  expect(await remote.manageProject({ ...input, sourceRevision: 4 }, signal)).toEqual({ state: 'conflict' })
  expect(await remote.manageProject({ ...input, revision: 5 }, signal)).toEqual({ state: 'conflict' })
  const published = await remote.manageProject(input, signal)
  expect(published).toMatchObject({ state: 'ready', projectId: target.projectId })
  expect(await remote.manageProject(input, signal)).toEqual(published)
  const select = { sessionId, projectId: target.projectId }
  expect(await remote.history(select, signal)).toMatchObject({ state: 'ready', versions: [{ kind: 'reference', reference }, { kind: 'created' }] })
  expect(await remote.snapshot(select, signal)).toEqual({ state: 'empty' })
  await store.link({ sessionId, projectId: sourceId, revision: 1, linked: false })
  expect(JSON.stringify(await remote.history(select, signal))).not.toContain(sourceId)
  expect(await remote.manageProject(input, signal)).toEqual({ state: 'mismatch' })
  expect(start).not.toHaveBeenCalled()
  expect(python).not.toHaveBeenCalled()
})
