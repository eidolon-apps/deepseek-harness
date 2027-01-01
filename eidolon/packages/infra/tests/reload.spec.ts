/** Changing the training configuration in a live Host: tools, open pages and submitted work survive it. */
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import type { JobOutcome, JobSpec } from '@deepseek-ai/dsh-jobs'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Tools, { defineTool, type ToolExecution } from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as training from '../src/train/index.ts'
import { linkedOutput } from '../src/train/output.ts'
import { playgroundHost, seed } from './playground-host.ts'
import { Site, success } from './support/site.ts'

/** The scope module that `dsh-tools` itself reads. This package does not depend on it directly. */
const { createScope } = await import(pathToFileURL(createRequire(
  fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-tools')),
).resolve('@deepseek-ai/dsh-scope')).href) as { createScope(ctx: Context, key: object): { ctx: Context } }

const sessionId = SessionId('conversation')
let ctx: Context
let root: string

beforeEach(() => {
  ctx = new Context()
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-reload-')))
})
afterEach(async () => {
  await ctx.fiber.dispose()
  rmSync(root, { recursive: true, force: true })
})

/** Jobs of a Host. They outlive the plugin that started them, as those of a live conversation do. */
class HostJobs {
  readonly started: { readonly id: string; readonly kind: string; readonly label: string; finishedAt?: number; detail?: string; done: Promise<JobOutcome> }[] = []
  start(spec: JobSpec) {
    const id = `job-${String(this.started.length + 1)}`
    const { done } = spec.run({ id, append() {}, updateProgress() {} } as never)
    const job: HostJobs['started'][number] = { id, kind: spec.kind, label: spec.label, done }
    this.started.push(job)
    void done.then(({ detail }) => { Object.assign(job, { finishedAt: Date.now(), detail }) })
    return id
  }
  list() { return this.started }
}

/** @param status - what the conversation is doing. @returns the whole training plugin with one live conversation. */
async function live(status: 'idle' | 'running') {
  const folder = join(root, 'work')
  mkdirSync(folder)
  writeFileSync(join(folder, 'main.py'), 'print(1)')
  const storage = await playgroundHost(ctx, root)
  storage.registry.owners.set(sessionId, storage.workspaceId)
  Object.assign(storage.registry, { list: () => [{ id: storage.workspaceId }] })
  await ctx.plugin(Connection).await()
  const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  const session = { id: sessionId, header: { id: sessionId, origin: 'main' }, deriveMessages: () => [], append: () => ({ seq: 1 }) }
  const projection = {
    values: { workingDirectory: folder, workingDirectoryHost: null },
    asOfSeq: 2, meta: { workingDirectory: { seq: 2 }, workingDirectoryHost: { seq: 2 } },
  }
  ctx.provide('sessions', { get: (id: SessionId) => id === sessionId ? session : undefined })
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  Object.assign(ctx.sessionProjections, { getProjections: () => projection, getProjectionsFromCache: () => projection })
  ctx.provide('sessionPersistence', { stat: async (id: SessionId) => ({ header: { id }, eventCount: 3 }) })
  ctx.provide('remoteAccess', { allows: () => true })
  ctx.provide('workingDirectory', { get: () => folder, host: () => undefined })
  const site = new Site()
  const end = Promise.withResolvers<void>()
  site.script = { ...success(), hold: end.promise, progress: [{ stage: 'executing', seconds: 7 }] }
  ctx.provide('eidolonInfra', site.infra)
  const jobs = new HostJobs()
  ctx.provide('jobs', jobs)
  const skill = vi.fn((_skill: { content: string; path: string }) => () => {})
  ctx.provide('skills', { register: skill })
  const ask = vi.fn(async () => 'allowed-once')
  ctx.provide('approval', { request: ask })
  ctx.provide('systemPrompt', { tools: () => {}, section: () => {}, context: () => {}, getSectionOrder: () => 0, getContextOrder: () => 0 })
  await ctx.plugin(Tools).await()
  ctx.tools.setRoot(new NativeToolRegistry())
  ctx.tools.register(defineTool({
    name: 'skill', description: 'Load a skill.', parameters: {},
    output: linkedOutput, execute: async () => ({}),
  }))
  const agent = Object.assign({} as Agent, { id: sessionId, session, status })
  Object.assign(agent, { ctx: createScope(ctx, agent).ctx })
  ctx.provide('agents', { list: () => [agent], get: (id: SessionId) => id === sessionId ? agent : undefined, turnBoundaryOf: () => ({ openTurnStartSeq: 1 }) })
  const config = { home: join(root, 'orders'), recoverySeconds: 5 }
  const plugin = ctx.plugin(training, config)
  await plugin.await()
  await vi.waitFor(() => { expect(ctx.get('eidolonTraining')).toBeDefined() })
  const call = async (args: object) => {
    const { results } = await ctx.tools.execute({
      agent, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: randomUUID() as ToolExecution['callId'], name: 'train_trial', arguments: JSON.stringify(args) }],
    })
    const [part] = results[0]!.result.content
    return part?.type === 'text' ? part.text : ''
  }
  /** Save another configuration as the plugin page does. */
  const change = async () => {
    await Promise.race([
      Promise.resolve(plugin.update({ ...config, maxViewBytes: 2 * 1024 * 1024 })).then(() => plugin.await()),
      new Promise((_resolve, reject) => { setTimeout(reject, 3000, new Error('The plugin did not finish reloading')) }),
    ])
    await vi.waitFor(() => { expect(ctx.get('eidolonTraining')).toBeDefined() })
  }
  const offered = () => ctx.tools.get('train_trial', agent) !== undefined
  /** The page of the owner, which is told about every change of the record. */
  const follow = () => ctx.extend({ invocation: {
    service: 'eidolonTraining', request: { namespace: 'eidolonTraining', method: 'followTraining', args: {} }, peer: owner, signal: owner.signal,
    uplink: () => { throw new Error('Following never opens an uplink') },
  } }).eidolonTraining.followTraining({ sessionId }, owner.signal)[Symbol.asyncIterator]()
  return { ...storage, call, change, offered, follow, commands: site.commands, jobs, end, ask, skill }
}

