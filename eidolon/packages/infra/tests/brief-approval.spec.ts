/** Exercise the native DSH decision and the persisted Playground through the registered tools. */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import Tools, { type ToolExecution } from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { registerApproval } from '../src/train/approval.ts'
import { Reports } from '../src/train/reports.ts'
import { Runs } from '../src/train/runs.ts'
import { registerTools } from '../src/train/tools.ts'
import { registerWorkTools } from '../src/train/work-tools.ts'
import { openRecord, playgroundHost } from './playground-host.ts'
import { Jobs } from './support/jobs.ts'
import { ScriptedInfra } from './support/scripted-infra.ts'

const id = brandString<SessionId>('local')
const source = Array.from({ length: 40 }, (_, i) => JSON.stringify({
  text: 'private-' + String(i), label: 'label-' + String(i % 2), alias: 'label-' + String(i % 2),
  date: String(i).padStart(2, '0'), group: String(i % 2),
})).join('\n')
const brief = {
  goal: 'Categorize', data: 'examples.jsonl', input: ['text'], answer: 'label', split_by_time: 'date',
  main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 15, chosen_by: 'user' }],
}
const template = { template: 'text-classify-small', summary: 'Classifier' }
let ctx: Context
let root: string
let folder: string

beforeEach(() => {
  ctx = new Context()
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-brief-')))
  folder = join(root, 'workspace')
  mkdirSync(folder)
  writeFileSync(join(folder, brief.data), source)
})
afterEach(async () => {
  await ctx.fiber.dispose()
  rmSync(root, { recursive: true, force: true })
})

async function host() {
  const { registry, workspaceId, store } = await playgroundHost(ctx, folder)
  registry.owners.set(id, workspaceId)
  ctx.provide('workingDirectory', { get: () => folder, host: () => undefined })
  ctx.provide('systemPrompt', { tools: () => {} })
  await ctx.plugin(Tools).await()
  ctx.tools.setRoot(new NativeToolRegistry())
  const infra = new ScriptedInfra()
  const jobs = new Jobs()
  const settings = {
    home: join(folder, 'private'), maxViewBytes: 65536, cpuCores: 2, cpuMemoryMiB: 4096, gpuCores: 4, gpuMemoryMiB: 24576,
    maxReportBytes: 65536, reportSeconds: 60, maxExperimentGpus: 1,
  }
  const runs = new Runs(infra, jobs, settings)
  registerTools(ctx, runs, () => folder)
  registerApproval(ctx, runs, () => folder)
  registerWorkTools(ctx, new Reports(infra, jobs, settings), () => folder)
  const session = { id, header: {}, deriveMessages: () => [], append: () => ({ seq: 1 }) }
  const agent = Object.assign({} as Agent, { ctx, id: 'test', session })
  const call = async (name: string, args: object) => {
    const batch = await ctx.tools.execute({
      agent, calls: [{ type: 'tool-call', id: brandString<ToolExecution['callId']>(randomUUID()), name, arguments: JSON.stringify(args) }],
      signal: new AbortController().signal, log: { turn: 1, step: 1 },
    })
    return batch.results[0]!.result
  }
  const ask = vi.fn(async (_request: { toolName: string; reason: string; displayReason: { zh: string; en: string } }) => 'allowed-once')
  return { call, ask, registry, infra, record: () => openRecord(store, workspaceId, id, folder) }
}

