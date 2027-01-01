/** Submitted runs are followed again without a user or an Agent asking for it. */
import type { JobSpec, JobView } from '@deepseek-ai/dsh-jobs'
import type { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { recoverRuns } from '../src/train/recovery.ts'
import { Jobs } from './support/jobs.ts'
import { laboratory, sessionId } from './support/lab.ts'
import { endless, success } from './support/site.ts'

const INTERVAL = 20

/** Submit a run, lose it with the first Host process, and start looking for it in the next one. */
async function restarted(live: boolean, prepare: (lab: Awaited<ReturnType<typeof laboratory>> & { listed: Partial<JobView>[] }) => void = () => {}) {
  const lab = await laboratory()
  await lab.run('long', { lost: 'submitted' })
  expect(lab.latest('long')!.outcome).toBeUndefined()
  lab.site.commands.length = 0
  const told: JobSpec[] = []
  const listed: Partial<JobView>[] = []
  const agents = { get: () => live ? {} : undefined }
  lab.ctx.provide('sessions', { get: () => undefined })
  lab.ctx.provide('sessionProjections', {})
  lab.ctx.provide('agents', agents)
  lab.ctx.provide('jobs', { start: (spec: JobSpec) => { told.push(spec) }, list: () => listed })
  lab.site.script = success()
  prepare({ ...lab, listed })
  const runs = lab.restarted({}, new Jobs())
  const plugin = lab.ctx.plugin({ name: 'recovery', apply(ctx: Context) { recoverRuns(ctx, [runs], INTERVAL) } })
  await plugin.await()
  return { ...lab, runs, commands: lab.site.commands, told, plugin, outcome: () => lab.latest('long')!.outcome }
}

it('records the end without an Agent and never submits again', async () => {
  const { commands, outcome, told } = await restarted(false)
  await expect.poll(outcome).toMatchObject({ status: 'done' })
  expect(commands).toEqual(['follow'])
  expect(told).toEqual([])
})

it('tells a live conversation once, with the same outcome as a followed job', async () => {
  const { outcome, told } = await restarted(true)
  await expect.poll(outcome).toMatchObject({ status: 'done' })
  await expect.poll(() => told.length).toBe(1)
  expect(told[0]).toMatchObject({ owner: sessionId, kind: 'trial', label: 'long v1 on Eidolon Infra' })
  await expect(told[0]!.run({} as never).done).resolves.toMatchObject({ status: 'completed', result: expect.stringContaining('"score"') })
})

it('leaves the news to a job of the conversation that is still following the run', async () => {
  const job: { kind: string; label: string; finishedAt?: number; detail?: string } = { kind: 'trial', label: 'long v1 on Eidolon Infra' }
  const { outcome, told } = await restarted(true, ({ listed }) => { listed.push(job) })
  await expect.poll(outcome).toMatchObject({ status: 'done' })
  await new Promise(resolve => setTimeout(resolve, INTERVAL * 3))
  expect(told).toEqual([])
  Object.assign(job, { finishedAt: Date.now(), detail: 'long completed' })
  await new Promise(resolve => setTimeout(resolve, INTERVAL * 3))
  expect(told).toEqual([])
})

it.each([
  ['lost contact', { finishedAt: Number.MAX_SAFE_INTEGER, detail: 'long v1 is unconfirmed.' }],
  ['told an earlier attempt', { finishedAt: 1, detail: 'long completed' }],
])('tells the end when the job of the conversation %s', async (_case, ended) => {
  const { told } = await restarted(true, ({ listed }) => { listed.push({ kind: 'trial', label: 'long v1 on Eidolon Infra', ...ended }) })
  await expect.poll(() => told.length).toBe(1)
})

it('keeps trying silently while the site is unreachable', async () => {
  const lab = await restarted(true, ({ site }) => { site.script = { lost: 'submitted' } })
  await expect.poll(() => lab.commands.length).toBeGreaterThan(1)
  expect(lab.outcome()).toBeUndefined()
  expect(lab.told).toEqual([])
  lab.site.script = success()
  await expect.poll(lab.outcome, { timeout: 3000 }).toMatchObject({ status: 'done' })
  expect(new Set(lab.commands)).toEqual(new Set(['follow']))
})

it.each<[string, (lab: Awaited<ReturnType<typeof laboratory>>) => void]>([
  ['is archived', ({ registry }) => { registry.archivedSessionIds.push(sessionId) }],
  ['moved to another workspace', ({ registry, other }) => { registry.owners.set(sessionId, other) }],
  ['cannot reach the CLI', ({ site }) => { site.available = false }],
])('leaves a run alone while its conversation %s', async (_case, prepare) => {
  const { commands, outcome } = await restarted(true, prepare)
  await new Promise(resolve => setTimeout(resolve, INTERVAL * 5))
  expect(commands).toEqual([])
  expect(outcome()).toBeUndefined()
})

it('shows a followed run as running, lets a person stop it, and detaches with the plugin', async () => {
  const lab = await restarted(true, ({ site }) => { site.script = endless })
  const status = () => lab.trials(lab.runs)[0]!.status
  await expect.poll(status).toBe('running')
  await lab.plugin.dispose()
  expect(status()).toBe('pending')
  expect(lab.commands).toEqual(['follow'])
  expect(lab.outcome()).toBeUndefined()
})

it('does not repeat an outcome that a person asked for', async () => {
  const lab = await restarted(true, ({ site }) => { site.script = endless })
  await expect.poll(() => lab.commands.length).toBe(1)
  await lab.runs.stop(lab.record(), lab.latest('long')!)
  expect(lab.outcome()).toEqual({ status: 'stopped' })
  await vi.waitFor(() => { expect(lab.commands).toEqual(['follow', 'stop']) })
  expect(lab.told).toEqual([])
})
