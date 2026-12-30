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
import { TrainingError } from '../src/train/error.ts'
import * as Playgrounds from '../src/train/playgrounds/index.ts'
import { trainingDomain } from '../src/train/playgrounds/schema.ts'

const workspaceId = brandString<WorkspaceId>('work')
const sessionId = brandString<SessionId>('S1')
const second = brandString<SessionId>('S2')
const at = '2026-01-02T00:00:00.000Z'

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

const publish = (id: SessionId, revision = 0) => ({
  sessionId: id, workspaceId, revision, checkAccess() {}, operationId: randomUUID(),
  entries: [{ kind: 'baseline' as const, baseline: { kind: 'constant' as const, answer: 'a' }, at }],
})

it('publishes independently per Session and keeps prior decisions across a restart', async () => {
  const { store, unmount, mount } = await host()
  expect(store.get(sessionId)).toBeUndefined()
  const first = await store.publish(publish(sessionId))
  const other = await store.publish(publish(second))
  const last = await store.publish(publish(sessionId, 1))
  expect(new Set(store.sessions(workspaceId))).toEqual(new Set([sessionId, second]))
  expect(store.get(sessionId, first.commitId)).toEqual(first)
  expect(() => store.get(sessionId, other.commitId)).toThrow()
  expect(store.history(sessionId).map(row => row.commitId)).toEqual([last.commitId, first.commitId])
  await unmount()
  const again = await mount()
  expect(again.get(sessionId)).toEqual(last)
  expect(again.get(second)).toEqual(other)
})

it('refuses an incompatible domain without changing its stamp on disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'eidolon-domain-'))
  await using cleanup = new AsyncDisposableStack()
  cleanup.defer(() => rm(dir, { recursive: true, force: true }))
  const open = async (version: number) => {
    const ctx = new Context()
    cleanup.defer(() => ctx.fiber.dispose())
    await ctx.plugin(Storage)
    await ctx.plugin(Sqlite, { path: join(dir, 'playgrounds.sqlite') })
    await ctx.plugin(Domain, { backend: 'sqlite' })
    const spec = version === trainingDomain.version ? trainingDomain : Domain.defineDomain({ ...trainingDomain, version })
    return ctx.storageDomain.open(spec)
  }
  const other = trainingDomain.version - 1
  const original = await open(other)
  await original.close()
  await expect(open(trainingDomain.version)).rejects.toMatchObject({ code: 'version-mismatch' })
  await (await open(other)).close()
})

it('rejects competing writes, foreign ownership, invalid receipts and revoked queued changes', async () => {
  const { store } = await host()
  const request = publish(sessionId)
  const first = store.publish(request)
  const conflict = store.publish(publish(sessionId))
  await expect(conflict).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  expect(await store.publish(request)).toEqual(await first)
  await expect(store.publish({ ...publish(sessionId, 1), workspaceId: null })).rejects.toThrow()
  await expect(store.publishReceipt(publish(sessionId, 1))).rejects.toThrow()
  const stale = new TrainingError('Check the original reference.', 'BRIEF_OUTDATED')
  await expect(store.publish({ ...publish(sessionId, 1), checkAccess() { throw stale } })).rejects.toBe(stale)
  await expect(store.publish({ ...publish(sessionId, 1), checkAccess() { throw new Error('revoked') } }))
    .rejects.toMatchObject({ code: 'PLAYGROUND_UNAVAILABLE' })
  expect(store.get(sessionId)).toEqual(await first)
})

it('excludes a second Host through close and admits a fresh writer after releasing the original', async () => {
  const { store, unmount, dir } = await host()
  const created = await store.publish(publish(sessionId))
  const other = new Context()
  onTestFinished(() => other.fiber.dispose())
  await other.plugin(Storage)
  await other.plugin(Domain, { backend: 'sqlite' })
  const config = { path: join(dir, 'data', 'eidolon', 'playgrounds.sqlite') }
  const denied = await other.plugin(Playgrounds, config)
  expect(other.get('eidolonPlaygrounds')).toBeUndefined()
  await denied.dispose()
  await unmount()
  await other.plugin(Playgrounds, config)
  expect(other.eidolonPlaygrounds.get(sessionId)).toEqual(created)
})
