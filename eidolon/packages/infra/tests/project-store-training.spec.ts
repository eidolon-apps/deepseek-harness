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
import { status, writeBrief } from '../src/train/operations.ts'
import { Project } from '../src/train/record.ts'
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
        return (receipts ? await store.publishReceipt(changes) : await store.publish(changes)).revision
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
  async function approve() {
    const source = open()
    const exec = { token: Symbol() as ToolExecution['token'], signal: new AbortController().signal, callId: brandString<ToolExecution['callId']>(randomUUID()) }
    await runs.forApproval(source, 1, exec)
    return () => runs.startApproved(() => source, 1, {}, exec)
  }
  return { store, projectId, sessionId, infra, settings, jobs, open, approve, experiments, attempts, folder, runs }
}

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
  const { jobs, approve, infra, settings, open, attempts } = await fixture()
  await (await approve())()
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  const first = open().run()
  infra.hold = true
  await (await approve())()
  jobs.cancels[1]!('host shutdown')
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'killed' })

  const resumed = new Runs(infra, jobs, settings)
  const launcher = vi.spyOn(infra, 'python').mockResolvedValueOnce({ exitCode: 1, stderr: 'private diagnostics' })
  const check = () => status(open(), resumed, undefined, {})
  expect(check()).toMatchObject({ detail: { run: 'run-2', stage: 'checking' } })
  expect(await jobs.outcomes[2]).toMatchObject({ status: 'failed', detail: expect.stringContaining('lost sight of run-2') })
  expect(open().active).toMatchObject({ id: 'run-2', submitted: true })
  infra.hold = false
  expect(check()).toMatchObject({ detail: { run: 'run-2', stage: 'checking' } })
  expect(await jobs.outcomes[3]).toMatchObject({ status: 'completed' })
  expect(launcher.mock.calls.map(([args]) => args.slice(1))).toEqual([
    ['follow', expect.stringContaining('run-2.json')], ['follow', expect.stringContaining('run-2.json')],
  ])
  expect(attempts).toHaveLength(2)
  expect(open().run('run-1')).toEqual(first)
  expect(open().run('run-2').end?.status).toBe('done')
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
