import { memoryRecord, approved } from './support/record.ts'
/** Exercise the DSH Job cancellation order and the gap before the client receives a site acknowledgement. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { EidolonInfra } from '../src/service.ts'
import { status, writeBrief } from '../src/train/operations.ts'
import { TrainingRecord } from '../src/train/record.ts'
import { Runs } from '../src/train/runs.ts'
import { Jobs } from './support/jobs.ts'

let folder: string
let jobs: Jobs
let record: TrainingRecord
const destination = { site: 'https://test.invalid', workspace: 'test', user: '', environment: '' }

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'eidolon-recovery-'))
  const rows = Array.from({ length: 150 }, (_, i) => 'row-' + String(i) + ',' + String(i % 2))
  writeFileSync(join(folder, 'source.csv'), ['input,target', ...rows].join('\n'))
  record = memoryRecord(folder)
  writeBrief(record, {
    data: 'source.csv', input: ['input'], answer: 'target', goal: 'Route synthetic cases',
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 10, chosen_by: 'agent' }],
    minutes: 2, method: { summary: 'Synthetic classifier', template: 'text-classify-small' },
  })
  jobs = new Jobs()
})

afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

async function start(python: EidolonInfra['python']): Promise<Runs> {
  const runs = new Runs({ async python(argv, options) {
    if (argv[0].endsWith('identity.py')) {
      options.onLine(JSON.stringify(destination))
      return { exitCode: 0, stderr: '' }
    }
    const [, command, path] = argv
    if (path && command === 'start') writeFileSync(path.replace(/\.json$/u, '.call'), 'fc-test')
    const outcome = await python(argv, options)
    if (path && command === 'stop') writeFileSync(path.replace(/\.json$/u, '.release.json'), JSON.stringify({
      app: 'ap-test', call: 'fc-test', state: 'STOPPED', tasks: 0,
    }))
    return outcome
  }, available: () => true }, jobs, {
    maxViewBytes: 65536, home: join(folder, 'orders'), cpuCores: 2, cpuMemoryMiB: 4096, gpuCores: 4, gpuMemoryMiB: 24576,
  })
  await approved(runs, record, 1)
  return runs
}

it.each([undefined, 'stop this job', 'cancelled by the user', 'session archived'])('waits for release after a Job cancellation (%s)', async reason => {
  const started = Promise.withResolvers<void>()
  const calls: string[] = []
  const runs = await start(async ([, command], { signal, onLine }) => {
    calls.push(String(command))
    if (command === 'stop') {
      onLine('{"stage":"stopped"}')
      return { exitCode: 0, stderr: '' }
    }
    onLine('{"stage":"submitted"}')
    started.resolve()
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    calls.push('exited')
    return { exitCode: null, stderr: '' }
  })
  await started.promise
  jobs.cancels[0]?.(reason)
  if (reason === 'cancelled by the user') await runs.stop(record, record.run())
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'killed', detail: 'run-1 was stopped' })
  expect(calls).toEqual(['start', 'exited', 'stop'])
  expect(record.run().end?.status).toBe('stopped')
})

it.each(['owner disposed', 'jobs service disposed', 'host shutdown'])('detaches the tracker on %s', async reason => {
  const started = Promise.withResolvers<void>()
  const calls: string[] = []
  await start(async ([, command], { signal, onLine }) => {
    calls.push(String(command))
    onLine('{"stage":"submitted"}')
    started.resolve()
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    return { exitCode: null, stderr: '' }
  })
  await started.promise
  jobs.cancels[0]?.(reason)
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'killed' })
  expect(record.active?.submitted).toBe(true)
  expect(calls).toEqual(['start'])
})

it('preserves an uncertain call and refuses a new training before reconciliation', async () => {
  const calls: string[] = []
  const runs = await start(([, command], { onLine }) => {
    calls.push(String(command))
    onLine('{"stage":"submitting"}')
    return Promise.resolve({ exitCode: 1, stderr: 'private connection diagnostics' })
  })
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed', detail: expect.stringContaining('may still run') })
  expect(JSON.stringify(await jobs.outcomes[0])).not.toContain('private connection')
  const saved = record
  expect(saved.active?.submitted).toBe(false)
  expect(() => runs.prepare(saved, 1)).toThrow('has not ended')
  expect(status(saved, runs, undefined, {})).toMatchObject({
    runs: [{ state: 'pending', submission: 'unconfirmed' }],
    detail: { state: 'pending', submission: 'unconfirmed', note: expect.stringContaining('Do not resubmit') },
  })
  expect(() => writeBrief(saved, { preserve_from_run: 'run-1', method: { params: { strength: 4 } } })).toThrow('completed run')
  await jobs.outcomes[1]
  expect(calls).toEqual(['start', 'follow'])
  expect(record.active?.id).toBe('run-1')
})

it('keeps a run open when stop exits successfully without confirming release', async () => {
  const runs = await start(([, command], { onLine }) => {
    if (command === 'start') onLine('{"stage":"submitted"}')
    return Promise.resolve({ exitCode: 0, stderr: '' })
  })
  await jobs.outcomes[0]
  await expect(runs.stop(record, record.run())).rejects.toMatchObject({ code: 'INFRA_FAILED' })
  expect(record.active?.id).toBe('run-1')
})