it('keeps inspection and proposals open to another split after a declined brief, even with claimed user choices', async () => {
  const { ask, call, record } = await host()
  ctx.provide('approval', { request: ask })
  expect((await call('train_inspect', { file: brief.data })).error).toBeUndefined()
  expect((await call('train_plan', {
    revision: 0, goal: brief.goal, items: [{ id: 'a', title: 'Group', question: 'How?', deliverable: 'proposal' }],
  })).error).toBeUndefined()
  const before = record().commitId
  expect(ask).not.toHaveBeenCalled()
  ask.mockResolvedValueOnce('rejected')
  const denied = await call('train_brief', { ...brief, split_by_time: '', method: template, chosen_by_agent: [], approved: true })
  expect(denied.error?.info).toEqual({ name: 'ApprovalError', code: 'APPROVAL_REJECTED' })
  expect(record().commitId).toBe(before)
  expect(record().brief).toBeUndefined()
  expect(existsSync(join(folder, template.template))).toBe(false)
  const [declined] = ask.mock.calls[0]!
  expect(JSON.stringify([declined.reason, declined.displayReason, denied])).not.toMatch(/private-|label-/u)
  expect(declined.reason).toContain('stable hash')
  expect(declined.displayReason.zh).toContain('稳定分组')
  expect((await call('train_brief', brief)).error).toBeUndefined()
  expect(ask).toHaveBeenCalledTimes(2)
  const { reason, displayReason } = ask.mock.calls[1]![0]
  expect(reason).toContain('28 training, 6 self-test, 6 acceptance')
  expect(displayReason.zh).toContain('按 "date"')
  expect(displayReason.zh).toContain('不能把保留行改作训练')
  expect(displayReason.zh).toContain('不能使用整表')
  expect(displayReason.en).toContain('No upload or training')
  expect(record().brief?.facts).toMatchObject({ train: 28, dev: 6, test: 6 })
})

it('edits the saved brief without retrying a rejected change to the reserved rows', async () => {
  const { ask, call, record } = await host()
  ctx.provide('approval', { request: ask })
  expect((await call('train_brief', brief)).error).toBeUndefined()
  ask.mockResolvedValueOnce('rejected')
  const denied = await call('train_brief', { answer: 'alias', method: template })
  expect(denied.error?.info?.code).toBe('APPROVAL_REJECTED')
  expect((await call('train_brief', { minutes: 3 })).error).toBeUndefined()
  expect(ask).toHaveBeenCalledTimes(2)
  expect(record().brief?.draft).toMatchObject({ data: { answer: 'label' }, minutes: 3 })
  expect(record().brief?.draft.method).toBeUndefined()
  expect(existsSync(join(folder, template.template))).toBe(false)
})

it.each(['before', 'during'] as const)('rejects a template parent linked outside the workspace %s approval', async timing => {
  const { ask, call, record } = await host()
  ctx.provide('approval', { request: ask })
  const outside = join(root, 'workspace-other')
  const parent = join(folder, 'methods')
  mkdirSync(outside)
  if (timing === 'before') symlinkSync(outside, parent, 'junction')
  else {
    mkdirSync(parent)
    ask.mockImplementationOnce(async () => {
      renameSync(parent, join(folder, 'original'))
      symlinkSync(outside, parent, 'junction')
      return 'allowed-once'
    })
  }
  const result = await call('train_brief', { ...brief, method: { ...template, code: 'methods/nested/model' } })
  const code = timing === 'before' ? 'BRIEF_INVALID' : 'BRIEF_OUTDATED'
  expect(result.error?.info).toEqual({ name: 'TrainingError', code })
  expect(ask).toHaveBeenCalledTimes(timing === 'before' ? 0 : 1)
  expect(existsSync(join(outside, 'nested'))).toBe(false)
  expect(record().brief).toBeUndefined()
})

it('uses existing training code through a linked parent without copying the template', async () => {
  const { ask, call, record } = await host()
  ctx.provide('approval', { request: ask })
  const existing = join(root, 'existing')
  mkdirSync(existing)
  for (const file of ['train.py', 'predict.py']) writeFileSync(join(existing, file), '# existing')
  symlinkSync(root, join(folder, 'methods'), 'junction')
  const method = { ...template, code: 'methods/existing' }
  expect((await call('train_brief', { ...brief, method })).error).toBeUndefined()
  expect(record().brief?.draft.method?.code).toBe(join('methods', 'existing'))
  expect(readFileSync(join(existing, 'train.py'), 'utf8')).toBe('# existing')
  expect(ask.mock.calls[0]![0].reason).not.toContain('Copy the training template')
})

