import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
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
import { reusableAssets } from '../src/train/assets.ts'
import { observe } from '../src/train/observation.ts'
import { writeBrief } from '../src/train/operations.ts'
import { TrainingRecord } from '../src/train/record.ts'
import { Reports } from '../src/train/reports.ts'
import { registerWorkTools } from '../src/train/work-tools.ts'
import { openRecord, playgroundHost } from './playground-host.ts'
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
  folder = join(root, 'record')
  mkdirSync(join(folder, 'internal'), { recursive: true })
  writeFileSync(join(folder, 'internal/a.csv'), source)
  writeFileSync(join(folder, 'b.jsonl'), '{"request":"private-content","reference":"ok","prediction":"ok"}\n')
})
afterEach(async () => {
  await ctx.fiber.dispose()
  rmSync(root, { recursive: true, force: true })
})

let current: () => TrainingRecord

async function host(maxReportBytes = 4096) {
  const jobs = new Jobs()
  const commands: string[] = []
  const launchKeys: (string | undefined)[] = []
  const autoCompute = vi.fn<() => AbortSignal | undefined>()
  const control = {
    beforeReceipt: Promise.resolve(), identity: { ...account }, hold: false, lost: false, interrupt: '', stopFails: false, mismatch: '', unreadable: false, available: true,
  }
  const python: EidolonInfra['python'] = async ([program, action, path], { signal, onLine, loginKey }) => {
    if (program.endsWith('identity.py')) {
      onLine(JSON.stringify(control.identity))
      return { exitCode: 0, stderr: '' }
    }
    commands.push(action!)
    launchKeys.push(loginKey)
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
      emit('preparing')
      if (control.interrupt === 'preparing') return { exitCode: 1, stderr: 'private-error' }
      writeFileSync(file('.app'), 'ap-test')
      emit('deployed')
      if (control.interrupt === 'deployed') return { exitCode: 1, stderr: 'private-error' }
      emit('submitting')
      if (control.lost) return { exitCode: 1, stderr: 'private-error' }
    }
    writeFileSync(file('.call'), 'fc-test')
    emit('submitted')
    if (control.interrupt) {
      emit(control.interrupt)
      emit('unreachable')
      emit('preparing')
      emit('private-diagnostic')
      return { exitCode: 1, stderr: 'private-error' }
    }
    if (control.hold) {
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      return { exitCode: null, stderr: 'private-aborted' }
    }
    await control.beforeReceipt
    const report = order.current ? { ...scores, correct: 1, wrong: 1, compared: 2 } : { ...scores }
    if (control.mismatch === 'counts') report.rows = 100
    if (control.mismatch === 'reload') report.reloaded = false
    const partial = control.mismatch === 'partial'
    const experiment = {
      files: [{ path: 'metrics.json', bytes: 19, digest: 'a'.repeat(64) },
        ...partial ? [] : [{ path: control.mismatch === 'extra' ? 'secret' : 'model.bin', bytes: 2, digest: 'b'.repeat(64) }]],
      missing: partial ? ['model.bin'] : [], metrics: [{ name: 'gain', value: 0.25 }], reloaded: control.mismatch !== 'reload',
    }
    const result = {
      run: order.run, local: control.mismatch === 'binding' ? 'stale' : order.local, seconds: 3,
      ...control.unreadable ? { error: 'invalid-data', detail: 'private-error' } : order.kind === 'experiment' ? { experiment } : { report },
    }
    writeFileSync(file('.result.json'), JSON.stringify(result))
    release()
    emit('finished')
    return { exitCode: 0, stderr: 'private-diagnostic' }
  }
  const settings = {
    home: join(root, 'private-orders'), maxReportBytes, maxViewBytes: 64 * 1024, reportSeconds: 300, cpuCores: 1, cpuMemoryMiB: 1024,
    maxExperimentGpus: 1, gpuCores: 2, gpuMemoryMiB: 4096,
  }
  const reports = new Reports({ python, available: () => control.available, autoCompute }, jobs, settings)
  const logs: SessionEventMap['tool/result'][] = []
  const { registry, workspaceId, store } = await playgroundHost(ctx, root)
  const sessionId = brandString<SessionId>('test')
  registry.owners.set(sessionId, workspaceId)
  ctx.provide('workingDirectory', { get: () => folder, host: () => undefined })
  const session = {
    id: sessionId, header: {}, deriveMessages: () => [],
    append(type: string, event: SessionEventMap['tool/result']) {
      if (type === 'tool/result') logs.push(event)
      return { seq: logs.length }
    },
  }
  const agent = Object.assign({} as Agent, { id: 'test', ctx, session })
  const ask = vi.fn(async (_card: { reason: string }) => 'allowed-once')
  ctx.provide('approval', { request: ask })
  ctx.provide('systemPrompt', { tools: () => {} })
  await ctx.plugin(Tools).await()
  ctx.tools.setRoot(new NativeToolRegistry())
  registerWorkTools(ctx, reports, () => folder)
  const call = async (name: string, args: object) => {
    const result = await ctx.tools.execute({
      agent, calls: [{ type: 'tool-call', id: randomUUID() as ToolExecution['callId'], name, arguments: JSON.stringify(args) }],
      signal: new AbortController().signal, log: { turn: 1, step: logs.length },
    })
    return result.results[0]!.result
  }
  const plan = (args: object = {}) => call('train_plan', args)
  const nextStep = async (facts: object) => {
    expect((await plan({ advise: facts })).isError).toBeFalsy()
    const { message, meta } = logs.at(-1)!
    expect(meta).toBeNull()
    const part = message.content[0]!
    if (part.type !== 'text') throw new Error('Expected an advice result')
    return JSON.parse(part.text)
  }
  const report = (args: object = start) => call('train_report', args)
  const record = () => openRecord(store, workspaceId, sessionId, folder)
  current = record
  const item = (id: string, version = 1) => reports.summary(record())!.items.find(value => value.id === id && value.version === version)
  const orderPath = () => join(settings.home, record().id, item('policy')!.run + '.json')
  return { store, sessionId, registry, agent, session, ask, control, commands, jobs, logs, plan, nextStep, report, record, item, orderPath, autoCompute, launchKeys }
}

const experiment = {
  id: 'policy', title: 'Compare variants', question: 'Which change helps?', deliverable: 'experiment',
  files: ['main.py', 'src/model.py'], experiment: { entry: 'main.py', seconds: 45, gpus: 1, outputs: ['metrics.json', 'model.bin'], packages: ['example==1.2'] },
}
const custom = { revision: 0, goal: experiment.title, items: [experiment], selectedIds: [experiment.id] }
function inputs() {
  mkdirSync(join(folder, 'src'))
  for (const name of experiment.files) writeFileSync(join(folder, name), 'raise RuntimeError("private-do-not-run")')
}

