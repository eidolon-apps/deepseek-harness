/** Keyless Session replay for proposals, scoped approvals and independent remote reports. */

import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEventMap } from '@deepseek-ai/dsh-session/types'
import Tools, { type ToolExecution } from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { EidolonInfra } from '../src/service.ts'
import { describeProject } from '../src/train/context.ts'
import { writeBrief } from '../src/train/operations.ts'
import { Project } from '../src/train/record.ts'
import { Reports } from '../src/train/reports.ts'
import { registerWorkTools } from '../src/train/work-tools.ts'
import { projectReference } from '../src/shared/project-target.ts'
import { projectHost } from './project-host.ts'
import { Jobs } from './support/jobs.ts'

const task = {
  id: 'scope', title: 'Check the scope', question: 'What counts?', unit: 'event',
  criteria: 'One event per contact', deliverable: 'standard', model: 'existing-v3',
}
const measured = {
  ...task, id: 'policy', deliverable: 'baseline', files: ['internal/a.csv', 'b.jsonl'],
  input: ['request'], answer: 'reference', current: 'prediction',
}
const source = 'request,reference,prediction\nprivate-data,yes,no\n'
const review = { ...task, id: 'handoff', deliverable: 'data', files: ['b.jsonl'] }
const start = { id: 'policy', version: 1, action: 'start' }
const data = { revision: 0, goal: 'Check service', items: [measured, review], selectedIds: ['policy', 'handoff'] }
const account = { site: 'https://test.invalid', workspace: 'private-workspace', user: 'private-account', environment: 'dev' }
const scores = { rows: 5, kept: 2, duplicates: 1, conflicts: 1, missing: 1, digest: 'a'.repeat(64), reloaded: true }

let ctx: Context
let folder: string
let root: string

beforeEach(() => {
  ctx = new Context()
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-plan-')))
  folder = join(root, 'project')
  mkdirSync(join(folder, 'internal'), { recursive: true })
  writeFileSync(join(folder, 'internal/a.csv'), source)
  writeFileSync(join(folder, 'b.jsonl'), '{"request":"private-content","reference":"ok","prediction":"ok"}\n')
})
afterEach(async () => {
  await ctx.fiber.dispose()
  rmSync(root, { recursive: true, force: true })
})

