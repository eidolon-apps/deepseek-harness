/** Approved classifier execution using a real project domain and a scripted Infra acknowledgement. */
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
import { Project, trainingCurve } from '../src/train/record.ts'
import { readTrainingView } from '../src/train/view.ts'
import { Runs } from '../src/train/runs.ts'
import { projectHost } from './project-host.ts'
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
  const folder = await mkdtemp(join(tmpdir(), 'project-execution-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(folder, { recursive: true, force: true })
  })
  const { store, workspaceId } = await projectHost(ctx, folder)
  const sessionId = brandString<SessionId>('author')
  const { projectId } = await store.create({ workspaceId, name: 'A', sessionId, operationId: randomUUID() })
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
  const open = (owner = sessionId): Project => {
    const base = store.get(projectId)!
    return Project.fromSnapshot(folder, {
      ...base, sessionId: owner,
      reopen: () => open(owner),
      checkDispatch: revision => expect(store.get(projectId)!.revision).toBe(revision),
      async publish(entries) {
        const changes = { projectId, revision: base.revision, sessionId: owner, entries, operationId: randomUUID() }
        const receipts = entries.every(e => e.kind === 'submitted' || e.kind === 'end')
        if (receipts) return store.publishReceipt(changes)
        return store.publish(changes)
      },
    })
  }
  const rows = Array.from({ length: 150 }, (_, i) => 'row-' + String(i) + ',' + String(i % 2))
  writeFileSync(join(folder, 'source.csv'), ['input,target', ...rows].join('\n'))
  const project = open()
  writeBrief(project, {
    data: 'source.csv', input: ['input'], answer: 'target', goal: 'Route synthetic cases',
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 10, chosen_by: 'agent' }],
    minutes: 2, method: { summary: 'Synthetic classifier', template: 'text-classify-small' },
  })
  await project.commit()
  async function approve(version = 1) {
    const source = open()
    const exec = { token: Symbol() as ToolExecution['token'], signal: new AbortController().signal, callId: brandString<ToolExecution['callId']>(randomUUID()) }
    await runs.forApproval(source, version, exec)
    return () => runs.startApproved(() => source, version, {}, exec)
  }
  return { store, projectId, sessionId, infra, settings, jobs, open, approve, experiments, attempts, folder, runs }
}

it('preserves a named run across a second attempt, an edit and a fresh confirmation', async () => {
  const { jobs, approve, runs, sessionId, projectId, open, infra } = await fixture()
  infra.oracle = () => 'unrecognized'
  for (let i = 0; i < 2; i++) {
    await (await approve())()
    expect(await jobs.outcomes[i]).toMatchObject({ status: 'completed' })
  }
  const project = open()
  const request = { preserve_from_run: 'run-1', method: { params: { instruction: 'Check context' } } }
  expect(() => writeBrief(project, { ...request, based_on: 5 })).toThrow('original brief')
  expect(() => writeBrief(project, { ...request, data: 'other.csv' })).toThrow('original conditions')
  expect(() => writeBrief(project, { ...request, method: { summary: 'Only the summary changed' } })).toThrow('student parameter')
  expect(() => writeBrief(project, { ...request, method: { params: { model: 'another' } } })).toThrow('original conditions')
  expect(writeBrief(project, request)).toMatchObject({ version: 2, based_on: 1, preserve_from_run: 'run-1' })
  await project.commit()
  expect(open().brief?.sourceRun).toBe('run-1')
  expect(infra.commands).toHaveLength(2)
  await (await approve(2))()
  expect(await jobs.outcomes[2]).toMatchObject({ status: 'completed' })
  const snapshot = (runId: string) => readTrainingView(open(), runs, { sessionId, projectId, runId })
  const selected = snapshot('run-3')
  expect(selected).toMatchObject({ project: { basedOn: 1, sourceRun: 'run-1' }, selected: { adjustments: ['instruction'] } })
  expect(JSON.stringify(selected)).not.toContain('Check context')
  const comparison = compareTraining(snapshot('run-1'), selected)
  expect(comparison).toMatchObject({ state: 'ready', decision: 'hold' })
  expect(status(open(), runs, 'run-3', {})).toMatchObject({ comparison: { ...comparison, previousRun: 'run-1', previousVersion: 1 } })
})

it('does not publish a revision that names a run before its completion', async () => {
  const { open } = await fixture()
  const project = open()
  project.append({ kind: 'brief', brief: { ...project.brief!, version: 2, basedOn: 1, sourceRun: 'run-1' } })
  await expect(project.commit()).rejects.toMatchObject({ code: 'PROJECT_DAMAGED' })
  expect(open().brief?.version).toBe(1)
})

it('detects a changed baseline after the revision and before approval', async () => {
  const { jobs, approve, open, infra } = await fixture()
  await (await approve())()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  const project = open()
  writeBrief(project, { preserve_from_run: 'run-1', method: { params: { strength: 5 } } })
  await project.commit()
  const changed = open()
  changed.append({ kind: 'baseline', baseline: { kind: 'constant', answer: '1' } })
  await changed.commit()
  await expect(approve(2)).rejects.toThrow('original conditions')
  expect(infra.commands).toHaveLength(1)
})

it('retains measured training loss through a disconnect and stores numeric samples only with the final receipt', async () => {
  const { jobs, approve, infra, runs, sessionId, projectId, open } = await fixture()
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
  const snapshot = () => readTrainingView(open(), runs, { sessionId, projectId, version: 1, runId: 'run-1' })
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
  expect(existsSync(join(folder, '.eidolon', 'project.jsonl'))).toBe(false)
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
  const { jobs, approve, infra, settings, open, attempts, sessionId, projectId, store } = await fixture()
  await (await approve())()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  const first = open().run()
  infra.hold = true
  await (await approve())()
  jobs.cancels[1]!('host shutdown')
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'killed' })

  const resumed = new Runs(infra, jobs, settings)
  const launcher = vi.spyOn(infra, 'python').mockResolvedValueOnce({ exitCode: 1, stderr: 'private diagnostics' })
  const target = { sessionId, projectId, runId: 'run-2', version: 1 }
  const snapshot = () => readTrainingView(open(), resumed, target)
  expect(snapshot()).toMatchObject({ selected: { id: 'run-2', status: 'pending', canCheckProgress: true } })
  const other = brandString<SessionId>('other')
  expect(readTrainingView(open(other), resumed, { ...target, sessionId: other })).not.toHaveProperty('selected.canCheckProgress')
  const commitId = store.get(projectId)!.commitId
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

it('resumes the original order after losing contact, refuses another Session, and reconciles after unlink', async () => {
  const { jobs, approve, infra, settings, projectId, store, sessionId, open } = await fixture()
  infra.hold = true
  await (await approve())()
  jobs.cancels[0]!('host shutdown')
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'killed' })
  const saved = open()
  expect(saved.active?.submitted).toBe(true)
  const again = new Runs(infra, jobs, settings)
  const other = open(brandString<SessionId>('other'))
  expect(() => again.resume(other, {})).toThrow('initiating Session')
  await expect(again.stop(other, other.run())).rejects.toThrow('initiating Session')
  const order = join(settings.home, projectId, 'run-1.json')
  const original = readFileSync(order, 'utf8')
  writeFileSync(order, original + ' ')
  expect(() => again.resume(saved, {})).toThrow('differs')
  writeFileSync(order, original)
  again.resume(saved, {})
  const row = store.get(projectId)!
  await store.link({ projectId, revision: row.revision, sessionId, linked: false })
  infra.release!()
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(open().run().end?.status).toBe('done')
  expect(infra.commands).toEqual(['start run-1.json', 'follow run-1.json'])
})