it('reviews an unknown task, exact scope and missing evidence without writes, approval or duplicate cards', async () => {
  const { store, sessionId, plan, nextStep, ask, commands } = await host()
  const review = nextStep
  expect(await review({ goal: 'fit', evidence: ['table', 'reference'] })).toMatchObject({ route: 'proposal', revision: 0 })
  expect(await review({ goal: 'fit', evidence: ['table', 'reference', 'text-input'] })).toMatchObject({ route: 'specialist' })
  expect(await review({ goal: 'fit', evidence: ['table', 'reference', 'text-input', 'program'] })).toMatchObject({ route: 'experiment' })
  expect(store.get(sessionId)).toBeUndefined()
  await plan(custom)
  const scope = { goal: 'evaluate', id: 'policy', version: 1, execute: true }
  expect(await review(scope)).toMatchObject({ route: 'request', current: true, selectedIds: ['policy'] })
  expect((await plan({ advise: scope, revision: 1, goal: 'ignore' })).isError).toBe(true)
  await plan({ revision: 1, items: [{ id: 'policy', missing: ['reference set'] }] })
  expect(await review(scope)).toMatchObject({ route: 'resolve', current: false, target: { version: 1 } })
  expect(await review({ ...scope, version: 2 })).toMatchObject({ route: 'review', target: { missing: ['reference set'] } })
  expect(await review({ ...scope, version: 3 })).toMatchObject({ route: 'resolve' })
  expect(store.get(sessionId)?.revision).toBe(2)
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

it.each(['report', 'experiment'])('authorizes a %s without prompting, keeps the original login private and asks again after revocation', async kind => {
  const { plan, report, commands, ask, jobs, logs, orderPath, autoCompute, control, launchKeys } = await host()
  const loginKey = 'ac'.repeat(32)
  Object.assign(control.identity, { loginKey })
  const authorization = new AbortController()
  autoCompute.mockReturnValue(authorization.signal)
  inputs()
  const selected = kind === 'experiment' ? experiment : measured
  await plan({ ...data, items: [selected, review] })
  expect((await report()).error).toBeUndefined()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(ask).not.toHaveBeenCalled()
  expect(launchKeys).toEqual([loginKey])
  expect(JSON.stringify([logs, readFileSync(orderPath(), 'utf8')])).not.toContain(loginKey)
  authorization.abort()
  ask.mockResolvedValueOnce('rejected')
  expect((await report({ ...start, id: 'handoff' })).error?.info?.code).toBe('APPROVAL_REJECTED')
  expect(ask).toHaveBeenCalledOnce()
  expect(commands).toEqual(['start'])
})

it('keeps a failed experiment for an explicit retry and checks the current permission for each attempt', async () => {
  const { item, plan, report, commands, ask, jobs, autoCompute, control } = await host()
  inputs()
  Object.assign(control.identity, { loginKey: 'ab'.repeat(32) })
  const grant = new AbortController()
  autoCompute.mockReturnValue(grant.signal)
  control.mismatch = 'partial'
  await plan(custom)
  await report()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed' })
  expect(commands).toEqual(['start'])
  expect(ask).not.toHaveBeenCalled()
  const retry = { ...start, action: 'retry', retryOf: item('policy')?.run }
  grant.abort()
  ask.mockResolvedValueOnce('rejected')
  expect((await report(retry)).error?.info?.code).toBe('APPROVAL_REJECTED')
  expect(commands).toEqual(['start'])
  autoCompute.mockReturnValue(new AbortController().signal)
  control.mismatch = ''
  expect((await report(retry)).error).toBeUndefined()
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(item('policy')).toMatchObject({ status: 'done', attempts: [{ run: retry.retryOf, status: 'failed' }] })
  expect(ask).toHaveBeenCalledOnce()
  expect(commands).toEqual(['start', 'start'])
})

it('refuses a new experiment when the automatic grant is replaced during preparation', async () => {
  const { plan, report, commands, ask, autoCompute, control } = await host()
  Object.assign(control.identity, { loginKey: 'ab'.repeat(32) })
  autoCompute.mockImplementation(() => new AbortController().signal)
  inputs()
  await plan(custom)
  expect((await report()).error?.info?.code).toBe('BRIEF_OUTDATED')
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

it('closes a queued experiment without submitting if authorization ends while saving the order', async () => {
  const { plan, report, commands, store, ask, jobs, autoCompute, control, item } = await host()
  Object.assign(control.identity, { loginKey: 'ab'.repeat(32) })
  const grant = new AbortController()
  autoCompute.mockReturnValue(grant.signal)
  inputs()
  await plan(custom)
  const publish = store.publish.bind(store)
  vi.spyOn(store, 'publish').mockImplementationOnce(async request => {
    const result = await publish(request)
    grant.abort()
    return result
  })
  expect((await report()).error).toBeUndefined()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed', detail: expect.stringContaining('revoked') })
  expect(item('policy')?.status).toBe('failed')
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

it('plans before code exists and binds one approval to the actual files and compute', async () => {
  const { plan, report, item, commands, ask, logs } = await host()
  expect((await plan(custom)).isError).toBeFalsy()
  expect(item('policy')).toMatchObject({ status: 'ready', experiment: experiment.experiment })
  expect((await report()).isError).toBe(true)
  expect(ask).not.toHaveBeenCalled()
  inputs()
  ask.mockResolvedValueOnce('rejected')
  expect((await report()).error?.info?.code).toBe('APPROVAL_REJECTED')
  const card = ask.mock.calls[0]![0].reason
  for (const name of ['main.py', 'src/model.py', 'example==1.2', 'model.bin', '1 GPU', '45 s', 'Cost unknown']) expect(card).toContain(name)
  ask.mockImplementationOnce(async () => {
    writeFileSync(join(folder, 'main.py'), 'changed')
    return 'allowed-once'
  })
  expect((await report()).error?.info?.code).toBe('BRIEF_OUTDATED')
  expect(item('policy')?.run).toBeUndefined()
  expect(commands).toEqual([])
  expect(JSON.stringify(logs)).not.toContain('private-do-not-run')
})

it('reattaches after reopening SQLite, rejects duplicate dispatch and indexes verified program output', async () => {
  const first = await host()
  inputs()
  first.control.lost = true
  await first.plan(custom)
  await first.report()
  expect(await first.jobs.outcomes[0]).toMatchObject({ detail: expect.stringContaining('Input transfer or submission') })
  const run = first.item('policy')!.run!
  expect(first.item('policy')).toMatchObject({ status: 'pending', stage: 'deployed' })
  await ctx.fiber.dispose()
  ctx = new Context()
  const { report, jobs, item, store, sessionId, ask, commands } = await host()
  expect(item('policy')).toMatchObject({ run, status: 'pending', stage: 'deployed' })
  expect((await report()).error?.info?.code).toBe('RUN_ACTIVE')
  expect((await report({ ...start, action: 'retry', retryOf: run })).isError).toBe(true)
  expect((await report({ ...start, action: 'follow' })).isError).toBeFalsy()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(item('policy')).toMatchObject({ run, status: 'done', result: { run, metrics: [{ name: 'gain', value: 0.25 }] } })
  expect(item('policy')?.stage).toBeUndefined()
  expect(reusableAssets(store.get(sessionId)!)).toMatchObject([{ run, summary: { type: 'experiment', files: 2, metrics: 1 } }])
  expect(ask).not.toHaveBeenCalled()
  expect([...first.commands, ...commands]).toEqual(['start', 'follow'])
})

it.each(['partial', 'stopped'])('keeps a %s attempt, accepts only an unchanged approved retry and pins both runs', async reason => {
  const { report, plan, item, jobs, control, ask, store, sessionId, nextStep, record } = await host()
  inputs()
  control.mismatch = reason
  control.hold = reason === 'stopped'
  await plan(custom)
  await report()
  if (control.hold) await report({ ...start, action: 'stop' })
  await jobs.outcomes[0]
  const previous = item('policy')!
  expect(previous.status).toBe(reason === 'partial' ? 'failed' : 'stopped')
  if (!control.hold) expect(previous.result?.missing).toEqual(['model.bin'])
  expect(reusableAssets(store.get(sessionId)!)).toEqual([])
  control.mismatch = ''
  control.hold = false
  const retry = { ...start, action: 'retry', retryOf: previous.run }
  expect((await report({ ...retry, retryOf: 'wrong' })).isError).toBe(true)
  const path = join(folder, 'main.py')
  const prior = readFileSync(path)
  writeFileSync(path, 'changed')
  expect((await report(retry)).error?.info?.code).toBe('BRIEF_OUTDATED')
  writeFileSync(path, prior)
  expect(ask).toHaveBeenCalledOnce()
  expect((await report(retry)).isError).toBeFalsy()
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(item('policy')).toMatchObject({ version: 1, status: 'done', attempts: [{ run: previous.run, status: previous.status }] })
  expect(item('policy')?.run).not.toBe(previous.run)
  expect(reusableAssets(store.get(sessionId)!)).toHaveLength(1)
  const finding = (run: string) => plan({ revision: 1, items: [{
    ...design('first-attempt', 'What failed?', [{ id: previous.id, version: 1, role: 'original', relation: 'use', run }]),
    why: 'No remaining budget', decision: { verdict: 'unresolved', conclusion: 'Original attempt incomplete', uncertainty: 'Cause unknown', action: 'stop' },
  }] })
  expect((await finding('report-' + randomUUID())).isError).toBe(true)
  expect((await finding(previous.run!)).isError).toBeFalsy()
  expect(item('first-attempt')?.sources?.[0]?.run).toBe(previous.run)
  const latest = item('policy')!.run!
  const compare = (runs: string[]) => plan({ revision: 2, items: [
    design('compare', 'Compare attempts', runs.map(run => ({
      id: 'policy', version: 1, relation: 'compare', role: 'output', run,
    }))),
  ] })
  expect((await compare([latest, latest])).isError).toBe(true)
  expect((await compare([previous.run!, latest])).isError).toBeFalsy()
  expect(item('compare')?.sources?.map(row => row.run)).toEqual([previous.run, latest])
  const exact = { id: 'policy', version: 1, run: previous.run }
  for (const goal of ['stop', 'retry']) {
    expect(await nextStep({ goal, ...exact, execute: true })).toMatchObject({ route: 'resolve', current: false, target: { run: previous.run } })
  }
  const isolated = await plan({ lookup: exact })
  expect(isolated.isError).toBeFalsy()
  expect(JSON.stringify(isolated.content)).toContain(previous.run)
  expect(JSON.stringify(isolated.content)).not.toContain(latest)
  expect((await plan({ lookup: { ...exact, run: 'unavailable' } })).isError).toBe(true)
  const old = await nextStep({ goal: 'status', ...exact })
  expect(old).toMatchObject({ route: 'read', current: false, target: { status: previous.status, run: previous.run } })
  if (reason === 'partial') expect(old.target.missingOutputs).toEqual(['model.bin'])
  const reopened = record()
  expect(reopened.work.latest.get('compare')?.item.sources?.map(row => row.run)).toEqual([previous.run, latest])
  expect(ask).toHaveBeenCalledTimes(2)
})

it('does not let a delayed stop for the first attempt cancel an authorized retry', async () => {
  const { report, plan, item, jobs, control, commands } = await host()
  inputs()
  control.mismatch = 'partial'
  await plan(custom)
  await report()
  await jobs.outcomes[0]
  const retryOf = item('policy')!.run
  control.hold = true
  await report({ ...start, action: 'retry', retryOf })
  const stop = { ...start, action: 'stop' }
  expect((await report({ ...stop, run: retryOf })).error?.info?.code).toBe('BRIEF_OUTDATED')
  expect((await report(stop)).error?.info?.code).toBe('BRIEF_OUTDATED')
  const run = item('policy')!.run
  expect((await report({ ...start, action: 'follow', run })).isError).toBeFalsy()
  expect(commands).toEqual(['start', 'start'])
  expect((await report({ ...stop, run })).isError).toBeFalsy()
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'killed' })
  expect(commands).toEqual(['start', 'start', 'stop'])
})

it.each(['extra', 'reload', 'release', 'binding'])('withholds a custom receipt with invalid %s evidence', async mismatch => {
  const { report, plan, item, jobs, control } = await host()
  inputs()
  control.mismatch = mismatch
  await plan(custom)
  await report()
  await jobs.outcomes[0]
  expect(item('policy')?.status).toBe('pending')
  expect(item('policy')?.result).toBeUndefined()
})

it.each([
  ['outputs/', ['main.py'], 'Check items.1.experiment.entry'],
  ['script.py', ['script.py', 'outputs/'], 'Check items.1.files.1'],
  ['outputs/script.py', ['outputs/script.py'], 'Check policy. Move experiment.entry outside outputs/'],
  ['script.py', ['script.py', 'outputs/data.csv'], 'Check policy. Move files[1] outside outputs/'],
  ['main.py', ['src/main.py'], 'Check policy. Include the exact experiment.entry path in files'],
] as const)('locates the invalid field for %s without saving any part of the edit', async (entry, files, hint) => {
  const { plan, record, ask } = await host()
  await plan(custom)
  const head = record().commitId
  const result = await plan({ revision: 1, items: [review, { id: experiment.id, files, experiment: { ...experiment.experiment, entry } }] })
  expect(result.error?.info).toEqual({ name: 'TrainingError', code: 'BRIEF_INVALID' })
  expect(result.content).toEqual([{ type: 'text', text: expect.stringContaining(`No change saved. ${hint}`) }])
  expect(record().commitId).toBe(head)
  expect(ask).not.toHaveBeenCalled()
})

it('rejects unsafe paths, ambiguous filenames, unpinned packages and resource overruns before asking', async () => {
  const { plan, report, commands, ask } = await host()
  inputs()
  for (const edit of [{ outputs: ['../secret'] }, { outputs: ['a', 'a/b'] }, { packages: ['--extra-index-url'] }]) {
    expect((await plan({ ...custom, items: [{ ...experiment, experiment: { ...experiment.experiment, ...edit } }] })).isError).toBe(true)
  }
  await plan({ ...custom, items: [{ ...experiment, experiment: { ...experiment.experiment, gpus: 2 } }] })
  expect((await report()).error?.info?.code).toBe('BRIEF_INVALID')
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

const design = (id: string, title: string, sources?: object[]) => ({
  id, title, question: 'How will we compare the candidates?', deliverable: 'proposal', sources,
})

it('keeps the inspected population and its zero row count in the plan summary', async () => {
  const { plan, record, logs } = await host()
  const inspection = { on: 'source', filters: 1 } as const
  await observe(record(), ['sample'], {
    title: 'sample.csv', digest: 'a'.repeat(64), inspection, measurements: [{ name: 'rows', value: 0 }],
  })
  await plan()
  const part = logs.at(-1)!.message.content[0]!
  if (part.type !== 'text') throw new Error('Expected summary')
  expect(JSON.parse(part.text)).toMatchObject({ observations: [{ inspection, rows: 0 }] })
})

it('pins a judgment to an exact measurement across reopen without granting execution rights', async () => {
  const { plan, report, record, logs, ask, commands, item, nextStep } = await host()
  const reading = { title: 'Replay', digest: 'a'.repeat(64), measurements: [{ name: 'latency', value: 9 }] }
  const scope = ['synthetic', 'private-scope']
  const first = await observe(record(), scope, reading)
  expect((await nextStep({ goal: 'inspect', id: first.id, version: 1 })).route).toBe('read')
  expect((await nextStep({ goal: 'inspect', evidence: ['measurements'] })).route).toBe('inspect')
  const head = record().commitId
  expect(await observe(record(), scope, reading)).toEqual(first)
  expect(record().commitId).toBe(head)
  const other = await observe(record(), ['other'], reading)
  expect(other.id).not.toBe(first.id)
  expect((await plan()).isError).toBeFalsy()
  const summary = logs.at(-1)!.message.content[0]!
  if (summary.type !== 'text') throw new Error('Expected summary')
  expect(JSON.parse(summary.text)).toMatchObject({ revision: 0, items: [], observations: [{ id: other.id }, { id: first.id }] })
  expect(summary.text).not.toContain('private-scope')
  const ref = { id: first.id, version: 1, relation: 'use', role: 'recording' }
  const decision = { verdict: 'supported', conclusion: 'Meets the bound', uncertainty: 'One device only', action: 'stop' }
  const result = { ...design('finding', 'End this round', [ref]), decision, why: 'The agreed threshold was reached' }
  const save = (edit: object) => plan({ revision: 0, goal: 'Check the limit', items: [{ ...result, ...edit }] })
  expect((await save({ sources: [] })).isError).toBe(true)
  expect((await save({ why: '' })).isError).toBe(true)
  expect((await save({ decision: { ...decision, verdict: undefined } })).isError).toBe(true)
  expect((await save({ sources: [{ ...ref, version: 2 }] })).isError).toBe(true)
  expect((await save({ decision: { ...decision, next: 'More work' } })).isError).toBe(true)
  expect((await save({ decision: { ...decision, action: 'wait' } })).isError).toBe(true)
  expect((await save({ id: first.id })).isError).toBe(true)
  expect((await save({})).isError).toBeFalsy()
  const review = logs.at(-1)!.message.content[0]!
  if (review.type !== 'text') throw new Error('Expected a research review')
  expect(JSON.parse(review.text).review.items).toEqual([{
    key: 'finding@1', verdict: 'supported', action: 'stop',
    sources: [{ key: first.id + '@1', kind: 'observation', measurements: reading.measurements }],
  }])
  expect((await plan({ revision: 1, selectedIds: [result.id] })).isError).toBe(true)
  expect((await plan({ revision: 1, items: [{ id: result.id, title: 'Replace' }] })).isError).toBe(true)
  expect((await report({ ...start, id: result.id })).isError).toBe(true)
  expect((await report({ ...start, id: first.id })).isError).toBe(true)
  const latest = await observe(record(), scope, { ...reading, digest: 'b'.repeat(64) })
  expect(latest).toMatchObject({ id: first.id, version: 2 })
  expect(record().work.revision).toBe(1)
  expect(item(result.id)).toMatchObject({ decision, sources: [ref], selected: false })
  expect((await plan({ lookup: { id: first.id, version: 1 } })).isError).toBeFalsy()
  const part = logs.at(-1)!.message.content[0]!
  if (part.type !== 'text') throw new Error('Expected exact check')
  expect(JSON.parse(part.text)).toEqual({ revision: 1, check: first })
  expect((await plan({ revision: 1, goal: 'A different limit', items: [design('new-limit', 'Check new limit')] })).isError).toBeFalsy()
  const changed = logs.at(-1)!.message.content[0]!
  if (changed.type !== 'text') throw new Error('Expected the new plan')
  expect(changed.text).not.toContain('Check the limit')
  expect(changed.text).not.toContain('originalGoal')
  expect(record().work.latest.get(result.id)?.item.version).toBe(1)
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

it('keeps a corrected judgment linked to its original and rejects duplicate publications', async () => {
  const { plan, item, record, commands, ask } = await host()
  const agreement = { ...design('terms', 'Agreed terms'), criteria: 'Retain the baseline when evidence is incomplete.' }
  await plan({ revision: 0, goal: 'Review', items: [agreement] })
  const terms = { id: 'terms', version: 1, relation: 'use', role: 'criteria' }
  const first = {
    ...design('conclusion', 'Conclusion', [terms]), why: 'The evidence is incomplete.',
    decision: { verdict: 'unresolved', action: 'stop', conclusion: 'Missing both records', uncertainty: 'No record' },
  }
  await plan({ revision: 1, items: [first] })
  const edit = await plan({ revision: 2, items: [first] })
  expect(edit.content).toEqual([{ type: 'text', text: expect.stringContaining('lookup') }])
  expect((await plan({ revision: 2, items: [{ ...first, id: 'copy' }] })).isError).toBe(true)
  expect(record().work.revision).toBe(2)
  const correction = { ...first, id: 'clarification', sources: [terms,
    { id: first.id, version: 1, relation: 'revise', role: 'corrected evidence count' }],
    decision: { ...first.decision, conclusion: 'Missing one record', uncertainty: 'Only one record' } }
  expect((await plan({ revision: 2, items: [correction] })).isError).toBeFalsy()
  const read = await plan({ lookup: { id: first.id, version: 1 } })
  expect(read.content).toEqual([{ type: 'text', text: expect.stringContaining('"correctedBy":["clarification@1"]') }])
  expect(item(first.id)?.decision).toEqual(first.decision)
  expect(record().work.selectedIds).toEqual([])
  expect(commands).toEqual([])
  expect(ask).not.toHaveBeenCalled()
})

it('locates misplaced properties, preserves the plan and never echoes rejected content', async () => {
  const { plan, logs, record } = await host()
  const base = { revision: 0, goal: 'Study', items: [design('sample', 'Inspect')] }
  expect((await plan({ ...base, sources: ['private'] })).isError).toBe(true)
  const messages = () => JSON.stringify(logs.at(-1)!.message.content)
  expect(messages()).toContain('unsupported fields at plan: sources')
  expect(messages()).not.toContain('private')
  expect((await plan({ ...base, items: [{ ...base.items[0], formatHint: 'private' }] })).isError).toBe(true)
  expect(messages()).toContain('items[0].formatHint')
  expect(messages()).not.toContain('private')
  expect((await plan({ ...base, selectedIds: ['sample'] })).isError).toBe(true)
  expect(messages()).toContain('Remove proposals from selectedIds')
  expect(record().work.revision).toBe(0)
  expect((await plan(base)).isError).toBeFalsy()
})

it.each([
  { goal: 'prepare', evidence: ['table', 'table-audit'], expected: 'data' },
  { goal: 'evaluate', evidence: ['table', 'reference', 'predictions', 'exact-match'], expected: 'baseline' },
  { goal: 'evaluate', evidence: ['table', 'reference', 'predictions', 'exact-match', 'program'], expected: 'experiment' },
])('follows advice for $expected from an initial question to one declined request', async ({ goal, evidence, expected }) => {
  const { nextStep, plan, report, commands, ask, logs, item } = await host()
  inputs()
  const first = await nextStep({ goal: 'design' })
  expect(first.route).toBe('proposal')
  const protocol = design('protocol', 'Check the evidence')
  await plan({ revision: first.revision, goal: 'Check service', items: [protocol] })
  const choice = await nextStep({ goal, evidence, id: protocol.id, version: 1 })
  const selected = [review, measured, experiment].find(row => row.deliverable === choice.route)!
  expect(selected.deliverable).toBe(expected)
  const sources = [{ id: choice.target.id, version: choice.target.version, role: 'protocol', relation: 'use' }]
  const invalid = [{ ...sources[0], version: 2 }]
  expect((await plan({ revision: choice.revision, items: [{ ...selected, sources: invalid }] })).isError).toBe(true)
  expect((await plan({ revision: choice.revision, items: [{ ...selected, sources }], selectedIds: [selected.id] })).isError).toBeFalsy()
  expect(item(selected.id)).toMatchObject({ sources, status: 'ready' })
  const scope = { goal, id: selected.id, version: 1 }
  expect((await nextStep(scope)).route).toBe('review')
  expect(ask).not.toHaveBeenCalled()
  const decision = await nextStep({ ...scope, execute: true })
  expect(decision.route).toBe('request')
  ask.mockResolvedValueOnce('rejected')
  const { id, version } = decision.target
  expect((await report({ id, version, action: 'start' })).error?.info?.code).toBe('APPROVAL_REJECTED')
  expect(ask).toHaveBeenCalledTimes(1)
  expect((await nextStep({ goal: 'status' })).route).toBe('resolve')
  expect(logs.map(row => row.meta).filter(meta => meta != null)).toMatchObject([
    { eidolonTraining: { plan: true, version: 1 } }, { eidolonTraining: { plan: true, version: 2 } },
  ])
  expect(item(selected.id)?.run).toBeUndefined()
  expect(commands).toEqual([])
})

it('pins alternatives, revisions and comparisons before any site connection and after reopening SQLite', async () => {
  const { plan, report, control, commands, ask, logs, item, record } = await host()
  control.available = false
  const origin = { id: 'study', version: 1, relation: 'use', role: 'protocol' }
  const original = { id: 'sample', version: 1, role: 'input' }
  const save = async (revision: number, ...items: object[]) => {
    expect((await plan({ revision, goal: 'Evaluate two models', items })).error).toBeUndefined()
  }
  await save(0, design('study', 'Compare existing models'))
  expect(logs[0]?.meta).toMatchObject({ eidolonTraining: { version: 1, plan: true }, eidolonArtifacts: { kinds: ['plan'] } })
  expect(item('study')).toMatchObject({ status: 'proposed', selected: false, missing: [], files: [] })
  await save(1, design('sample', 'A', [origin]))
  await save(2, design('other', 'B', [origin, { ...original, relation: 'replace' }]))
  await save(3, design('sample', 'A corrected', [{ ...original, relation: 'revise' }]))
  await save(4, design('parallel', 'Another correction', [{ ...original, relation: 'revise' }]))
  const sources = [{ ...original, version: 2, relation: 'compare' }, { ...original, id: 'other', relation: 'compare' }]
  await save(5, design('decision', 'Compare input coverage', sources))
  await save(6, { id: 'sample', title: 'A updated again' })
  expect(item('decision')).toMatchObject({ version: 1, sources })
  expect(record().brief).toBeUndefined()
  expect((await report({ ...start, id: 'study' })).error?.info).toEqual({ name: 'TrainingError', code: 'BRIEF_NOT_READY' })
  expect(commands).toEqual([])
  expect(ask).not.toHaveBeenCalled()
  await ctx.fiber.dispose()
  ctx = new Context()
  const reopened = await host()
  reopened.control.available = false
  expect(reopened.item('decision')).toMatchObject({ version: 1, sources })
  expect(reopened.item('other')?.sources?.[1]).toMatchObject({ ...original, relation: 'replace' })
  expect(reopened.item('parallel')?.sources?.[0]).toMatchObject({ ...original, relation: 'revise' })
  const list = await reopened.plan()
  expect(list.content).toEqual([{ type: 'text', text: expect.stringContaining('"earlier":[{"id":"sample","version":2,"title":"A corrected"},{"id":"sample","version":1,"title":"A"}]') }])
  const read = await reopened.plan({ lookup: { id: 'sample', version: 1 } })
  expect(read.content).toEqual([{ type: 'text', text: expect.stringContaining('"title":"A"') }])
  expect(reopened.record().work.revision).toBe(7)
  expect(reopened.commands).toEqual([])
})

it('keeps the compared versions fixed across role edits, historical review and a separately requested comparison', async () => {
  const { plan, item, record } = await host()
  await plan({ revision: 0, goal: 'Review', items: [design('one', 'One'), design('two', 'Two'), design('three', 'Three')] })
  const compared = (id: string) => ({ id, version: 1, relation: 'compare', role: 'alternative' })
  const pair = [compared('one'), compared('two')]
  await plan({ revision: 1, items: [design('pair', 'Pair', pair)] })
  const expanded = [...pair, compared('three')]
  for (const sources of [[], expanded, [compared('one'), compared('three')]]) {
    const rejected = await plan({ revision: 2, items: [{ id: 'pair', sources }] })
    expect(rejected.content).toEqual([{ type: 'text', text: expect.stringContaining('lookup') }])
  }
  expect((await plan({ lookup: { id: 'three', version: 1 } })).isError).toBeFalsy()
  expect(record().work.revision).toBe(2)
  const sources = [{ ...compared('two'), role: 'control' }, compared('one')]
  expect((await plan({ revision: 2, items: [{ id: 'pair', sources }, design('all', 'All', expanded)] })).isError).toBeFalsy()
  expect(item('pair', 2)?.sources).toEqual(sources)
  expect(item('all')?.sources).toEqual(expanded)
})

it('keeps choices separate from shared designs and asks for an exact source on a change of method or input', async () => {
  const { plan, item, record } = await host()
  await plan({ revision: 0, goal: 'Compare', items: [{ ...design('study', 'Protocol'), method: 'pairwise' }] })
  for (const fields of [{ method: 'grouped' }, { model: 'candidate' }, { files: ['alternative.csv'] }]) {
    const result = await plan({ revision: 1, items: [{ id: 'study', ...fields }] })
    expect(result.content).toEqual([{ type: 'text', text: expect.stringContaining('study@1') }])
  }
  expect(record().work.revision).toBe(1)
  const source = { id: 'study', version: 1, role: 'protocol', relation: 'revise' }
  const edit = { id: 'study', method: 'grouped', sources: [source] }
  expect((await plan({ revision: 1, items: [edit] })).isError).toBeFalsy()
  expect(item('study', 2)).toMatchObject({ method: 'grouped', sources: [source] })
  expect((await plan({ revision: 2, items: [{ ...edit, method: 'new' }] })).isError).toBe(true)
  expect(item('study')?.method).toBe('pairwise')
})

it('records proposed materials without reading them, granting access or inheriting files into an executable', async () => {
  const { plan, report, item, ask, record, commands } = await host()
  const choice = { ...design('choice', 'Potential input'), files: ['pending/unavailable.csv', 'check.py'] }
  const goal = 'Check evidence'
  const missingRevision = await plan({ goal, items: [choice] })
  expect(missingRevision.content).toEqual([{ type: 'text', text: expect.stringContaining('Every edit requires revision') }])
  expect(record().work.revision).toBe(0)
  expect((await plan({ revision: 0, goal, items: [choice] })).isError).toBeFalsy()
  expect(item('choice')).toMatchObject({ files: ['unavailable.csv', 'check.py'], status: 'proposed', selected: false })
  expect((await report({ ...start, id: 'choice' })).error?.info?.code).toBe('BRIEF_NOT_READY')
  const sources = [{ id: 'choice', version: 1, relation: 'use', role: 'input' }]
  const invalid = await plan({ revision: 1, items: [{ ...review, unit: undefined }] })
  expect(invalid.content).toEqual([{ type: 'text', text: expect.stringContaining('add unit') }])
  expect((await plan({ ...custom, revision: 1, goal, items: [{ ...experiment, sources }] })).isError).toBeFalsy()
  expect(item('policy')?.files).toEqual(['main.py', 'model.py'])
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

it('refuses unpublished sources, ambiguous changes and execution through proposal selection', async () => {
  const { plan, record, ask, commands } = await host()
  await plan({ revision: 0, goal: 'Reproduce a paper', items: [design('study', 'Study')] })
  const source = { id: 'study', version: 1, role: 'input', relation: 'compare' }
  const proposal = design('other', 'Alternative')
  for (const edit of [
    { selectedIds: ['study'] },
    { items: [{ ...task, dependsOn: ['study'] }] },
    { items: [{ ...task, id: 'study' }] },
    { items: [{ ...task, unit: undefined }] },
    { items: [{ ...proposal, files: ['../b.jsonl'] }] },
    { items: [{ ...proposal, input: ['request'] }] },
    { items: [{ ...proposal, sources: [source] }] },
    { items: [{ id: 'study', sources: [{ ...source, relation: 'replace' }] }] },
    { items: [{ ...proposal, sources: [source, { ...source, role: 'control' }] }] },
    { items: [{ ...proposal, sources: [{ ...source, relation: 'replace' }, { ...source, role: 'actual', relation: 'use' }] }] },
    { items: [{ id: 'study', title: 'Changed' }, { ...proposal, sources: [{ ...source, relation: 'use', version: 2 }] }] },
    { items: [{ ...proposal, sources: [{ ...source, relation: 'use', id: 'unknown' }] }] },
    { lookup: { id: 'study', version: 1 }, items: [proposal] },
  ]) {
    expect((await plan({ revision: 1, ...edit })).error?.info, JSON.stringify(edit)).toEqual({ name: 'TrainingError', code: 'BRIEF_INVALID' })
  }
  expect(record().work.revision).toBe(1)
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

it('serializes competing plan edits and rejects copying a reference into a Session without its source', async () => {
  const { store, plan, sessionId } = await host()
  await plan({ revision: 0, goal: 'Check a forecast', items: [design('study', 'Validation design')] })
  const initial = store.get(sessionId)!
  const decision = initial.entries[0]!
  if (decision.kind !== 'plan') throw new Error('Missing design')
  const item = decision.items[0]!
  const child = {
    ...item, id: brandString<typeof item.id>('future'), title: 'Holdout window',
    sources: [{ id: item.id, version: 1, role: 'protocol', relation: 'use' as const }],
  }
  const publish = (operationId: string, title: string) => store.publish({
    workspaceId: initial.workspaceId, sessionId, operationId, revision: 1, checkAccess: () => {},
    entries: [{ ...decision, revision: 2, items: [{ ...child, title }] }],
  })
  const operationId = randomUUID()
  const active = publish(operationId, 'Next week')
  const retry = publish(operationId, 'Next week')
  const other = publish(randomUUID(), 'Next month')
  await expect(other).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  expect((await retry).commitId).toEqual((await active).commitId)
  await expect(publish(operationId, 'Different')).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  const foreign = brandString<SessionId>('unrelated')
  await expect(store.publish({
    workspaceId: initial.workspaceId, sessionId: foreign, operationId: randomUUID(), revision: 0, checkAccess: () => {},
    entries: [{ ...decision, items: [child] }],
  })).rejects.toMatchObject({ code: 'PLAYGROUND_DAMAGED' })
  expect(store.get(foreign)).toBeUndefined()
  expect(store.get(sessionId)?.revision).toBe(2)
})

it('accepts a complete written standard in one edit and explains rejected fields before creating a revision', async () => {
  const { plan, report, item, commands, ask, record } = await host()
  const edit = (criteria: string) => plan({ revision: 0, goal: 'Review music comments', selectedIds: ['scope'], items: [{ ...task, criteria }] })
  for (const invalid of ['Hidden\u200btext', 'Embedded\u0000control', 'x'.repeat(4001)]) {
    const failed = await edit(invalid)
    expect(failed.error?.info).toEqual({ name: 'TrainingError', code: 'BRIEF_INVALID' })
    expect(JSON.stringify(failed.content)).toContain('items.0.criteria')
  }
  const criteria = 'Flag invitations to pay for links.\r\nKeep song recommendations.\n\nRefer ambiguous posts for review.'
  expect((await edit(criteria)).error).toBeUndefined()
  await report({ ...start, id: 'scope' })
  expect(record().work.revision).toBe(1)
  expect(item('scope')).toMatchObject({ criteria, status: 'done' })
  expect(commands).toHaveLength(0)
  expect(ask).not.toHaveBeenCalled()
})

it('delivers a standard from words and a model reference without accessing files or Infra', async () => {
  const { ask, control, commands, logs, plan, report, record } = await host()
  control.available = false
  await plan()
  expect(existsSync(join(folder, '.eidolon'))).toBe(false)
  await plan({ goal: 'Which events count?', revision: 0, items: [task] })
  expect(logs.at(-1)?.meta).toMatchObject({ eidolonTraining: { ownerId: record().sessionId, version: 1, plan: true } })
  expect((await report({ ...start, id: 'scope' })).error?.info).toEqual({ name: 'TrainingError', code: 'BRIEF_NOT_READY' })
  await plan({ revision: 1, selectedIds: ['scope'] })
  await report({ ...start, id: 'scope' })
  expect(logs.at(-1)?.meta).toMatchObject({ eidolonTraining: { ownerId: record().sessionId, version: 1, itemId: 'scope' } })
  expect(logs.at(-1)?.message.content).toMatchInlineSnapshot(`
    [
      {
        "text": "{"goal":"Which events count?","item":{"id":"scope","version":1,"title":"Check the scope","question":"What counts?","unit":"event","criteria":"One event per contact","files":[],"dependsOn":[],"deliverable":"standard","selected":true,"missing":[],"status":"done","input":[],"model":"existing-v3"},"evidence":"Criteria only. No data or model was evaluated."}",
        "type": "text",
      },
    ]
  `)
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
  expect(record().brief).toBeUndefined()
})

it('finishes selected work independently and retains the original reports when a prerequisite changes', async () => {
  const { ask, commands, jobs, logs, plan, report, record, item, orderPath } = await host()
  const dependent = { ...task, id: 'answer', dependsOn: ['policy'] }
  await plan({ ...data, items: [measured, { ...review, missing: ['transfer log'] }, dependent], selectedIds: [...data.selectedIds, 'answer'] })
  expect((await report({ ...start, id: 'handoff' })).error?.info?.code).toBe('BRIEF_NOT_READY')
  expect(item('answer')).toMatchObject({ status: 'blocked', missing: ['policy'] })
  expect((await report()).isError).toBeFalsy()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  const order = JSON.parse(readFileSync(orderPath(), 'utf8'))
  expect(ask.mock.calls[0]![0].reason).toContain('Cost unknown')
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
  expect(record().runs).toEqual([])
})

it('rejects stale, cyclic, missing and path-escaping edits without changing the plan', async () => {
  const { plan, record } = await host()
  await plan(data)
  for (const edit of [
    { revision: 0, selectedIds: [] }, { revision: 1, selectedIds: ['other'] },
    { revision: 1, items: [{ id: 'policy', dependsOn: ['handoff'] }, { id: 'handoff', dependsOn: ['policy'] }] },
    ...['../file.csv', '/private/file.jsonl', '.eidolon/record.jsonl', 'dir/../file.csv'].map(file => ({ revision: 1, items: [{ id: 'policy', files: [file] }] })),
  ]) expect((await plan(edit)).error?.info?.name).toBe('TrainingError')
  expect(record().work.revision).toBe(1)
})

it.each(['rejected', 'table', 'selection', 'folder', 'site', 'workspace', 'user', 'environment'] as const)('does not submit after a %s change at the card', async (change) => {
  const { ask, control, commands, plan, report, record } = await host()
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
  expect(record().work.versions.every(entry => !entry.start)).toBe(true)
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

async function routingBrief(count = 100, input = routing.input) {
  const rows = Array.from({ length: count }, (_, i) => `T${String(i)},policy,${String(i).padStart(6, '0')},yes,no`)
  writeFileSync(join(folder, 'routing.csv'), ['ticket,policy,retrieved,expected,route', ...rows].join('\n'))
  const record = current()
  writeBrief(record, {
    ...routing, input, goal: 'Route tickets', data: 'routing.csv', split_by_time: 'retrieved',
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 20, chosen_by: 'user' }],
  })
  await record.commit()
}

it('refuses a check for the wrong input, version or retry and a clearance without a block', async () => {
  const { plan, item, record } = await host()
  await routingBrief()
  await plan(custom)
  const { id, version } = item('policy')!
  const check = { kind: 'report-check', id, version, digests: ['a'.repeat(64), 'b'.repeat(64)],
    block: { reason: 'reserved', fileIndex: 0 } } as const
  const head = record().commitId
  for (const change of [{ version: 2 }, { retryOf: 'report-' + randomUUID() }, { block: null },
    { block: { ...check.block, fileIndex: 2 } }, { digests: ['a'.repeat(64)] }]) {
    const copy = record()
    copy.append({ ...check, digests: [...check.digests], ...change })
    await expect(copy.commit()).rejects.toMatchObject({ code: 'PLAYGROUND_DAMAGED' })
    expect(record().commitId).toBe(head)
  }
})

it('retains a partial receipt when a newly protected input blocks the exact retry', async () => {
  const { report, plan, item, jobs, control, commands, ask, record } = await host()
  inputs()
  writeFileSync(join(folder, 'copy.csv'), 'ticket,expected,route\nT90,yes,no')
  control.mismatch = 'partial'
  await plan({ ...custom, items: [{ ...experiment, files: ['main.py', 'copy.csv'] }] })
  await report()
  await jobs.outcomes[0]
  const first = item('policy')!
  expect(first.result?.missing).toEqual(['model.bin'])
  await routingBrief()
  expect((await report({ ...start, action: 'retry', retryOf: first.run })).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(item('policy')).toMatchObject({ ...first, inputBlock: { reason: 'reserved', fileIndex: 1 } })
  expect(item('policy')?.attempts).toBeUndefined()
  const receipt = await plan({ lookup: { id: first.id, version: first.version, run: first.run } })
  expect(receipt.isError).toBeFalsy()
  expect(JSON.stringify(receipt.content)).not.toContain('inputBlock')
  expect(record().work.open.size).toBe(0)
  expect(ask).toHaveBeenCalledOnce()
  expect(commands).toEqual(['start'])
})

it('reopens a protected experiment without a card or attempt, then rechecks changed bytes before a fresh decision', async () => {
  const first = await host()
  inputs()
  await routingBrief()
  const copy = join(folder, 'copy.csv')
  cpSync(join(folder, 'routing.csv'), copy)
  await first.plan({ ...custom, items: [{ ...experiment, files: ['main.py', 'copy.csv'] }, review], selectedIds: ['policy', 'handoff'] })
  const refusal = await first.report()
  expect(refusal.error?.info).toEqual({ name: 'TrainingError', code: 'DATA_UNREADABLE' })
  expect(refusal.content).toEqual([{ type: 'text', text: expect.stringContaining('No approval was requested. Check files[1]') }])
  expect(first.ask).not.toHaveBeenCalled()
  expect(first.commands).toEqual([])
  const head = first.record().commitId
  await ctx.fiber.dispose()
  ctx = new Context()
  const { item, report, plan, record, ask, commands, nextStep, logs } = await host()
  const blocked = item('policy')!
  expect(blocked).toMatchObject({ status: 'blocked', inputBlock: { reason: 'reserved', fileIndex: 1 } })
  expect(blocked.run).toBeUndefined()
  expect(blocked.attempts).toBeUndefined()
  expect(item('handoff')?.status).toBe('ready')
  expect((await nextStep({ goal: 'evaluate', id: 'policy', version: 1, execute: true })).route).toBe('blocked')
  expect((await report()).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(record().commitId).toBe(head)
  expect(record().work.revision).toBe(1)
  expect(ask).not.toHaveBeenCalled()
  writeFileSync(copy, 'ticket,expected,route\nindependent,yes,no')
  ask.mockResolvedValueOnce('rejected')
  expect((await report()).error?.info?.code).toBe('APPROVAL_REJECTED')
  expect(ask).toHaveBeenCalledOnce()
  expect(item('policy')?.inputBlock).toBeUndefined()
  expect(item('policy')?.status).toBe('ready')
  expect(record().work.open.size).toBe(0)
  expect(commands).toEqual([])
  writeFileSync(copy, 'ticket,expected,route\nT90,yes,no')
  expect((await report()).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(ask).toHaveBeenCalledOnce()
  expect((await plan({ revision: 1, items: [{ id: 'policy', files: experiment.files }] })).isError).toBeFalsy()
  expect(item('policy', 2)?.inputBlock).toBeUndefined()
  expect(item('policy', 2)?.status).toBe('ready')
  expect(item('policy', 1)?.inputBlock?.reason).toBe('reserved')
  expect(JSON.stringify(logs)).not.toMatch(/T90|private-do-not-run/u)
})

it.each([
  ['unchanged source', { ...projected, files: ['routing.csv'] }, ''],
  ['projected acceptance', projected, 'ticket,expected,route\nT90,yes,no'],
  ['reordered self-test', projected, 'route,ticket,expected\nyes,T2,yes\nyes,T80,yes'],
  ['renamed roles in a second table', { ...measured, files: ['internal/a.csv', 'copy.csv'] }, 'prediction,request,reference\nno,T90,yes'],
  ['unselected reference in an export', { ...review, id: 'policy', files: ['copy.csv'] }, 'expected,ticket\nyes,T90'],
] as const)('keeps %s samples out of the report card and job', async (_name, item, content) => {
  const { plan, report, ask, commands, logs } = await host()
  await routingBrief()
  const record = current()
  writeBrief(record, { minutes: 2 })
  await record.commit()
  writeFileSync(join(folder, 'copy.csv'), content)
  await plan({ ...data, items: [item], selectedIds: ['policy'] })
  expect((await report()).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
  expect(JSON.stringify(logs)).not.toMatch(/T80|T90/u)
})

it('allows train-only rows and independent pairs with a shared input or reference, then rechecks after approval', async () => {
  const { plan, report, ask, commands } = await host()
  await routingBrief()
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
  await routingBrief(10_000, ['ticket', 'policy'])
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
  const { plan, report, ask, commands, item } = await host()
  await routingBrief()
  rmSync(join(folder, 'routing.csv'))
  writeFileSync(join(folder, 'copy.csv'), 'ticket,expected,route\nT90,yes,no')
  await plan({ ...data, items: [projected, { ...measured, id: 'other' }], selectedIds: ['policy', 'other'] })
  expect((await report()).error?.info?.code).toBe('DATA_UNREADABLE')
  expect(item('policy')).toMatchObject({ status: 'blocked', inputBlock: { reason: 'unverified', fileIndex: 0 } })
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
  expect(item('policy')?.stage).toBeUndefined()
  const follow = { ...start, action: 'follow' }
  expect((await report(follow)).error?.info?.code).toBe('RECORD_DAMAGED')
  writeFileSync(orderPath(), order)
  expect((await report(follow)).isError).toBeFalsy()
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(commands).toEqual(['start', 'follow'])
  expect(ask).toHaveBeenCalledOnce()
  expect(item('policy')?.status).toBe('done')
})

it.each([
  ['preparing', undefined, 'Deployment is unconfirmed'],
  ['deployed', 'deployed', 'No call ID was confirmed'],
  ['submitted', 'submitted', 'A call ID was recorded'],
  ['releasing', 'submitted', 'Resource release is unconfirmed'],
  ['reloading', 'submitted', 'result and release checks'],
] as const)('reports the last confirmed point at %s without disclosing identifiers or a result', async (interrupt, marker, detail) => {
  const { control, jobs, plan, report, item, commands, logs } = await host()
  inputs()
  control.interrupt = interrupt
  await plan(custom)
  await report()
  const outcome = await jobs.outcomes[0]
  expect(outcome).toMatchObject({ status: 'failed', detail: expect.stringContaining(detail) })
  expect(outcome?.detail).toMatch(/follow.*stop.*Do not resubmit/u)
  const current = item('policy')
  expect(current?.status).toBe('pending')
  expect(current?.stage).toBe(marker)
  expect(current?.result).toBeUndefined()
  await report({ ...start, action: 'read' })
  expect(JSON.stringify([logs, outcome])).not.toMatch(/private-|ap-test|fc-test/u)
  expect(commands).toEqual(['start'])
})

it('reports uncertainty after an inconclusive follow and keeps the same attempt available for a later check', async () => {
  const { control, jobs, plan, report, item, commands } = await host()
  inputs()
  control.interrupt = 'submitted'
  await plan(custom)
  await report()
  await jobs.outcomes[0]
  const run = item('policy')!.run
  const follow = { ...start, action: 'follow', run }
  await report(follow)
  const checked = await jobs.outcomes[1]
  expect(checked?.detail).toMatch(/A call ID was recorded.*Avoid repeated checks.*Do not resubmit/u)
  expect(checked?.detail).not.toContain('Use train_report follow')
  expect(item('policy')).toMatchObject({ status: 'pending', run })
  control.interrupt = ''
  await report(follow)
  expect(await jobs.outcomes[2]).toMatchObject({ status: 'completed' })
  expect(item('policy')).toMatchObject({ status: 'done', run })
  expect(commands).toEqual(['start', 'follow', 'follow'])
})

it('withholds malformed or linked call markers while keeping the original pending item readable', async () => {
  const { control, jobs, plan, report, item, orderPath, commands } = await host()
  control.lost = true
  await plan(data)
  await report()
  await jobs.outcomes[0]
  const file = orderPath().replace(/\.json$/u, '.call')
  writeFileSync(file, 'fc-test\nprivate-log')
  expect(item('policy')?.stage).toBeUndefined()
  rmSync(file)
  const foreign = join(folder, 'foreign-marker')
  writeFileSync(foreign, 'fc-test')
  linkSync(foreign, file)
  expect(item('policy')?.stage).toBeUndefined()
  expect(item('policy')?.status).toBe('pending')
  expect(commands).toEqual(['start'])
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


it('delivers the receipt to the initiating Session after archival', async () => {
  const { plan, report, commands, jobs, control, registry, store, sessionId } = await host()
  const gate = Promise.withResolvers<void>()
  control.beforeReceipt = gate.promise
  await plan(data)
  const published = vi.spyOn(store, 'publishReceipt')
  expect((await report()).error).toBeUndefined()
  expect(commands).toEqual(['start'])
  registry.archivedSessionIds.push(sessionId)
  gate.resolve()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(published).toHaveBeenCalledOnce()
  expect(store.get(sessionId)?.entries.map(row => row.kind)).toEqual(['plan', 'report', 'report-end'])
  expect(store.get(sessionId)?.entries.at(-1)).toMatchObject({ releaseDigest: expect.stringMatching(/^[a-f0-9]{64}$/u) })
  expect(existsSync(join(folder, '.eidolon'))).toBe(false)
})

it('revokes a pending confirmation when its Session is archived before dispatch', async () => {
  const { store, sessionId, plan, report, registry, commands, jobs, ask } = await host()
  await plan(data)
  ask.mockImplementationOnce(async () => {
    registry.archivedSessionIds.push(sessionId)
    return 'allowed-once'
  })
  expect((await report()).error?.info).toEqual({ name: 'TrainingError', code: 'BRIEF_OUTDATED' })
  expect(commands).toEqual([])
  expect(jobs.outcomes).toEqual([])
  expect(store.get(sessionId)?.entries).toHaveLength(1)
})