async function host(maxReportBytes = 4096) {
  const jobs = new Jobs()
  const commands: string[] = []
  const control = {
    beforeReceipt: Promise.resolve(), identity: { ...account }, hold: false, lost: false, stopFails: false, mismatch: '', unreadable: false, available: true,
  }
  const python: EidolonInfra['python'] = async ([program, action, path], { signal, onLine }) => {
    if (program.endsWith('identity.py')) {
      onLine(JSON.stringify(control.identity))
      return { exitCode: 0, stderr: '' }
    }
    commands.push(action!)
    const file = (suffix: string) => path!.replace(/\.json$/u, suffix)
    const order = JSON.parse(readFileSync(path!, 'utf8'))
    const emit = (stage: string) => onLine(JSON.stringify({ stage, line: 'private-log' }))
    const release = () => writeFileSync(file('.release.json'), JSON.stringify({
      app: 'ap-test', call: control.mismatch === 'release' ? 'fc-unrelated' : 'fc-test', state: 'STOPPED', tasks: 0,
    }))
    if (action === 'stop') {
      if (control.stopFails) return { exitCode: 1, stderr: 'private-stop' }
      release()
      emit('stopped')
      return { exitCode: 0, stderr: '' }
    }
    if (action === 'start') {
      writeFileSync(file('.submitting'), 'request')
      writeFileSync(file('.app'), 'ap-test')
      if (control.lost) return { exitCode: 1, stderr: 'private-error' }
    }
    writeFileSync(file('.call'), 'fc-test')
    emit('submitted')
    if (control.hold) {
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      return { exitCode: null, stderr: 'private-aborted' }
    }
    await control.beforeReceipt
    const report = order.current ? { ...scores, correct: 1, wrong: 1, compared: 2 } : scores
    if (control.mismatch === 'counts') report.rows = 100
    if (control.mismatch === 'reload') report.reloaded = false
    const result = {
      run: order.run, local: control.mismatch === 'binding' ? 'stale' : order.local, seconds: 3,
      ...control.unreadable ? { error: 'invalid-data', detail: 'private-error' } : { report },
    }
    writeFileSync(file('.result.json'), JSON.stringify(result))
    release()
    emit('finished')
    return { exitCode: 0, stderr: 'private-diagnostic' }
  }
  const settings = {
    home: join(root, 'private-orders'), maxReportBytes, maxViewBytes: 64 * 1024, reportSeconds: 300, cpuCores: 1, cpuMemoryMiB: 1024,
  }
  const reports = new Reports({ python, available: () => control.available }, jobs, settings)
  const logs: SessionEventMap['tool/result'][] = []
  const session = {
    append(type: string, event: SessionEventMap['tool/result']) {
      if (type === 'tool/result') logs.push(event)
      return { seq: logs.length }
    },
  }
  const agent = Object.assign({} as Agent, { id: 'test', ctx, session })
  const ask = vi.fn(async () => 'allowed-once')
  ctx.provide('approval', { request: ask })
  ctx.provide('systemPrompt', { tools: () => {} })
  await ctx.plugin(Tools).await()
  ctx.tools.setRoot(new NativeToolRegistry())
  registerWorkTools(ctx, reports, () => folder)
  const call = async (name: string, args: object) => {
    const result = await ctx.tools.execute({
      agent, calls: [{ type: 'tool-call', id: name as ToolExecution['callId'], name, arguments: JSON.stringify(args) }],
      signal: new AbortController().signal, log: { turn: 1, step: logs.length },
    })
    return result.results[0]!.result
  }
  const plan = (args: object = {}) => call('train_plan', args)
  const report = (args: object = start) => call('train_report', args)
  const project = () => Project.read(folder)!
  const item = (id: string, version = 1) => reports.summary(project())!.items.find(value => value.id === id && value.version === version)
  const orderPath = () => join(settings.home, project().id, item('policy')!.run + '.json')
  return { agent, session, ask, control, commands, jobs, logs, plan, report, project, item, orderPath }
}

it('delivers a standard from words and a model reference without accessing files or Infra', async () => {
  const { ask, control, commands, logs, plan, report, project } = await host()
  control.available = false
  await plan()
  expect(existsSync(join(folder, '.eidolon'))).toBe(false)
  await plan({ goal: 'Which events count?', revision: 0, items: [task] })
  expect(logs.at(-1)?.meta).toEqual({ eidolonTraining: { projectId: project().viewId, version: 1, plan: true } })
  expect((await report({ ...start, id: 'scope' })).error?.info).toEqual({ name: 'TrainingError', code: 'BRIEF_NOT_READY' })
  await plan({ revision: 1, selectedIds: ['scope'] })
  await report({ ...start, id: 'scope' })
  expect(logs.at(-1)?.meta).toEqual({ eidolonTraining: { projectId: project().viewId, version: 1, itemId: 'scope' } })
  expect(logs.at(-1)?.message.content).toMatchInlineSnapshot(`
    [
      {
        "text": "{"goal":"Which events count?","item":{"id":"scope","version":1,"title":"Check the scope","question":"What counts?","unit":"event","criteria":"One event per contact","files":[],"dependsOn":[],"deliverable":"standard","selected":true,"missing":[],"status":"done","input":[],"model":"existing-v3"},"evidence":"Criteria only. No data or model was evaluated."}",
        "type": "text",
      },
    ]
  `)
  expect(describeProject(project())).toMatchInlineSnapshot(`"Work plan revision 2 in this folder. Read the current scope before acting. No prior approval carries over."`)
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
  expect(project().brief).toBeUndefined()
})

