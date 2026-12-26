/** Real Cordis scopes and file-backed Storage, with independent DSH Workspace persistence. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { applyEntryPatches, parseEntryYaml, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import Loader, { Group } from '@deepseek-ai/cordis-plugin-loader'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import * as Json from '@deepseek-ai/dsh-storage-json'
import { workspaceDomainSpec, type WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { expect, it, onTestFinished } from 'vitest'
import * as Projects from '../src/train/projects/index.ts'
import { entry } from '../src/train/record.ts'

const workspaceId = brandString<WorkspaceId>('work')
const sessionId = brandString<SessionId>('S1')
const second = brandString<SessionId>('S2')
const at = '2026-01-02T00:00:00.000Z'
const create = (name: string) => ({ name, sessionId, workspaceId, operationId: randomUUID() })

async function host() {
  const dir = await mkdtemp(join(tmpdir(), 'eidolon-projects-'))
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
    group: Group, storage: Storage, domain: Domain, projects: Projects,
  }
  Object.assign(ctx.loader.builtins, plugins)
  const names = new Map([
    ['@deepseek-ai/dsh-storage', 'cordis:storage'], ['@deepseek-ai/dsh-storage-domain', 'cordis:domain'],
    ['@eidolon-apps/dsh-infra/projects', 'cordis:projects'],
  ])
  const raw = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  const mount = async () => {
    const { data } = applyEntryPatches([], parseEntryYaml(raw) as PatchOptions[])
    const group = data.find(row => row.id === 'eidolon-project-storage')!
    for (const row of group.config) row.name = names.get(row.name)
    await ctx.loader.create(group)
    await ctx.loader.await()
    expect(ctx.storageDomain).toBe(outer)
    expect(ctx.get('storage.backend.sqlite')).toBeUndefined()
    expect(ctx.get('eidolonProjects')).toBeDefined()
    return ctx.eidolonProjects
  }
  const unmount = async () => {
    const fiber = ctx.loader.resolve('eidolon-project-storage').fiber!
    ctx.loader.remove('eidolon-project-storage')
    await fiber.inertia
    await ctx.loader.await()
    expect(ctx.get('eidolonProjects')).toBeUndefined()
    expect(ctx.storageDomain).toBe(outer)
    expect(workspace.global.get().pinnedSessionIds).toEqual([sessionId])
    expect(await readdir(join(dir, 'json'))).toEqual(['workspace.json'])
  }
  return { store: await mount(), ctx, dir, mount, unmount }
}

it('isolates the project hub, rebuilds shared links and leaves Workspace mounted on reload', async () => {
  const { store, mount, unmount } = await host()
  const request = create('a')
  const a = await store.create(request)
  expect(await store.create(request)).toEqual(a)
  await expect(store.create({ ...request, name: 'b' })).rejects.toMatchObject({ code: 'PROJECT_CONFLICT' })
  const b = await store.create(create('b'))
  await store.link({ ...a, sessionId: second, linked: true })
  await store.link({ ...b, sessionId: second, linked: true })
  expect(store.list(workspaceId, second)).toHaveLength(2)
  await unmount()
  const reopened = await mount()
  expect(reopened.list(workspaceId, second)).toHaveLength(2)
  await reopened.link({ projectId: a.projectId, sessionId: second, revision: 2, linked: false })
  expect(reopened.list(workspaceId, second).map(p => p.projectId)).toEqual([b.projectId])
  expect(reopened.history(a.projectId)).toHaveLength(1)
  await expect(store.create(create('after close'))).rejects.toMatchObject({ code: 'PROJECT_UNAVAILABLE' })
})

function plan(version: number) {
  return entry.parse({
    kind: 'plan', at, revision: version, goal: 'Inspect messages', selectedIds: ['triage'],
    items: [{ id: 'triage', version, title: 'Urgent', question: 'Escalate?', unit: 'message', criteria: 'limit ' + version,
      deliverable: 'data', files: ['a.csv'], input: ['x'], missing: [], dependsOn: [] }],
  })
}

it('publishes one winner, ignores interrupted candidates and reads only reachable history', async () => {
  const { store, ctx, mount, unmount } = await host()
  const announced: string[] = []
  ctx.on('eidolon/projects-changed', id => { announced.push(id) })
  const a = await store.create(create('a'))
  const input = { ...a, sessionId, entries: [plan(1)], operationId: randomUUID() }
  const [one, two] = await Promise.allSettled([store.publish(input), store.publish({ ...input, operationId: randomUUID() })])
  expect(one.status).toBe('fulfilled')
  expect(two).toMatchObject({ status: 'rejected', reason: { code: 'PROJECT_CONFLICT' } })
  expect(announced).toEqual([a.projectId, a.projectId])
  expect((await store.publish(input)).revision).toBe(2)
  let orphan = ''
  ctx.on('domain/changed', e => { if (e.table === 'commits') orphan = e.key })
  const next = { ...input, revision: 2, entries: [plan(2)], operationId: randomUUID() }
  await expect(store.publish({ ...next, checkAccess() { if (orphan) throw new Error('lost access') } })).rejects.toThrow()
  expect(orphan).not.toBe('')
  await unmount()
  const current = await mount()
  expect(() => current.get(a.projectId, orphan)).toThrow()
  expect(current.get(a.projectId)?.entries).toEqual([plan(1)])
  const published = await current.publish(next)
  expect(published.entries).toEqual([plan(1), plan(2)])
  expect(current.get(a.projectId, a.commitId)?.entries).toEqual([])
})

it('pins reports to the requested version, merges detached receipts, and ignores a changed local timestamp', async () => {
  const { store, mount, unmount, dir } = await host()
  const project = await store.create(create('classification'))
  const { projectId } = project
  const linked = await store.link({ ...project, sessionId: second, linked: true })
  const hash = 'a'.repeat(64)
  const run = 'report-' + randomUUID()
  const report = entry.parse({
    kind: 'report', at, id: 'triage', version: 2, run, local: hash, orderHash: hash, implementation: hash,
    digests: [hash], seconds: 60, cpu: 1, memory: 512,
    authorization: { sessionId, site: 'test', workspace: 'test', callId: 'start', scopeDigest: hash },
  })
  const baseline = entry.parse({ kind: 'baseline', at, baseline: { kind: 'constant', answer: 'unknown' } })
  const approved = await store.publish({ ...linked, sessionId, operationId: 'start', entries: [baseline, plan(1), plan(2), report] })
  const detached = await store.link({ ...approved, sessionId, linked: false })
  const changed = await store.publish({ ...detached, sessionId: second, operationId: 'edit', entries: [plan(3)] })
  const completed = entry.parse({
    kind: 'report-end', at, id: 'triage', version: 2, run,
    outcome: { status: 'done', seconds: 6, scores: {
      rows: 3, kept: 3, duplicates: 0, conflicts: 0, missing: 0, digest: hash, reloaded: true,
    } },
  })
  const evidence = { projectId, sessionId, operationId: 'receipt', revision: approved.revision, entries: [completed] }
  await expect(store.publishReceipt({ ...evidence, sessionId: second })).rejects.toMatchObject({ code: 'PROJECT_UNLINKED' })
  await expect(store.publishReceipt({ ...evidence, entries: [plan(4)] })).rejects.toMatchObject({ code: 'PROJECT_UNLINKED' })
  await expect(store.publish({ ...evidence, entries: [plan(4)] })).rejects.toMatchObject({ code: 'PROJECT_UNLINKED' })
  const terminal = await store.publishReceipt(evidence)
  expect(terminal.revision).toBe(changed.revision + 1)
  expect(terminal.linkedSessionIds).toEqual([second])
  const replay = await store.publishReceipt({ ...evidence, entries: [{ ...completed, at: '2026-01-03T00:00:00.000Z' }] })
  expect(replay.revision).toBe(terminal.revision)
  await expect(store.publishReceipt({ ...evidence, entries: [entry.parse({ ...completed, outcome: { status: 'failed' } })] }))
    .rejects.toMatchObject({ code: 'PROJECT_CONFLICT' })
  await unmount()
  const reopened = await mount()
  expect(reopened.get(projectId, approved.commitId)?.entries).toEqual([baseline, plan(1), plan(2), report])
  expect(reopened.get(projectId)?.entries).toEqual([baseline, plan(1), plan(2), report, plan(3), completed])
  expect(reopened.history(projectId)).toMatchObject([
    { kind: 'report-end', taskId: 'triage', runId: run, version: 2, status: 'done' },
    { kind: 'plan', version: 3 },
    { kind: 'report', taskId: 'triage', runId: run, version: 2 },
    { kind: 'created' },
  ])
  const db = new DatabaseSync(join(dir, 'data', 'eidolon', 'projects.sqlite'), { readOnly: true })
  try {
    const rows = db.prepare(`
      SELECT json_extract(t.value, '$.item.version') task,
        json_extract(x.value, '$.baselineId') baseline,
        json_extract(a.value, '$.kind') asset
      FROM u_eidolon_projects_runs r
      JOIN u_eidolon_projects_experiment_versions x ON x.key = json_extract(r.value, '$.experimentVersionId')
      JOIN u_eidolon_projects_task_versions t ON t.key = json_extract(x.value, '$.taskVersionId')
      JOIN u_eidolon_projects_run_events e ON r.key = json_extract(e.value, '$.runId')
      JOIN u_eidolon_projects_asset_versions a ON a.key = json_extract(e.value, '$.assetVersionId')
    `).all()
    expect(rows).toEqual([{ task: 2, baseline: null, asset: 'report' }])
  } finally { db.close() }
})

it('excludes a second Host through close and admits a fresh writer after releasing the original', async () => {
  const { store, unmount, dir } = await host()
  const created = await store.create(create('a'))
  const other = new Context()
  onTestFinished(() => other.fiber.dispose())
  await other.plugin(Storage)
  await other.plugin(Domain, { backend: 'sqlite' })
  const config = { path: join(dir, 'data', 'eidolon', 'projects.sqlite') }
  const denied = await other.plugin(Projects, config)
  expect(other.get('eidolonProjects')).toBeUndefined()
  await denied.dispose()
  await unmount()
  await other.plugin(Projects, config)
  expect(other.eidolonProjects.get(created.projectId)).toEqual(created)
})
