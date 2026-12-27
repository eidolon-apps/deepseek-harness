/** Exercise the DSH Job cancellation order and the gap before the client receives a site acknowledgement. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { EidolonInfra } from '../src/service.ts'
import { status, writeBrief } from '../src/train/operations.ts'
import { Project } from '../src/train/record.ts'
import { Runs } from '../src/train/runs.ts'
import { Jobs } from './support/jobs.ts'

let folder: string
let jobs: Jobs
let project: Project
const destination = { site: 'https://test.invalid', workspace: 'test', user: '', environment: '' }

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'eidolon-recovery-'))
  const rows = Array.from({ length: 150 }, (_, i) => 'row-' + String(i) + ',' + String(i % 2))
  writeFileSync(join(folder, 'source.csv'), ['input,target', ...rows].join('\n'))
  writeBrief(folder, {
    data: 'source.csv', input: ['input'], answer: 'target', goal: 'Route synthetic cases',
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 10, chosen_by: 'agent' }],
    minutes: 2, method: { summary: 'Synthetic classifier', template: 'text-classify-small' },
  })
  project = Project.open(folder)
  jobs = new Jobs()
})

afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

function start(python: EidolonInfra['python']): Runs {
  const runs = new Runs({ python, available: () => true }, jobs, {
    home: join(folder, 'orders'), cpuCores: 2, cpuMemoryMiB: 4096, gpuCores: 4, gpuMemoryMiB: 24576,
  })
  runs.start(project, 1, {}, destination)
  return runs
}

it.each([undefined, 'stop this job', 'cancelled by the user', 'session archived'])('waits for release after a Job cancellation (%s)', async reason => {
  const started = Promise.withResolvers<void>()
  const calls: string[] = []
  const runs = start(async ([, command], { signal, onLine }) => {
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
  if (reason === 'cancelled by the user') await runs.stop(project, project.run())
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'killed', detail: 'run-1 was stopped' })
  expect(calls).toEqual(['start', 'exited', 'stop'])
  expect(Project.open(folder).run().end?.status).toBe('stopped')
})

it.each(['owner disposed', 'jobs service disposed', 'host shutdown'])('detaches the tracker on %s', async reason => {
  const started = Promise.withResolvers<void>()
  const calls: string[] = []
  start(async ([, command], { signal, onLine }) => {
    calls.push(String(command))
    onLine('{"stage":"submitted"}')
    started.resolve()
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    return { exitCode: null, stderr: '' }
  })
  await started.promise
  jobs.cancels[0]?.(reason)
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'killed' })
  expect(Project.open(folder).active?.submitted).toBe(true)
  expect(calls).toEqual(['start'])
})

it('preserves an uncertain call and refuses a new training before reconciliation', async () => {
  const calls: string[] = []
  const runs = start(([, command], { onLine }) => {
    calls.push(String(command))
    onLine('{"stage":"submitting"}')
    return Promise.resolve({ exitCode: 1, stderr: 'private connection diagnostics' })
  })
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed', detail: expect.stringContaining('may still run') })
  expect(JSON.stringify(await jobs.outcomes[0])).not.toContain('private connection')
  const saved = Project.open(folder)
  expect(saved.active?.submitted).toBe(false)
  expect(() => runs.start(saved, 1, {}, destination)).toThrow('has not ended')
  expect(status(saved, runs, undefined, {})).toMatchObject({
    runs: [{ state: 'pending', submission: 'unconfirmed' }],
    detail: { state: 'pending', submission: 'unconfirmed', note: expect.stringContaining('Do not resubmit') },
  })
  expect(() => writeBrief(saved, { preserve_from_run: 'run-1', method: { params: { strength: 4 } } })).toThrow('completed run')
  await jobs.outcomes[1]
  expect(calls).toEqual(['start', 'follow'])
  expect(Project.open(folder).active?.id).toBe('run-1')
})

it('keeps a run open when stop exits successfully without confirming release', async () => {
  const runs = start(([, command], { onLine }) => {
    if (command === 'start') onLine('{"stage":"submitted"}')
    return Promise.resolve({ exitCode: 0, stderr: '' })
  })
  await jobs.outcomes[0]
  await expect(runs.stop(project, project.run())).rejects.toMatchObject({ code: 'INFRA_FAILED' })
  expect(Project.open(folder).active?.id).toBe('run-1')
})
