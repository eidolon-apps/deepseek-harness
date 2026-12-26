/** Session access, project privacy and lifecycle of the read-only training workspace. */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { remoteMethods, type PeerScope, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { amend, type Brief } from '../src/train/brief.ts'
import * as training from '../src/train/index.ts'
import { Project, RECORD_FOLDER, type RunResult } from '../src/train/record.ts'
import { Runs } from '../src/train/runs.ts'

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
  const register = vi.fn()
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
  ctx.provide('sessionProjections', { getProjections, getProjectionsFromCache })
  ctx.provide('sessionPersistence', { stat })
  ctx.provide('remoteAccess', { allows })
  const plugin = await loadTraining()
  const read = (runId?: string) => caller().snapshot({ sessionId, ...runId === undefined ? {} : { runId } }, owner.signal)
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
  expect(register).toHaveBeenCalledTimes(7)
  expect(ctx.get('eidolonTraining')).toBeUndefined()
})

it('declares the Session resource and refuses unbound, shared, or denied calls before looking up a Session', async () => {
  const { caller, get, stat, allows, owner, read } = await host()
  const [marker] = remoteMethods(ctx.eidolonTraining)
  expect(marker?.method).toBe('snapshot')
  expect(marker?.resources?.session?.({ sessionId })).toBe(sessionId)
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
