/** Approved classifier execution using a real record domain and a scripted Infra acknowledgement. */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished, vi } from 'vitest'
import { compareTraining } from '../src/shared/comparison.ts'
import { status, writeBrief } from '../src/train/operations.ts'
import { trainingCurve } from '../src/train/record.ts'
import { readTrainingView } from '../src/train/view.ts'
import { Runs } from '../src/train/runs.ts'
import { openRecord, playgroundHost } from './playground-host.ts'
import { Jobs } from './support/jobs.ts'
import { ScriptedInfra } from './support/scripted-infra.ts'

class Site extends ScriptedInfra {
  validReceipt = true

  override async python(...args: Parameters<ScriptedInfra['python']>) {
    const [, command, path] = args[0]
    const result = await super.python(...args)
    if (path && command && result.exitCode === 0) {
      writeFileSync(path.replace(/\.json$/u, '.release.json'), JSON.stringify({
        app: 'ap-test', call: this.validReceipt ? 'fc-scripted' : 'fc-other', state: 'STOPPED', tasks: 0,
      }))
    }
    return result
  }
}

async function fixture() {
  const folder = await mkdtemp(join(tmpdir(), 'record-execution-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(folder, { recursive: true, force: true })
  })
  const { store, workspaceId } = await playgroundHost(ctx, folder)
  const sessionId = brandString<SessionId>('author')
  const jobs = new Jobs()
  const infra = new Site()
  const settings = { home: join(folder, 'orders'), maxViewBytes: 65536, cpuCores: 2, cpuMemoryMiB: 4096, gpuCores: 4, gpuMemoryMiB: 24576 }
  const runs = new Runs(infra, jobs, settings)
  const experiments: string[] = []
  const attempts: string[] = []
  ctx.on('domain/changed', change => {
    if (change.table === 'experiment_versions') experiments.push(change.key)
    if (change.table === 'runs') attempts.push(change.key)
  })
  const open = (id = sessionId) => openRecord(store, workspaceId, id, folder)
  const rows = Array.from({ length: 150 }, (_, i) => 'row-' + String(i) + ',' + String(i % 2))
  writeFileSync(join(folder, 'source.csv'), ['input,target', ...rows].join('\n'))
  const record = open()
  writeBrief(record, {
    data: 'source.csv', input: ['input'], answer: 'target', goal: 'Route synthetic cases',
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 10, chosen_by: 'agent' }],
    minutes: 2, method: { summary: 'Synthetic classifier', template: 'text-classify-small' },
  })
  await record.commit()
  async function approve(version = 1) {
    const source = open()
    const exec = { token: Symbol() as ToolExecution['token'], signal: new AbortController().signal, callId: brandString<ToolExecution['callId']>(randomUUID()) }
    await runs.forApproval(source, version, exec)
    return () => runs.startApproved(() => source, version, {}, exec)
  }
  return { store, sessionId, infra, settings, jobs, open, approve, experiments, attempts, folder, runs }
}

it('preserves a named run across a second attempt, an edit and a fresh confirmation', async () => {
  const { jobs, approve, runs, sessionId, open, infra, store } = await fixture()
  infra.oracle = () => 'unrecognized'
  for (let i = 0; i < 2; i++) {
    await (await approve())()
    expect(await jobs.outcomes[i]).toMatchObject({ status: 'completed' })
  }
  const record = open()
  const request = { preserve_from_run: 'run-1', method: { params: { instruction: 'Check context' } } }
  expect(() => writeBrief(record, { ...request, based_on: 5 })).toThrow('original brief')
  const extraVersion = { ...request, version: 1 }
  expect(() => writeBrief(record, extraVersion)).toThrow('original conditions')
  expect(record.brief?.version).toBe(1)
  expect(() => writeBrief(record, { ...request, data: 'other.csv' })).toThrow('original conditions')
  expect(() => writeBrief(record, { ...request, method: { summary: 'Only the summary changed' } })).toThrow('student parameter')
  expect(() => writeBrief(record, { ...request, method: { params: { model: 'another' } } })).toThrow('original conditions')
  expect(writeBrief(record, request)).toMatchObject({ version: 2, based_on: 1, preserve_from_run: 'run-1' })
  await record.commit()
  expect(open().brief?.sourceRun).toBe('run-1')
  expect(infra.commands).toHaveLength(2)
  await (await approve(2))()
  expect(await jobs.outcomes[2]).toMatchObject({ status: 'completed' })
  const history = store.history(sessionId)
  const [revision, original] = history.filter(row => row.kind === 'brief')
  expect(revision).toMatchObject({ sourceRun: 'run-1', inputCommitId: original!.commitId })
  expect(history.filter(row => row.kind === 'run').map(row => row.briefCommitId))
    .toEqual([revision!.commitId, original!.commitId, original!.commitId])
  const snapshot = (runId: string) => readTrainingView(open(), runs, { sessionId, runId })
  const selected = snapshot('run-3')
  expect(selected).toMatchObject({ record: { basedOn: 1, sourceRun: 'run-1' }, selected: { adjustments: ['instruction'] } })
  expect(JSON.stringify(selected)).not.toContain('Check context')
  const comparison = compareTraining(snapshot('run-1'), selected)
  expect(comparison).toMatchObject({ state: 'ready', decision: 'hold' })
  expect(status(open(), runs, 'run-3', {})).toMatchObject({ comparison: { ...comparison, previousRun: 'run-1', previousVersion: 1 } })
})