it('keeps existing assignments across edits and still requires independent compute approval', async () => {
  const { ask, call, record, infra } = await host()
  ctx.provide('approval', { request: ask })
  expect((await call('train_brief', { ...brief, method: template, minutes: 1 })).error).toBeUndefined()
  expect(existsSync(join(folder, template.template, 'train.py'))).toBe(true)
  expect((await call('train_brief', { minutes: 2 })).error).toBeUndefined()
  expect((await call('train_brief', { split_by_time: '' })).error?.info).toEqual({ name: 'TrainingError', code: 'BRIEF_INVALID' })
  expect(record().briefs).toHaveLength(2)
  ask.mockResolvedValueOnce('rejected')
  expect((await call('train_run', { version: 2 })).error?.info?.code).toBe('APPROVAL_REJECTED')
  expect(ask.mock.calls.map(([card]) => card.toolName)).toEqual(['train_brief', 'train_run'])
  expect(infra.commands).toEqual([])
  expect(record().runs).toEqual([])
})

it('asks for newly covered rows and reuses an earlier grant only for covered assignments', async () => {
  const { ask, call, record } = await host()
  ctx.provide('approval', { request: ask })
  const group = (value: string) => ({ filters: [{ column: 'group', op: 'is', value }] })
  expect((await call('train_brief', { ...brief, ...group('0') })).error).toBeUndefined()
  expect((await call('train_brief', group('1'))).error).toBeUndefined()
  expect((await call('train_brief', { filters: [] })).error).toBeUndefined()
  expect((await call('train_brief', group('0'))).error).toBeUndefined()
  expect(ask).toHaveBeenCalledTimes(2)
  expect(record().briefs).toHaveLength(4)
})

it('does not extend an earlier decision to another reference column or changed file bytes', async () => {
  const { ask, call, record } = await host()
  ctx.provide('approval', { request: ask })
  expect((await call('train_brief', brief)).error).toBeUndefined()
  ask.mockResolvedValue('cancelled')
  const cancelled = { name: 'ApprovalError', code: 'APPROVAL_CANCELLED' }
  expect((await call('train_brief', { answer: 'alias' })).error?.info).toEqual(cancelled)
  writeFileSync(join(folder, brief.data), source + '\n')
  expect((await call('train_brief', { minutes: 2 })).error?.info).toEqual(cancelled)
  expect(record().briefs).toHaveLength(1)
})

it.each(['table', 'access', 'revision'] as const)('refuses changed %s after the decision without writing a template or brief', async change => {
  const { call, registry, record, ask } = await host()
  ctx.provide('approval', { request: ask })
  ask.mockImplementationOnce(async () => {
    if (change === 'table') writeFileSync(join(folder, brief.data), source.replace('private-0', 'updated-0'))
    if (change === 'access') registry.archivedSessionIds.push(id)
    if (change === 'revision') await call('train_inspect', { file: brief.data })
    return 'allowed-once'
  })
  const result = await call('train_brief', { ...brief, method: template })
  expect(result.error?.info).toEqual({ name: 'TrainingError', code: 'BRIEF_OUTDATED' })
  expect(record().brief).toBeUndefined()
  expect(existsSync(join(folder, template.template))).toBe(false)
})

it('requires an answerer and rejects invalid selections before requesting a decision', async () => {
  const { call, record, ask } = await host()
  expect((await call('train_brief', brief)).error?.info).toEqual({ name: 'ApprovalError', code: 'APPROVAL_UNAVAILABLE' })
  ctx.provide('approval', { request: ask })
  expect((await call('train_brief', { ...brief, input: 'text' })).error?.info?.code).toBe('INVALID_ARGS')
  const method = { ...template, code: '../outside-' + randomUUID() }
  expect((await call('train_brief', { ...brief, method })).error?.info?.code).toBe('BRIEF_INVALID')
  const filters = [{ column: 'group', op: 'is', value: 'missing' }]
  expect((await call('train_brief', { ...brief, filters })).error?.info?.code).toBe('BRIEF_INVALID')
  expect(ask).not.toHaveBeenCalled()
  expect(record().revision).toBe(0)
})
