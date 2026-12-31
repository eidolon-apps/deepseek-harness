/** Session access, record privacy and lifecycle of the read-only training workspace. */

import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { type PeerScope, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { assetBody } from '../src/shared/assets.ts'
import { amend } from '../src/train/brief.ts'
import { ArtifactLocations } from '../src/train/artifacts.ts'
import * as training from '../src/train/index.ts'
import { writeBrief, type BriefChange } from '../src/train/operations.ts'
import { Runs } from '../src/train/runs.ts'
import { localBinding } from '../src/train/self-test.ts'
import { divide } from '../src/train/split.ts'
import { readTable } from '../src/train/table.ts'
import { approved } from './support/record.ts'
import { openRecord, playgroundHost } from './playground-host.ts'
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

beforeEach(() => {
  ctx = new Context()
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-training-view-')))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await ctx.fiber.dispose()
  rmSync(folder, { recursive: true, force: true })
})

async function loadTraining(config: Partial<training.Config> = {}) {
  const register = vi.fn<(tool: ToolDefinition) => void>()
  const python = vi.fn()
  const start = vi.fn()
  ctx.provide('eidolonInfra', { python, available: () => true })
  ctx.provide('jobs', { start })
  ctx.provide('workingDirectory', { get: () => folder })
  ctx.provide('skills', { register: vi.fn() })
  ctx.provide('tools', { register, guard: vi.fn() })
  ctx.provide('systemPrompt', { section: vi.fn(), context: vi.fn(), getSectionOrder: () => 0, getContextOrder: () => 0 })
  const plugin = ctx.plugin(training, { home: join(folder, 'orders'), ...config })
  await plugin.await()
  return { plugin, register, python, start }
}

it('registers the local message index without publishing a remote reader on a tools-only Host', async () => {
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  const register = vi.spyOn(ArtifactLocations, 'register')
  const { plugin } = await loadTraining()
  expect(register).toHaveBeenCalledOnce()
  expect(ctx.get('eidolonTraining')).toBeUndefined()
  expect(ctx.get('eidolonBoard')).toBeUndefined()
  await plugin.dispose()
})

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

let storage: Awaited<ReturnType<typeof playgroundHost>>

async function host(config: Partial<training.Config> = {}) {
  storage = await playgroundHost(ctx, folder)
  const { registry, workspaceId } = storage
  registry.owners.set(sessionId, workspaceId)
  await ctx.plugin(Connection).await()
  const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  const caller = (peer: PeerScope = owner) => {
    const invocation: RemoteInvocation = {
      service: 'eidolonTraining', request: { namespace: 'eidolonTraining', method: 'snapshot', args: {} },
      peer, signal: peer.signal, uplink: () => { throw new Error('A snapshot never opens an uplink') },
    }
    return ctx.extend({ invocation }).eidolonTraining
  }
  const get = vi.fn((id: SessionId) => registry.owners.has(id) ? { id, header: { id, origin: id === 'child' ? 'side' : 'main' } } : undefined)
  const allows = vi.fn((_resource: { id: string }) => true)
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
  const plugin = await loadTraining(config)
  const read = (runId?: string) => caller().snapshot({ sessionId, ...runId && { runId } }, owner.signal)
  return { ...plugin, ...storage, owner, caller, read, get, allows, stat, projection, getProjections, getProjectionsFromCache }
}

it('reads one main Session without creating storage or consulting local files', async () => {
  const { caller, read, owner, store, workspaceId, registry, allows, getProjections } = await host()
  expect(await read()).toEqual({ state: 'empty' })
  expect(store.sessions(workspaceId)).toEqual([])
  expect(getProjections).not.toHaveBeenCalled()
  const guest = ctx.connection.createPeer({ principal: { kind: 'training-viewer' } })
  expect(await caller(guest).snapshot({ sessionId }, owner.signal)).toEqual({ state: 'forbidden' })
  registry.owners.set(SessionId('child'), workspaceId)
  expect(await caller().snapshot({ sessionId: SessionId('child') }, owner.signal)).toEqual({ state: 'forbidden' })
  allows.mockReturnValue(false)
  expect(await read()).toEqual({ state: 'forbidden' })
})

it('isolates two Sessions in one directory and publishes only verified assets to the receiving Session', async () => {
  const { caller, owner, store, workspaceId, registry, other, allows } = await host()
  const receiver = SessionId('second')
  registry.owners.set(receiver, workspaceId)
  const remote = caller()
  const stream = remote.followTraining({ sessionId }, owner.signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({ canTrain: true, hasContent: false, head: { revision: 0, ownerId: sessionId } })
  await completed()
  expect((await stream.next()).value).toMatchObject({ hasContent: true, head: { title: change.goal } })
  await stream.return?.()
  const target = { sessionId: receiver }
  expect(await remote.snapshot(target, owner.signal)).toEqual({ state: 'empty' })
  const list = () => remote.assets(target, owner.signal)
  const result = await list()
  if (result.state !== 'ready') throw new Error(result.state)
  expect(result.assets.map(asset => asset.kind).sort()).toEqual(['dataset', 'evaluation', 'model'])
  expect(new Set(result.assets.map(asset => asset.id)).size).toBe(3)
  for (const asset of result.assets) {
    expect(asset.sourceSessionId).toBe(sessionId)
    expect(assetBody(asset)).not.toContain(sessionId)
  }
  expect(result.assets.find(asset => asset.kind === 'dataset')?.summary).toMatchObject({ type: 'split' })
  expect(result.assets.find(asset => asset.kind === 'evaluation')?.summary).toMatchObject({ type: 'internal' })
  expect(result.assets.find(asset => asset.kind === 'model')?.summary).toMatchObject({ type: 'model' })
  expect(await list()).toEqual(result)
  expect(JSON.stringify(result)).not.toMatch(/private|case85|approval|authorization|train.py|test-user|run-1.json/u)
  expect(await remote.assets({ sessionId }, owner.signal)).toEqual({ state: 'ready', assets: [] })
  expect(store.get(receiver)).toBeUndefined()
  allows.mockImplementation(({ id }) => id !== sessionId)
  expect(await list()).toEqual({ state: 'ready', assets: [] })
  allows.mockImplementation(({ id }) => id !== receiver)
  expect(await list()).toEqual({ state: 'forbidden' })
  allows.mockReturnValue(true)
  expect(await list()).toEqual(result)
  registry.owners.set(receiver, other)
  expect(await list()).toEqual({ state: 'ready', assets: [] })
  registry.owners.set(receiver, workspaceId)
  expect(await list()).toEqual(result)
  registry.owners.delete(sessionId)
  expect(await list()).toEqual({ state: 'ready', assets: [] })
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
  const runs = new Runs(infra, jobs, { home, maxViewBytes: 65536, cpuCores: 2, cpuMemoryMiB: 4096, gpuCores: 4, gpuMemoryMiB: 24576 })
  const record = openRecord(storage.store, storage.workspaceId, sessionId, folder)
  writeBrief(record, change)
  await approved(runs, record, 1)
  await expect(jobs.outcomes[0]).resolves.toMatchObject({ status: 'completed' })
  const input = { sessionId, version: 1, runId: 'run-1', offset: 0 }
  const prefix = join(home, record.id, input.runId)
  return { input, record, order: prefix + '.json', result: prefix + '.result.json', table: join(folder, 'cases.csv') }
}

it('keeps hash partitions stable across Sessions without sharing their records', async () => {
  const { store, workspaceId } = await host()
  cases()
  const { split_by_time: _time, ...hash } = change
  const first = openRecord(store, workspaceId, sessionId, folder)
  const second = openRecord(store, workspaceId, SessionId('second'), folder)
  writeBrief(first, hash)
  writeBrief(second, hash)
  await first.commit()
  await second.commit()
  expect(first.id).not.toBe(second.id)
  expect(first.brief!.facts.digests).toEqual(second.brief!.facts.digests)
  expect(store.get(first.sessionId)!.commitId).not.toBe(store.get(second.sessionId)!.commitId)
})

it('reads only a transient self-test page for one exact completed run, with no hidden columns or acceptance data', async () => {
  const { caller, owner, read, start, python } = await host()
  const { input } = await completed()
  const current = openRecord(storage.store, storage.workspaceId, sessionId, folder)
  writeBrief(current, { minutes: 4 })
  await current.commit()
  const before = storage.store.get(sessionId)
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
  expect(storage.store.get(sessionId)).toEqual(before)
  expect(start).not.toHaveBeenCalled()
  expect(python).not.toHaveBeenCalled()
})

it('refuses missing bindings, changed data, and inconsistent results while keeping the summary available', async () => {
  const { caller, owner, read } = await host()
  const { input, order, table, result, record } = await completed()
  const page = () => caller().selfTestErrors(input, owner.signal)
  const original = readFileSync(order, 'utf8')
  const saved = JSON.parse(original) as { local?: string }
  expect(saved.local).toBe(localBinding(record, record.brief!, input.runId))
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

it('refuses links and oversized files', async () => {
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
})

it('reveals current training excerpts only to the Session owner while the file and record remain unchanged', async () => {
  const { caller, owner, allows, registry, store, workspaceId, other } = await host()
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
  const facts = divide(readTable(path), draft.data).facts
  const issued = await store.publish({ workspaceId, checkAccess() {}, sessionId, revision: 0, operationId: randomUUID(), entries: [
    { kind: 'brief', at: new Date().toISOString(), brief: { version: 1, standardVersion: 1, draft, facts } },
  ] })
  const input = { sessionId, revision: issued.revision, version: 1 }
  const read = (request = input) => caller().reviewExamples(request, owner.signal)
  const examples = await read()
  expect(examples).toMatchObject({ state: 'ready' })
  if (examples.state !== 'ready') throw new Error('Expected training examples')
  expect(examples.rows).toHaveLength(3)
  expect(examples.rows[0]).toEqual({ id: 5, input: 'Row 4', answer: 'a', reference: 'b', status: 'disagree' })
  expect(JSON.stringify(examples)).not.toMatch(/Held out|Ignored/u)
  expect(JSON.stringify(await caller().snapshot(input, owner.signal))).not.toContain('Row 4')
  expect(await read({ ...input, version: 2 })).toEqual({ state: 'mismatch' })
  expect(await read({ ...input, revision: 2 })).toEqual({ state: 'mismatch' })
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
  registry.archivedSessionIds.push(sessionId)
  expect(await read()).toEqual({ state: 'unavailable' })
})
