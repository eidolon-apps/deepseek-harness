/** What a job knows about its run: a stop waits for the site, the end of this Host only detaches, and an unconfirmed call blocks another order. */

import { renameSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { laboratory, sessionId } from './support/lab.ts'
import { endless, success } from './support/site.ts'

/** @returns a run that the site acknowledged and that goes on. */
async function running() {
  const lab = await laboratory()
  lab.site.script = endless
  await lab.launch('long')
  await vi.waitFor(() => { expect(lab.jobs.progress.at(-1)).toBe('submitted') })
  return { ...lab, value: lab.latest('long')!, outcome: () => lab.latest('long')!.outcome }
}

it.each([undefined, 'stop this job', 'cancelled by the user', 'session archived'])('waits for the release after a cancelled job (%s)', async reason => {
  const { jobs, runs, record, value, site, outcome } = await running()
  jobs.cancels[0]!(reason)
  // A second request joins the one that is already under way.
  if (reason === 'cancelled by the user') await runs.stop(record(), value)
  expect(await jobs.outcomes[0]).toEqual({ status: 'killed', detail: `${value.start!.run} was stopped` })
  expect(site.commands).toEqual(['start', 'stop'])
  expect(outcome()).toEqual({ status: 'stopped' })
})

it.each(['owner disposed', 'jobs service disposed', 'host shutdown'])('leaves the run alone on %s', async reason => {
  const { jobs, trials, site, outcome } = await running()
  jobs.cancels[0]!(reason)
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'killed', detail: expect.stringContaining('Tracking stopped') })
  expect(site.commands).toEqual(['start'])
  expect(outcome()).toBeUndefined()
  expect(trials()).toMatchObject([{ status: 'pending', stage: 'submitted' }])
})

it.each(['silent', 'unreleased', 'failed'] as const)('keeps a run open when its stop ends %s', async stop => {
  const { jobs, runs, record, value, site, outcome } = await running()
  site.stop = stop
  await expect(runs.stop(record(), value)).rejects.toMatchObject({ code: 'INFRA_FAILED' })
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed', detail: expect.stringContaining('unconfirmed') })
  expect(outcome()).toBeUndefined()
  site.stop = 'confirmed'
  await runs.stop(record(), value)
  expect(outcome()).toEqual({ status: 'stopped' })
  expect(site.commands).toEqual(['start', 'stop', 'stop'])
})

it.each([
  ['preparing', /It may not have been deployed\./u],
  ['uploading', /It may not have been deployed\./u],
  ['deployed', /It was deployed\. No call is confirmed\./u],
  ['submitting', /No call is confirmed\./u],
  ['submitted', /It was submitted\. The outcome is unknown\./u],
] as const)('blocks another order while a call lost after %s is unconfirmed', async (lost, told) => {
  const lab = await laboratory()
  const { outcome, value } = await lab.run('first', { lost })
  expect(outcome).toMatchObject({ status: 'failed', detail: expect.stringMatching(told) })
  expect(outcome.detail).toContain('Do not start it again')
  expect(JSON.stringify(outcome)).not.toContain('private')
  expect(value.outcome).toBeUndefined()
  await expect(lab.launch('first')).rejects.toMatchObject({ code: 'RUN_ACTIVE' })
  expect(lab.site.commands).toEqual(['start'])
})

it('follows an open run only with its original order and only for its own conversation', async () => {
  const lab = await laboratory()
  await lab.run('first', { lost: 'submitted' })
  const open = () => lab.runs.unfinished(lab.record())
  expect(open()).toHaveLength(1)
  expect(open()[0]!.followed()).toBe(false)
  const folder = join(lab.settings.home, lab.record().key)
  renameSync(folder, folder + '-away')
  expect(() => { open()[0]!.follow(lab.jobs) }).toThrow('Cannot verify the original order')
  renameSync(folder + '-away', folder)
  lab.site.script = success()
  open()[0]!.follow(lab.jobs)
  expect(open()[0]!.followed()).toBe(true)
  await lab.jobs.outcomes[1]
  expect(lab.site.commands).toEqual(['start', 'follow'])
  expect(open()).toEqual([])
  expect(lab.record().sessionId).toBe(sessionId)
})