it('does not publish a revision that names a run before its completion', async () => {
  const { open } = await fixture()
  const record = open()
  record.append({ kind: 'brief', brief: { ...record.brief!, version: 2, basedOn: 1, sourceRun: 'run-1' } })
  await expect(record.commit()).rejects.toMatchObject({ code: 'PLAYGROUND_DAMAGED' })
  expect(open().brief?.version).toBe(1)
})

it('detects a changed baseline after the revision and before approval', async () => {
  const { jobs, approve, open, infra } = await fixture()
  await (await approve())()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  const record = open()
  writeBrief(record, { preserve_from_run: 'run-1', method: { params: { strength: 5 } } })
  await record.commit()
  const changed = open()
  changed.append({ kind: 'baseline', baseline: { kind: 'constant', answer: '1' } })
  await changed.commit()
  await expect(approve(2)).rejects.toThrow('original conditions')
  expect(infra.commands).toHaveLength(1)
})

it('retains measured training loss through a disconnect and stores numeric samples only with the final receipt', async () => {
  const { jobs, approve, infra, runs, sessionId, open } = await fixture()
  const first = { step: 1, loss: 1.1 }
  const curve = { total: 10, points: [first, { step: 7, loss: 0.5 }] }
  const completed = { total: 10, points: [...curve.points, { step: 10, loss: 0.4 }] }
  const call = infra.python.bind(infra)
  const seen = Promise.withResolvers<void>()
  let report!: (stage: string, extra?: object) => void
  infra.hold = true
  infra.python = async (args, options) => {
    const result = call(args, options)
    if (args[1] !== 'start') return result
    report = (stage, extra) => { options.onLine(JSON.stringify({ stage, ...extra })) }
    seen.resolve()
    const outcome = await result
    const path = args[2]!.replace(/\.json$/u, '.result.json')
    const previous: object = JSON.parse(readFileSync(path, 'utf8'))
    writeFileSync(path, JSON.stringify({ ...previous, curve: completed }))
    return outcome
  }
  await (await approve())()
  await seen.promise
  const snapshot = () => readTrainingView(open(), runs, { sessionId, version: 1, runId: 'run-1' })
  report('training', { seconds: 22, curve })
  report('training', { seconds: 24, curve: { total: 10, points: [first] } })
  report('queued')
  expect(snapshot()).toMatchObject({ selected: { stage: 'training', seconds: 22, curve } })
  report('unreachable')
  expect(snapshot()).toMatchObject({ selected: { status: 'pending', stage: 'unreachable', seconds: 22, curve, canCheckProgress: true } })
  report('acceptance', { seconds: 30, curve: completed })
  expect(snapshot()).toMatchObject({ selected: { status: 'active', stage: 'acceptance', curve: completed } })
  expect(snapshot()).not.toHaveProperty('selected.canCheckProgress')
  expect(status(open(), runs, 'run-1', {})).not.toHaveProperty('detail.curve')
  expect(open().run('run-1').end).toBeUndefined()
  infra.release!()
  const result = await jobs.outcomes[0]
  expect(result?.status).toBe('completed')
  expect(JSON.stringify(result)).not.toContain('"curve"')
  expect(snapshot()).toMatchObject({ selected: { status: 'done', seconds: 40, curve: completed } })
  expect(open().run('run-1').end?.curve).toEqual(completed)
  expect(infra.commands).toEqual(['start run-1.json'])
})

it('rejects unordered, unbounded or non-numeric training samples', () => {
  const point = { step: 2, loss: 0 }
  const invalid = [
    [], [point, point], [point, { step: 1, loss: 0 }], [{ step: 70, loss: 3 }],
    [{ step: 1, loss: Infinity }], [{ step: 1, loss: -0.5 }], [{ ...point, row: 'private' }],
    Array.from({ length: 65 }, (_, index) => ({ step: index + 1, loss: 1 })),
  ]
  for (const points of invalid) expect(trainingCurve.safeParse({ total: 65, points }).success).toBe(false)
})

