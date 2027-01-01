/** Real Cordis scopes and file-backed Storage, with independent DSH Workspace persistence. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { applyEntryPatches, parseEntryYaml, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import Loader, { Group } from '@deepseek-ai/cordis-plugin-loader'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import * as Json from '@deepseek-ai/dsh-storage-json'
import * as Sqlite from '@deepseek-ai/dsh-storage-sqlite'
import { workspaceDomainSpec, type WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { expect, it, onTestFinished } from 'vitest'
import { z } from 'zod'
import { TrainingError } from '../src/train/error.ts'
import type { Entry } from '../src/train/history.ts'
import * as Playgrounds from '../src/train/playgrounds/index.ts'
import { trialDomain } from '../src/train/playgrounds/schema.ts'
import { trialId } from '../src/train/program.ts'

const workspaceId = brandString<WorkspaceId>('work')
const sessionId = brandString<SessionId>('S1')
const second = brandString<SessionId>('S2')
const at = '2026-01-02T00:00:00.000Z'
/** The record file of a Host, below its data folder. */
const fileOf = (dir: string) => join(dir, 'data', 'eidolon', 'playgrounds.sqlite')

async function host() {
  const dir = await mkdtemp(join(tmpdir(), 'eidolon-playgrounds-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  await ctx.plugin(Storage)
  await ctx.plugin(Json, { root: join(dir, 'json') })
  await ctx.plugin(Domain, { backend: 'json' })
  const outer = ctx.storageDomain
  const workspace = await outer.open(workspaceDomainSpec)
  await workspace.global.set({ initialized: true, workspaceIds: [], pinnedSessionIds: [sessionId], archivedSessionIds: [] })
  await ctx.plugin(Loader)
  ctx.provide('dshPath', (...segments: string[]) => join(dir, ...segments))
  const plugins = {
    group: Group, storage: Storage, domain: Domain, playgrounds: Playgrounds,
  }
  Object.assign(ctx.loader.builtins, plugins)
  const names = new Map([
    ['@deepseek-ai/dsh-storage', 'cordis:storage'], ['@deepseek-ai/dsh-storage-domain', 'cordis:domain'],
    ['@eidolon-apps/dsh-infra/playgrounds', 'cordis:playgrounds'],
  ])
  const raw = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  const mount = async () => {
    const { data } = applyEntryPatches([], parseEntryYaml(raw) as PatchOptions[])
    const group = data.find(row => row.id === 'eidolon-playground-storage')!
    for (const row of group.config) row.name = names.get(row.name)
    await ctx.loader.create(group)
    await ctx.loader.await()
    expect(ctx.storageDomain).toBe(outer)
    expect(ctx.get('storage.backend.sqlite')).toBeUndefined()
    expect(ctx.get('eidolonPlaygrounds')).toBeDefined()
    return ctx.eidolonPlaygrounds
  }
  const unmount = async () => {
    const fiber = ctx.loader.resolve('eidolon-playground-storage').fiber!
    ctx.loader.remove('eidolon-playground-storage')
    await fiber.inertia
    await ctx.loader.await()
    expect(ctx.get('eidolonPlaygrounds')).toBeUndefined()
    expect(ctx.storageDomain).toBe(outer)
    expect(workspace.global.get().pinnedSessionIds).toEqual([sessionId])
    expect(await readdir(join(dir, 'json'))).toEqual(['workspace.json'])
  }
  return { store: await mount(), ctx, dir, mount, unmount }
}

const goal = (text: string): Entry => ({ kind: 'goal', goal: text, at })
const publish = (id: SessionId, revision = 0, ...entries: Entry[]) => ({
  sessionId: id, workspaceId, revision, checkAccess() {}, operationId: randomUUID(), entries: entries.length ? entries : [goal(`Goal ${String(revision)}`)],
})

/** @returns an opened domain of one SQLite file, without the plugin. It closes with the stack. */
async function openDomain<S extends Parameters<Context['storageDomain']['open']>[0]>(path: string, spec: S, cleanup: AsyncDisposableStack) {
  const ctx = new Context()
  cleanup.defer(() => ctx.fiber.dispose())
  await ctx.plugin(Storage)
  await ctx.plugin(Sqlite, { path })
  await ctx.plugin(Domain, { backend: 'sqlite' })
  return ctx.storageDomain.open(spec)
}

it('keeps one record per conversation across a restart', async () => {
  const { store, unmount, mount } = await host()
  expect(store.get(sessionId)).toBeUndefined()
  const first = await store.publish(publish(sessionId))
  const other = await store.publish(publish(second))
  const last = await store.publish(publish(sessionId, 1))
  expect(first).toEqual({ sessionId, workspaceId, revision: 1, entries: [goal('Goal 0')] })
  expect(last).toMatchObject({ revision: 2, entries: [goal('Goal 0'), goal('Goal 1')] })
  expect(new Set(store.sessions(workspaceId))).toEqual(new Set([sessionId, second]))
  expect(store.sessions(brandString<WorkspaceId>('elsewhere'))).toEqual([])
  await unmount()
  const again = await mount()
  expect(again.get(sessionId)).toEqual(last)
  expect(again.get(second)).toEqual(other)
})

it('refuses an incompatible domain without changing its stamp on disk', async () => {
  const { dir, unmount, mount, store } = await host()
  await store.publish(publish(sessionId))
  await unmount()
  await using cleanup = new AsyncDisposableStack()
  const foreign = Domain.defineDomain({ ...trialDomain, version: trialDomain.version + 1 })
  await expect(openDomain(fileOf(dir), foreign, cleanup)).rejects.toMatchObject({ code: 'version-mismatch' })
  await cleanup.disposeAsync()
  expect((await mount()).get(sessionId)).toMatchObject({ revision: 1 })
})

it('leaves the tables of another domain in the same file untouched and unread', async () => {
  const other = Domain.defineDomain({
    name: 'eidolon_training', version: 8, tables: { heads: Domain.domainTable<SessionId, { note: string }>(z.strictObject({ note: z.string() })) },
  })
  const { dir, unmount, mount } = await host()
  await unmount()
  const visit = async (note?: string) => {
    await using cleanup = new AsyncDisposableStack()
    const domain = await openDomain(fileOf(dir), other, cleanup)
    if (note !== undefined) await domain.table('heads').put(sessionId, { note })
    const entries = [...domain.table('heads').entries()]
    await domain.close()
    return entries
  }
  const before = await visit('written by another plugin')
  const store = await mount()
  expect(store.get(sessionId)).toBeUndefined()
  expect(store.sessions(workspaceId)).toEqual([])
  await store.publish(publish(sessionId))
  await unmount()
  expect(before).toEqual([[sessionId, { note: 'written by another plugin' }]])
  expect(await visit()).toEqual(before)
  expect((await mount()).get(sessionId)).toMatchObject({ revision: 1 })
})

it('rejects competing writes, foreign ownership, contradictions and revoked queued changes', async () => {
  const { store } = await host()
  const request = publish(sessionId)
  const first = store.publish(request)
  const conflict = store.publish(publish(sessionId))
  await expect(conflict).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  // A call that is repeated after a lost reply publishes once. Under its name nothing else can be published.
  expect(await store.publish(request)).toEqual(await first)
  await expect(store.publish({ ...request, entries: [goal('Another goal')] })).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  await expect(store.publish({ ...publish(sessionId, 1), workspaceId: null })).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  const verdict: Entry = { kind: 'conclusion', id: trialId.parse('unknown'), version: 1, verdict: 'keep', note: 'Good', at }
  await expect(store.publish(publish(sessionId, 1, verdict))).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  const stale = new TrainingError('Read the trial again.', 'TRIAL_OUTDATED')
  await expect(store.publish({ ...publish(sessionId, 1), checkAccess() { throw stale } })).rejects.toBe(stale)
  await expect(store.publish({ ...publish(sessionId, 1), checkAccess() { throw new Error('revoked') } }))
    .rejects.toMatchObject({ code: 'PLAYGROUND_UNAVAILABLE' })
  expect(store.get(sessionId)).toEqual(await first)
})

it('accepts only the end of a known run as a receipt, at any later revision', async () => {
  const { store } = await host()
  const run = `trial-${randomUUID()}`
  const digest = 'a'.repeat(64)
  const id = trialId.parse('first')
  const trial: Entry = { kind: 'trial', at, trial: {
    id, version: 1, title: 'First', hypothesis: 'Does it work?', files: ['main.py'], program: { entry: 'main.py', outputs: ['metrics.json'], seconds: 60, gpus: 0 },
  } }
  const start: Entry = {
    kind: 'start', at, id, version: 1, run, local: digest, orderHash: digest, implementation: digest, digests: [digest], seconds: 60, cpu: 1, memory: 1024,
    authorization: { sessionId, callId: 'call', site: 'https://test.invalid', workspace: 'lab', scopeDigest: digest },
  }
  const end: Entry = { kind: 'end', at, id, version: 1, run, outcome: { status: 'failed', failure: { reason: 'platform' } } }
  await expect(store.publishReceipt(publish(sessionId, 0, end))).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  await store.publish(publish(sessionId, 0, trial, start))
  await store.publish(publish(sessionId, 1))
  await expect(store.publishReceipt(publish(sessionId, 2))).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  await expect(store.publishReceipt(publish(sessionId, 2, { ...end, run: `trial-${randomUUID()}` }))).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  const receipt = publish(sessionId, 1, end)
  const recorded = await store.publishReceipt(receipt)
  expect(recorded).toMatchObject({ revision: 3, entries: [trial, start, goal('Goal 1'), end] })
  expect(await store.publishReceipt(receipt)).toEqual(recorded)
})

it('excludes a second Host through close and admits a fresh writer after releasing the original', async () => {
  const { store, unmount, dir } = await host()
  const created = await store.publish(publish(sessionId))
  const other = new Context()
  onTestFinished(() => other.fiber.dispose())
  await other.plugin(Storage)
  await other.plugin(Domain, { backend: 'sqlite' })
  const config = { path: fileOf(dir) }
  const denied = await other.plugin(Playgrounds, config)
  expect(other.get('eidolonPlaygrounds')).toBeUndefined()
  await denied.dispose()
  await unmount()
  await other.plugin(Playgrounds, config)
  expect(other.eidolonPlaygrounds.get(sessionId)).toEqual(created)
})
