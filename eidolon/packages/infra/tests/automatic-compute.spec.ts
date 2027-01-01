/** Runs without a card: bound to the login that allowed them, refused when that permission changes, and never in place of another policy. */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { host, inputs, program } from './support/host.ts'
import { endless } from './support/site.ts'

const start = { action: 'start', ...program }
const run = { action: 'start', id: 'policy' }
const loginKey = 'ac'.repeat(32)

/** @returns a conversation whose signed-in account runs without a card until the grant is withdrawn. */
async function automatic() {
  const lab = await host()
  inputs()
  const grant = new AbortController()
  lab.site.account.loginKey = loginKey
  lab.site.autoCompute.mockReturnValue(grant.signal)
  return { ...lab, grant }
}

it('runs without a card under the login that allowed it, keeps that login out of every record, and asks again once it is withdrawn', async () => {
  const { tried, trial, site, jobs, ask, grant, settings, record, latest, logs } = await automatic()
  await tried(start)
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(ask).not.toHaveBeenCalled()
  expect(site.loginKeys).toEqual([loginKey])
  const order = readFileSync(join(settings.home, record().key, `${latest('policy')!.start!.run}.json`), 'utf8')
  expect(JSON.stringify([order, record().work.versions, logs, await jobs.outcomes[0]])).not.toContain(loginKey)
  grant.abort()
  ask.mockResolvedValueOnce('rejected')
  expect((await trial({ ...run, change: 'Again', gpus: 0, conclusions: [{ id: 'policy', verdict: 'keep', note: 'Good' }] })).error?.info?.code).toBe('APPROVAL_REJECTED')
  expect(site.commands).toEqual(['start'])
})

it('leaves a running call alone when the permission is withdrawn, and lets the user stop it', async () => {
  const { tried, site, jobs, row, grant } = await automatic()
  site.script = endless
  await tried(start)
  await vi.waitFor(() => { expect(jobs.progress.at(-1)).toContain('submitted') })
  grant.abort()
  expect(row('policy')?.status).toBe('running')
  await tried({ action: 'stop', id: 'policy' })
  expect(row('policy')?.status).toBe('stopped')
  expect(site.loginKeys).toEqual([loginKey, undefined])
})

it.each(['change of the login', 'withdrawal', 'replacement'])('refuses an order after a %s between the check and the dispatch', async what => {
  const { trial, site, ask, grant, latest } = await automatic()
  const { identify } = site
  let checks = 0
  site.identify = () => {
    if (++checks === 2) {
      if (what === 'withdrawal') grant.abort()
      else if (what === 'replacement') site.autoCompute.mockReturnValue(new AbortController().signal)
      else site.account.loginKey = 'be'.repeat(32)
    }
    return identify()
  }
  expect((await trial(start)).error?.info).toEqual({ name: 'TrainingError', code: 'TRIAL_OUTDATED' })
  expect(checks).toBe(2)
  expect(ask).not.toHaveBeenCalled()
  expect(latest('policy')?.start).toBeUndefined()
  expect(site.commands).toEqual([])
})

it('records a failed run that reached no site when the permission is withdrawn while the order is saved', async () => {
  const { tried, site, jobs, store, row, grant } = await automatic()
  await tried({ ...start, action: 'save' })
  const publish = store.publish.bind(store)
  vi.spyOn(store, 'publish').mockImplementation(async request => {
    const published = await publish(request)
    if (request.entries.some(entry => entry.kind === 'start')) grant.abort()
    return published
  })
  await tried(run)
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed', detail: expect.stringContaining('revoked') })
  expect(row('policy')).toMatchObject({ status: 'failed', failure: { reason: 'interrupted' } })
  expect(site.commands).toEqual([])
})

it('asks when the site cannot name the login', async () => {
  const { trial, site, ask } = await automatic()
  delete site.account.loginKey
  ask.mockResolvedValueOnce('rejected')
  expect((await trial(start)).error?.info?.code).toBe('APPROVAL_REJECTED')
  expect(site.autoCompute).not.toHaveBeenCalled()
  expect(site.commands).toEqual([])
})

it('respects a policy of DSH that refuses the call', async () => {
  const { trial, ctx, site, ask, row } = await automatic()
  ctx.on('tools/pre-execute', async (_exec, next) => {
    await next()
    return { kind: 'deny', reason: 'Blocked by policy' }
  })
  expect((await trial(start)).isError).toBe(true)
  expect(ask).not.toHaveBeenCalled()
  expect(row('policy')?.run).toBeUndefined()
  expect(site.commands).toEqual([])
})

it.each([false, true])('keeps a separate DSH request when automatic compute is %s', async isAutomatic => {
  const { trial, tried, ctx, site, jobs, ask } = isAutomatic ? await automatic() : await host()
  inputs()
  ctx.on('tools/pre-execute', async (exec, next) => {
    const prior = await next()
    if (exec.name !== 'train_trial' || prior.kind !== 'allow') return prior
    return { kind: 'ask', reason: 'Workspace policy', displayReason: { en: 'Review scope', zh: '检查范围', fr: 'Vérifier' } }
  })
  ask.mockResolvedValueOnce('rejected')
  expect((await trial(start)).error?.info?.code).toBe('APPROVAL_REJECTED')
  expect(site.commands).toEqual([])
  const [{ reason, displayReason }] = ask.mock.calls[0]!
  expect(reason).toContain('Workspace policy')
  expect(reason).not.toContain('Review scope')
  for (const [locale, text] of [['en', 'Review scope'], ['zh', '检查范围'], ['fr', 'Vérifier']] as const) expect(displayReason[locale]).toContain(text)
  for (const text of [reason, displayReason.zh]) expect(text?.includes('test.invalid')).toBe(!isAutomatic)
  await tried(run)
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(ask).toHaveBeenCalledTimes(2)
  expect(site.commands).toEqual(['start'])
})