it.each(['idle', 'running'] as const)('keeps the tools of a conversation that is %s through repeated changes while Playground is open', async status => {
  const { offered, change, call, follow, store, workspaceId } = await live(status)
  expect(offered()).toBe(true)
  for (let round = 0; round < 3; round++) {
    const page = follow()
    await page.next()
    const end = page.next()
    await change()
    expect(await end).toEqual({ done: true, value: undefined })
    expect(offered()).toBe(true)
    expect(await call({})).not.toContain('unknown tool')
  }
  await seed(store, workspaceId, sessionId)
  const again = follow()
  expect((await again.next()).value).toEqual({ state: 'ready', revision: 1, canTrain: true })
  await again.return?.()
})

const trial = {
  id: 'first', title: 'First model', hypothesis: 'A small model is enough.', files: ['main.py'], entry: 'main.py', seconds: 60, gpus: 0,
  outputs: ['metrics.json'], goal: 'Predict demand', objective: { metric: 'score', direction: 'max' }, action: 'start',
}

it('names every further file of its skill by a path that opens from any folder', async () => {
  const { skill } = await live('idle')
  const { content, path } = skill.mock.lastCall![0]
  const named = [...content.matchAll(/`([^`\s]+\.md)`/gu)].map(([, file]) => file!).filter(file => file.startsWith(dirname(path)))
  const further = readdirSync(dirname(path)).filter(file => file !== basename(path))
  expect(new Set(named)).toEqual(new Set(further.map(file => join(dirname(path), file))))
  expect(content).not.toMatch(/\]\((?!\w+:|#)/u)
})

it('keeps a submitted trial running through a change, follows it again and records and tells its result once', async () => {
  const { change, call, follow, commands, jobs, end, store } = await live('running')
  expect(JSON.parse(await call(trial))).toMatchObject({ job: 'job-1' })
  await vi.waitFor(() => { expect(commands).toEqual(['start']) })
  await change()
  await vi.waitFor(() => { expect(commands).toEqual(['start', 'follow']) })
  await vi.waitFor(async () => { expect(JSON.parse(await call({ id: 'first', action: 'read' }))).toMatchObject({ trial: { status: 'running', stage: 'executing' } }) })
  const page = follow()
  expect((await page.next()).value).toMatchObject({ state: 'ready', canTrain: true })
  const ends = () => store.get(sessionId)!.entries.filter(entry => entry.kind === 'end')
  expect(ends()).toEqual([])
  end.resolve()
  expect(await jobs.started[0]!.done).toMatchObject({ status: 'completed', result: expect.stringContaining('"score"') })
  await vi.waitFor(async () => { expect(JSON.parse(await call({ id: 'first', action: 'read' }))).toMatchObject({ trial: { status: 'done' } }) })
  // The recovered follower ends after the Job of the conversation or before it. Give it time to tell the end again.
  await new Promise(resolve => setTimeout(resolve, 200))
  expect(ends()).toHaveLength(1)
  expect(jobs.started).toHaveLength(1)
  expect(commands).toEqual(['start', 'follow'])
  await page.return?.()
})

it('submits nothing when the configuration changes while the user is still asked for permission', async () => {
  const { change, call, commands, ask, offered, jobs } = await live('running')
  const answer = Promise.withResolvers<string>()
  ask.mockReturnValueOnce(answer.promise)
  const waiting = call(trial)
  await vi.waitFor(() => { expect(ask).toHaveBeenCalledOnce() })
  await change()
  answer.resolve('allowed-once')
  expect(await waiting).toContain('Error')
  expect(commands).toEqual([])
  expect(jobs.started).toEqual([])
  expect(offered()).toBe(true)
  expect(JSON.parse(await call(trial))).toMatchObject({ job: 'job-1' })
  expect(ask).toHaveBeenCalledTimes(2)
})