it('finishes selected work independently and retains the original reports when a prerequisite changes', async () => {
  const { ask, commands, jobs, logs, plan, report, project, item, orderPath } = await host()
  const dependent = { ...task, id: 'answer', dependsOn: ['policy'] }
  await plan({ ...data, items: [measured, { ...review, missing: ['transfer log'] }, dependent], selectedIds: [...data.selectedIds, 'answer'] })
  expect((await report({ ...start, id: 'handoff' })).error?.info?.code).toBe('BRIEF_NOT_READY')
  expect(item('answer')).toMatchObject({ status: 'blocked', missing: ['policy'] })
  expect((await report()).isError).toBeFalsy()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  const order = JSON.parse(readFileSync(orderPath(), 'utf8'))
  expect(order).toMatchObject({ kind: 'report', gpus: 0, input: ['request'], identity: account, files: [{ file: 'file-1.csv' }, { file: 'file-2.jsonl' }] })
  expect(Buffer.from(order.files[0].content, 'base64').toString()).toBe(source)
  expect(item('policy')).toMatchObject({ status: 'done', report: { ...scores, correct: 1, wrong: 1, compared: 2 } })
  expect(item('answer')?.status).toBe('ready')
  expect((await report()).error?.info?.code).toBe('RUN_ACTIVE')
  await plan({ revision: 1, items: [{ id: 'handoff', missing: [] }] })
  await report({ ...start, id: 'handoff', version: 2 })
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(item('handoff', 2)?.report).toMatchObject(scores)
  expect(item('handoff', 2)?.report?.run).not.toEqual(item('policy')?.report?.run)
  expect(item('handoff', 2)?.report?.compared).toBeUndefined()
  expect((await report({ ...start, id: 'answer' })).isError).toBeFalsy()
  await plan({ revision: 2, items: [{ id: 'policy', deliverable: 'data', answer: '', current: '', model: '' }] })
  expect(item('policy', 2)).toMatchObject({ status: 'ready', missing: [], deliverable: 'data' })
  expect(item('policy', 2)?.model).toBeUndefined()
  expect(item('answer', 2)?.status).toBe('blocked')
  expect(item('answer')?.status).toBe('done')
  await plan({ revision: 3, items: [{ id: 'policy', renew: true }] })
  expect(item('policy', 3)?.status).toBe('ready')
  expect(item('policy')?.report).toMatchObject(scores)
  expect((await report({ ...start, action: 'read' })).isError).toBeFalsy()
  expect(JSON.stringify(logs)).not.toContain('private-')
  expect(ask).toHaveBeenCalledTimes(2)
  expect(commands).toEqual(['start', 'start'])
  expect(project().runs).toEqual([])
})

it('rejects stale, cyclic, missing and path-escaping edits without changing the plan', async () => {
  const { plan, project } = await host()
  await plan(data)
  for (const edit of [
    { revision: 0, selectedIds: [] }, { revision: 1, selectedIds: ['other'] },
    { revision: 1, items: [{ id: 'policy', dependsOn: ['handoff'] }, { id: 'handoff', dependsOn: ['policy'] }] },
    ...['../file.csv', '/private/file.jsonl', '.eidolon/project.jsonl', 'dir/../file.csv'].map(file => ({ revision: 1, items: [{ id: 'policy', files: [file] }] })),
  ]) expect((await plan(edit)).error?.info?.name).toBe('TrainingError')
  expect(project().work.revision).toBe(1)
})

it.each(['rejected', 'table', 'selection', 'folder', 'site', 'workspace', 'user', 'environment'] as const)('does not submit after a %s change at the card', async (change) => {
  const { ask, control, commands, plan, report, project } = await host()
  await plan(data)
  ask.mockImplementationOnce(async () => {
    if (change === 'table') writeFileSync(join(folder, 'b.jsonl'), '{}')
    if (change === 'selection') await plan({ revision: 1, selectedIds: ['handoff'] })
    if (change === 'folder') {
      const copy = join(root, 'copy')
      cpSync(folder, copy, { recursive: true })
      folder = copy
    }
    if (change === 'site' || change === 'workspace' || change === 'user' || change === 'environment') {
      control.identity[change] += '-other'
    }
    return change === 'rejected' ? 'rejected' : 'allowed-once'
  })
  expect((await report()).error?.info?.code).toMatch(/APPROVAL_REJECTED|BRIEF_OUTDATED|BRIEF_NOT_READY/u)
  expect(ask).toHaveBeenCalledOnce()
  expect(commands).toEqual([])
  expect(project().work.versions.every(entry => !entry.start)).toBe(true)
})