it('publishes one order for concurrent cards and shares an experiment across identical attempts', async () => {
  const { jobs, approve, infra, experiments, attempts, folder, open } = await fixture()
  const cards = await Promise.all([approve(), approve()])
  const results = await Promise.allSettled(cards.map(start => start()))
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(open().run('run-1')).toMatchObject({
    submitted: true, end: { status: 'done', releaseDigest: expect.stringMatching(/^[a-f0-9]{64}$/u) }, authorization: { sessionId: 'author' },
  })
  await (await approve())()
  await jobs.outcomes[1]
  expect(attempts).toHaveLength(2)
  expect(experiments).toHaveLength(1)
  expect(infra.commands).toEqual(['start run-1.json', 'start run-2.json'])
  expect(existsSync(join(folder, '.eidolon', 'record.jsonl'))).toBe(false)
})

it('keeps the original call open if the release belongs to a different deployment', async () => {
  const { jobs, approve, runs, infra, open } = await fixture()
  infra.validReceipt = false
  await (await approve())()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed' })
  expect(open().active?.submitted).toBe(true)
  infra.validReceipt = true
  runs.resume(open(), {})
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(infra.commands).toEqual(['start run-1.json', 'follow run-1.json'])
})

it('reconnects the second run after a failed follow without resubmitting or changing the first result', async () => {
  const { jobs, approve, infra, settings, open, attempts, sessionId, store } = await fixture()
  await (await approve())()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  const first = open().run()
  infra.hold = true
  await (await approve())()
  jobs.cancels[1]!('host shutdown')
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'killed' })

  const resumed = new Runs(infra, jobs, settings)
  const launcher = vi.spyOn(infra, 'python').mockResolvedValueOnce({ exitCode: 1, stderr: 'private diagnostics' })
  const target = { sessionId, runId: 'run-2', version: 1 }
  const snapshot = () => readTrainingView(open(), resumed, target)
  expect(snapshot()).toMatchObject({ selected: { id: 'run-2', status: 'pending', canCheckProgress: true } })
  const other = brandString<SessionId>('other')
  expect(readTrainingView(open(other), resumed, { ...target, sessionId: other })).not.toHaveProperty('selected.canCheckProgress')
  const commitId = store.get(sessionId)!.commitId
  expect(readTrainingView(open(), resumed, { ...target, commitId })).not.toHaveProperty('selected.canCheckProgress')
  expect(launcher).not.toHaveBeenCalled()
  const check = () => status(open(), resumed, undefined, {})
  expect(check()).toMatchObject({ detail: { run: 'run-2', state: 'pending', stage: 'checking', submission: 'acknowledged' } })
  expect(await jobs.outcomes[2]).toMatchObject({ status: 'failed', detail: expect.stringContaining('lost sight of run-2') })
  expect(open().active).toMatchObject({ id: 'run-2', submitted: true })
  expect(snapshot()).toHaveProperty('selected.canCheckProgress', true)
  infra.hold = false
  expect(check()).toMatchObject({ detail: { run: 'run-2', stage: 'checking' } })
  expect(await jobs.outcomes[3]).toMatchObject({ status: 'completed' })
  expect(launcher.mock.calls.map(([args]) => args.slice(1))).toEqual([
    ['follow', expect.stringContaining('run-2.json')], ['follow', expect.stringContaining('run-2.json')],
  ])
  expect(attempts).toHaveLength(2)
  expect(open().run('run-1')).toEqual(first)
  expect(open().run('run-2').end?.status).toBe('done')
  expect(snapshot()).not.toHaveProperty('selected.canCheckProgress')
})

it('resumes the original order after losing contact, refuses another Session, and reconciles the receipt', async () => {
  const { jobs, approve, infra, settings, open } = await fixture()
  infra.hold = true
  await (await approve())()
  jobs.cancels[0]!('host shutdown')
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'killed' })
  const saved = open()
  expect(saved.active?.submitted).toBe(true)
  const again = new Runs(infra, jobs, settings)
  const other = open(brandString<SessionId>('other'))
  expect(other.active).toBeUndefined()
  expect(other.id).not.toEqual(saved.id)
  const order = join(settings.home, saved.id, 'run-1.json')
  const original = readFileSync(order, 'utf8')
  writeFileSync(order, original + ' ')
  expect(() => again.resume(saved, {})).toThrow('differs')
  writeFileSync(order, original)
  again.resume(saved, {})
  await vi.waitFor(() => expect(infra.release).toBeDefined())
  infra.release!()
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(open().run().end?.status).toBe('done')
  expect(infra.commands).toEqual(['start run-1.json', 'follow run-1.json'])
})