it.each(['link', 'hardlink', 'script'])('keeps %s inputs out of remote orders', async (type) => {
  const { ask, commands, plan, report } = await host()
  const file = type === 'script' ? 'code.py' : 'alias.csv'
  if (type === 'link') symlinkSync(join(folder, 'internal/a.csv'), join(folder, file))
  if (type === 'hardlink') linkSync(join(folder, 'internal/a.csv'), join(folder, file))
  await plan({ ...data, items: [{ ...measured, files: [file] }], selectedIds: ['policy'] })
  expect((await report()).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

const routing = { input: ['ticket'], answer: 'expected', current: 'route' }
const projected = { ...measured, ...routing, files: ['copy.csv'] }

function routingBrief(count = 100, input = routing.input) {
  const rows = Array.from({ length: count }, (_, i) => `T${String(i)},policy,${String(i).padStart(6, '0')},yes,no`)
  writeFileSync(join(folder, 'routing.csv'), ['ticket,policy,retrieved,expected,route', ...rows].join('\n'))
  writeBrief(folder, {
    ...routing, input, goal: 'Route tickets', data: 'routing.csv', split_by_time: 'retrieved',
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 20, chosen_by: 'user' }],
  })
}

it.each([
  ['unchanged source', { ...projected, files: ['routing.csv'] }, ''],
  ['projected acceptance', projected, 'ticket,expected,route\nT90,yes,no'],
  ['reordered self-test', projected, 'route,ticket,expected\nyes,T2,yes\nyes,T80,yes'],
  ['renamed roles in a second table', { ...measured, files: ['internal/a.csv', 'copy.csv'] }, 'prediction,request,reference\nno,T90,yes'],
  ['unselected reference in an export', { ...review, id: 'policy', files: ['copy.csv'] }, 'expected,ticket\nyes,T90'],
] as const)('keeps %s samples out of the report card and job', async (_name, item, content) => {
  const { plan, report, ask, commands, logs } = await host()
  routingBrief()
  writeBrief(folder, { minutes: 2 })
  writeFileSync(join(folder, 'copy.csv'), content)
  await plan({ ...data, items: [item], selectedIds: ['policy'] })
  expect((await report()).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
  expect(JSON.stringify(logs)).not.toMatch(/T80|T90/u)
})

it('allows train-only rows and independent pairs with a shared input or reference, then rechecks after approval', async () => {
  const { plan, report, ask, commands } = await host()
  routingBrief()
  const copy = join(folder, 'copy.csv')
  writeFileSync(copy, 'ticket,expected,route\nT2,yes,no\nnew,yes,no\nT90,no,no')
  await plan({ ...data, items: [projected], selectedIds: ['policy'] })
  ask.mockImplementationOnce(async () => {
    writeFileSync(copy, 'ticket,expected,route\nT90,yes,no')
    return 'allowed-once'
  })
  expect((await report()).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(ask).toHaveBeenCalledOnce()
  expect(commands).toEqual([])
})

it('checks the full input tuple across reordered columns and report rows', async () => {
  const { plan, report, ask, commands } = await host(1024 * 1024)
  routingBrief(10_000, ['ticket', 'policy'])
  const copy = join(folder, 'copy.csv')
  const rows = Array.from({ length: 10_000 }, (_, i) => `other,T${String(i)},yes,no`)
  const independent = ['policy,ticket,expected,route', ...rows].join('\n')
  writeFileSync(copy, independent)
  await plan({ ...data, items: [{ ...projected, input: ['policy', 'ticket'] }], selectedIds: ['policy'] })
  ask.mockResolvedValueOnce('rejected')
  expect((await report()).error?.info?.code).toBe('APPROVAL_REJECTED')
  writeFileSync(copy, independent + '\npolicy,T9999,yes,no')
  expect((await report()).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(ask).toHaveBeenCalledOnce()
  expect(commands).toEqual([])
})

it('requires the missing original for matching fields without blocking an unrelated report', async () => {
  const { plan, report, ask, commands } = await host()
  routingBrief()
  rmSync(join(folder, 'routing.csv'))
  writeFileSync(join(folder, 'copy.csv'), 'ticket,expected,route\nT90,yes,no')
  await plan({ ...data, items: [projected, { ...measured, id: 'other' }], selectedIds: ['policy', 'other'] })
  expect((await report()).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(ask).not.toHaveBeenCalled()
  ask.mockResolvedValueOnce('rejected')
  expect((await report({ ...start, id: 'other' })).error?.info?.code).toBe('APPROVAL_REJECTED')
  expect(ask).toHaveBeenCalledOnce()
  expect(commands).toEqual([])
})

it.each(['counts', 'reload', 'binding', 'release'])('keeps a mismatched %s receipt unconfirmed', async (mismatch) => {
  const { control, jobs, item, plan, report } = await host()
  control.mismatch = mismatch
  await plan(data)
  await report()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed' })
  expect(item('policy')?.status).toBe('pending')
  expect(item('policy')?.report).toBeUndefined()
})

it('recovers a lost call without a second approval or submission, rejecting a modified order', async () => {
  const { ask, control, commands, jobs, plan, report, item, orderPath } = await host()
  control.lost = true
  await plan(data)
  await report()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed' })
  expect(item('policy')?.status).toBe('pending')
  const order = readFileSync(orderPath())
  writeFileSync(orderPath(), '{}')
  const follow = { ...start, action: 'follow' }
  expect((await report(follow)).error?.info?.code).toBe('RECORD_DAMAGED')
  writeFileSync(orderPath(), order)
  expect((await report(follow)).isError).toBeFalsy()
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(commands).toEqual(['start', 'follow'])
  expect(ask).toHaveBeenCalledOnce()
  expect(item('policy')?.status).toBe('done')
})

it.each(['cancel', 'stop', 'unconfirmed', 'dispose', 'job_kill', 'custom'])('handles %s while a report is running', async (action) => {
  const { control, commands, jobs, plan, report, item } = await host()
  control.hold = true
  control.stopFails = action === 'unconfirmed'
  await plan(data)
  await report()
  expect(item('policy')?.status).toBe('running')
  if (action === 'stop') expect((await report({ ...start, action: 'stop' })).isError).toBeFalsy()
  else if (action === 'job_kill') jobs.cancels[0]!()
  else if (action === 'custom') jobs.cancels[0]!('stop this job')
  else jobs.cancels[0]!(action === 'dispose' ? 'host shutdown' : 'cancelled by the user')
  const outcome = await jobs.outcomes[0]
  const confirmed = action !== 'dispose' && action !== 'unconfirmed'
  expect(item('policy')?.status).toBe(confirmed ? 'stopped' : 'pending')
  expect(outcome?.status).toBe(action === 'unconfirmed' ? 'failed' : 'killed')
  expect(commands).toEqual(action === 'dispose' ? ['start'] : ['start', 'stop'])
  expect(JSON.stringify(outcome)).not.toContain('private-')
})

it('keeps a prior pending version addressable and permits another item to run while it waits', async () => {
  const { control, commands, jobs, logs, plan, report, item } = await host()
  const prior = { ...task, id: 'decision', dependsOn: ['policy'] }
  await plan({ ...data, items: [prior, measured, review] })
  control.lost = true
  await report()
  await jobs.outcomes[0]
  control.lost = false
  await plan({ revision: 1, items: [{ id: 'policy', renew: true }] })
  const text = JSON.stringify(logs.at(-1)?.message.content)
  expect(text.indexOf('decision')).toBeLessThan(text.indexOf('policy'))
  expect(text).toContain('priorCalls')
  expect(item('policy', 2)).toMatchObject({ status: 'blocked', missing: ['policy v1'] })
  expect((await report({ ...start, version: 2 })).error?.info?.code).toBe('RUN_ACTIVE')
  control.hold = true
  await report({ ...start, action: 'follow' })
  expect(item('policy')?.status).toBe('running')
  control.hold = false
  await report({ ...start, id: 'handoff' })
  expect(await jobs.outcomes[2]).toMatchObject({ status: 'completed' })
  expect(item('handoff')?.status).toBe('done')
  await report({ ...start, action: 'stop' })
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'killed' })
  expect(item('policy')?.status).toBe('stopped')
  expect(item('policy', 2)?.status).toBe('ready')
  expect(commands).toEqual(['start', 'follow', 'start', 'stop'])
})

it('isolates a terminal error and requires an explicit new version for another attempt', async () => {
  const { control, jobs, logs, plan, report, item } = await host()
  await plan(data)
  control.unreadable = true
  await report()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed' })
  expect(item('policy')?.status).toBe('failed')
  expect((await report()).error?.info?.code).toBe('RUN_ACTIVE')
  expect((await plan({ revision: 1, items: [{ id: 'policy' }] })).error?.info?.code).toBe('BRIEF_INVALID')
  control.unreadable = false
  await plan({ revision: 1, items: [{ id: 'policy', renew: true }] })
  await report({ ...start, version: 2 })
  await jobs.outcomes[1]
  expect(item('policy', 2)?.status).toBe('done')
  expect(item('policy')?.status).toBe('failed')
  expect(JSON.stringify(logs)).not.toContain('private-error')
})

it('rejects forged ambiguous project history before displaying or executing a report', async () => {
  const { ask, commands, plan, report } = await host()
  await plan(data)
  const record = join(folder, '.eidolon', 'project.jsonl')
  const entries = readFileSync(record, 'utf8').trimEnd().split('\n')
  writeFileSync(record, [...entries, entries.at(-1), ''].join('\n'))
  expect((await plan()).error?.info?.code).toBe('RECORD_DAMAGED')
  expect((await report()).error?.info?.code).toBe('RECORD_DAMAGED')
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

async function playground() {
  const tools = await host()
  const { store, registry, workspaceId } = await projectHost(ctx, root)
  const sessionId = tools.agent.id
  registry.owners.set(sessionId, workspaceId)
  ctx.provide('workingDirectory', { get: () => folder, host: () => undefined })
  const make = (name: string) => store.create({ sessionId, workspaceId, name, operationId: randomUUID() })
  const a = await make('A')
  const b = await make('B')
  const prompt = { text: projectReference(a) }
  Object.assign(tools.session, {
    id: sessionId,
    deriveMessages: () => [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: prompt.text }] }],
  })
  const select = (project = a) => {
    const current = store.get(project.projectId)!
    prompt.text = projectReference(current)
    return { projectId: current.projectId, projectRevision: current.revision }
  }
  return { ...tools, a, b, store, registry, sessionId, prompt, select }
}

it('requires the unique user-sent project and revision and retains immutable decisions without creating C1 files', async () => {
  const { a, b, store, registry, sessionId, plan, logs, prompt, select } = await playground()
  const target = select()
  const denied = { name: 'TrainingError', code: 'BRIEF_OUTDATED' }
  expect((await plan(data)).error?.info).toEqual(denied)
  expect((await plan({ ...data, ...target, projectId: b.projectId })).error?.info).toEqual(denied)
  prompt.text += ' ' + projectReference(b)
  expect((await plan({ ...data, ...target })).error?.info).toEqual(denied)
  prompt.text = 'please continue'
  expect((await plan({ ...data, ...target })).error?.info).toEqual(denied)
  select()
  expect((await plan({ ...data, ...target })).error).toBeUndefined()
  expect(logs.at(-1)?.meta).toEqual({
    eidolonTraining: { projectId: a.projectId, version: 1, plan: true },
    eidolonArtifacts: { format: 1, commitId: store.get(a.projectId)?.commitId, kinds: ['plan'] },
  })
  expect((await plan({ revision: 1, goal: 'Second', ...target })).error?.info).toEqual(denied)
  const previous = store.get(a.projectId)!
  expect((await plan({ revision: 1, goal: 'Second', ...select() })).error).toBeUndefined()
  expect(store.get(a.projectId, previous.commitId)?.entries).toHaveLength(1)
  expect(store.get(a.projectId)?.entries).toHaveLength(2)
  expect(store.get(b.projectId)?.entries).toEqual([])
  registry.archivedSessionIds.push(sessionId)
  expect((await plan({ ...select() })).error?.info).toEqual(denied)
  expect(existsSync(join(folder, '.eidolon'))).toBe(false)
})

it('delivers a single baseline from a new plan in the same turn without a training brief or split', async () => {
  const { a, store, plan, report, select, prompt, session, jobs, commands, ask } = await playground()
  ctx.provide('agents', { turnBoundaryOf: () => ({ openTurnStartSeq: 1 }) })
  Object.assign(session, {
    deriveMessages: () => [{ role: 'user', id: 'first', source: { kind: 'user' }, content: [{ type: 'text', text: prompt.text }] }],
  })
  prompt.text = 'Compare the recorded predictions.'
  expect((await plan()).error?.info).toMatchObject({ code: 'BRIEF_OUTDATED' })
  expect(store.get(a.projectId)?.entries).toEqual([])
  expect(ask).not.toHaveBeenCalled()
  const target = select()
  expect((await plan(target)).error).toBeUndefined()
  const baseline = {
    ...measured, files: ['internal/a.csv'], unit: 'request', question: 'How often do predictions agree?',
    criteria: 'Count matches and mismatches on retained requests.',
  }
  expect((await plan({ ...target, revision: 0, goal: 'Measure agreement', items: [baseline], selectedIds: [baseline.id] })).error).toBeUndefined()
  expect((await report({ ...start, ...target })).error).toBeUndefined()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(ask).toHaveBeenCalledOnce()
  expect(commands).toEqual(['start'])
  expect(store.get(a.projectId)?.entries.map(row => row.kind)).toEqual(['plan', 'report', 'report-end'])
  expect((await plan({ revision: 1, goal: 'Second', ...target })).error?.info).toMatchObject({ code: 'BRIEF_OUTDATED' })
})

it('publishes the approved report order once and pins its receipt even after unlinking', async () => {
  const { a, b, store, sessionId, plan, report, select, commands, jobs, control, ask } = await playground()
  const gate = Promise.withResolvers<void>()
  control.beforeReceipt = gate.promise
  expect((await plan({ ...data, ...select() })).error).toBeUndefined()
  const published = vi.spyOn(store, 'publishReceipt')
  const send = await report({ ...start, ...select() })
  expect(send.error).toBeUndefined()
  expect(ask).toHaveBeenCalledWith(expect.objectContaining({
    reason: expect.stringContaining(`Workspace "Workspace" · Project "A" · ${a.projectId} · r2`),
  }))
  expect(commands).toEqual(['start'])
  await store.link({ projectId: a.projectId, revision: store.get(a.projectId)!.revision, sessionId, linked: false })
  gate.resolve()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(published).toHaveBeenCalledOnce()
  expect(store.get(a.projectId)?.entries.map(row => row.kind)).toEqual(['plan', 'report', 'report-end'])
  expect(store.get(a.projectId)?.entries.at(-1)).toMatchObject({ releaseDigest: expect.stringMatching(/^[a-f0-9]{64}$/u) })
  expect(store.get(b.projectId)?.entries).toEqual([])
  expect(existsSync(join(folder, '.eidolon'))).toBe(false)
})

it('revokes a pending confirmation when its Session is unlinked before dispatch', async () => {
  const { a, store, sessionId, plan, report, select, commands, jobs, ask } = await playground()
  await plan({ ...data, ...select() })
  ask.mockImplementationOnce(async () => {
    await store.link({ projectId: a.projectId, revision: 2, sessionId, linked: false })
    return 'allowed-once'
  })
  expect((await report({ ...start, ...select() })).error?.info).toEqual({ name: 'TrainingError', code: 'BRIEF_OUTDATED' })
  expect(commands).toEqual([])
  expect(jobs.outcomes).toEqual([])
  expect(store.get(a.projectId)?.entries).toHaveLength(1)
})
