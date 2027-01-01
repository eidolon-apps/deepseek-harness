/** What a card covers: exactly the site, account, folder, trial and files that the user saw. Anything else sends nothing. */

import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { Approvals } from '../src/train/execution.ts'
import { saveTrial } from '../src/train/history.ts'
import { destination } from '../src/train/identity.ts'
import { trialId } from '../src/train/program.ts'
import { host, inputs, program } from './support/host.ts'
import { world } from './support/lab.ts'

const start = { action: 'start', ...program }

/** @returns a conversation with the files of the trial, and a check that nothing was written or sent. */
async function prepared(limits: Parameters<typeof host>[0] = {}) {
  const lab = await host(limits)
  inputs()
  const nothingSent = () => {
    expect(lab.latest('policy')?.start).toBeUndefined()
    expect(existsSync(lab.settings.home)).toBe(false)
    expect(lab.site.commands).toEqual([])
  }
  return { ...lab, nothingSent }
}

it('lets one tool execution use its card once and no other execution use it', () => {
  const cards = new Approvals<string>()
  const token = (): ToolExecution['token'] => Symbol() as ToolExecution['token']
  const [approved, other] = [token(), token()]
  cards.bind(approved, 'run-1')
  expect(() => cards.take(other)).toThrow(expect.objectContaining({ code: 'TRIAL_OUTDATED' }))
  expect(cards.take(approved)).toBe('run-1')
  expect(() => cards.take(approved)).toThrow(expect.objectContaining({ code: 'TRIAL_OUTDATED' }))
})

it.each(['site', 'workspace', 'user', 'environment'] as const)('sends nothing when the connected %s changed while the card was open', async field => {
  const { trial, site, ask, logs, nothingSent } = await prepared()
  Object.assign(site.account, { user: 'somebody', environment: 'dev' })
  ask.mockImplementationOnce(async () => {
    site.account[field] += '-other'
    return 'allowed-once'
  })
  expect((await trial(start)).error?.info).toEqual({ name: 'TrainingError', code: 'TRIAL_OUTDATED' })
  expect(ask.mock.calls[0]![0].reason).toContain('https://test.invalid / lab / somebody / dev')
  expect(JSON.stringify(logs)).not.toContain('somebody')
  nothingSent()
})

it('sends nothing when the trial was edited while the card was open', async () => {
  const { trial, ask, record, nothingSent } = await prepared()
  ask.mockImplementationOnce(async () => {
    const other = record()
    other.append(saveTrial(other.work, { id: trialId.parse('policy'), title: 'Another question' })!)
    await other.commit()
    return 'allowed-once'
  })
  expect((await trial(start)).error?.info).toEqual({ name: 'TrainingError', code: 'TRIAL_OUTDATED' })
  nothingSent()
})

it('sends nothing when the conversation moved to an identical copy of its folder while the card was open', async () => {
  const { trial, ask, nothingSent } = await prepared()
  const copy = join(world.root, 'copy')
  cpSync(world.folder, copy, { recursive: true })
  ask.mockImplementationOnce(async () => {
    world.folder = copy
    return 'allowed-once'
  })
  expect((await trial(start)).error?.info).toEqual({ name: 'TrainingError', code: 'TRIAL_OUTDATED' })
  nothingSent()
})

it('sends nothing when the user declines', async () => {
  const { trial, ask, nothingSent } = await prepared()
  ask.mockResolvedValueOnce('rejected')
  expect((await trial(start)).error?.info).toEqual({ name: 'ApprovalError', code: 'APPROVAL_REJECTED' })
  expect(ask).toHaveBeenCalledOnce()
  nothingSent()
})

it('sends nothing when another plugin allows the call before a card could be prepared', async () => {
  const { refused, ctx, ask, nothingSent } = await prepared()
  ctx.on('tools/pre-execute', async () => ({ kind: 'allow' }), { prepend: true })
  expect(await refused(start)).toContain('It was not prepared for approval')
  expect(ask).not.toHaveBeenCalled()
  nothingSent()
})

it('keeps the confirmation when the site cannot be reached for a moment after it', async () => {
  const { trial, site, ask, latest } = await prepared({ reconnectSeconds: 5 })
  const connected = site.identify
  const interrupted = vi.fn(() => interrupted.mock.calls.length < 2 ? { exitCode: 4 } : connected())
  ask.mockImplementationOnce(async () => {
    site.identify = interrupted
    return 'allowed-once'
  })
  expect((await trial(start)).error).toBeUndefined()
  expect(interrupted).toHaveBeenCalledTimes(2)
  expect(ask).toHaveBeenCalledOnce()
  expect(latest('policy')?.start).toBeDefined()
})

it('sends nothing when the site stays unreachable, or the user stops the wait', async () => {
  const { trial, site, ask, nothingSent } = await prepared({ reconnectSeconds: 2 })
  const unreachable = vi.fn(() => ({ exitCode: 4 }))
  site.identify = unreachable
  expect((await trial(start)).error?.info).toEqual({ name: 'TrainingError', code: 'INFRA_FAILED' })
  expect(unreachable).toHaveBeenCalledTimes(2)
  const controller = new AbortController()
  const stopped = expect(destination(site.infra, controller.signal, 300)).rejects.toThrow()
  await vi.waitFor(() => { expect(unreachable).toHaveBeenCalledTimes(3) })
  controller.abort()
  await stopped
  expect(unreachable).toHaveBeenCalledTimes(3)
  expect(ask).not.toHaveBeenCalled()
  nothingSent()
})

it.each<[string, { exitCode: number; answer?: object }, RegExp]>([
  ['the site cannot be reached', { exitCode: 4 }, /port forwarding/u],
  ['nobody is signed in', { exitCode: 1 }, /Connect to the intended Eidolon Infra workspace/u],
  ['the answer has a field nobody expects', { exitCode: 0, answer: { site: 'https://test.invalid', workspace: 'lab', user: 'somebody', environment: '', secret: 'private-field' } }, /Connect to the intended Eidolon Infra workspace/u],
])('asks for no approval when %s, and repeats nothing the command printed', async (_case, answer, message) => {
  const { trial, site, ask, logs, nothingSent } = await prepared()
  site.identify = () => answer
  const { error, content } = await trial(start)
  expect(error?.info).toEqual({ name: 'TrainingError', code: 'INFRA_FAILED' })
  expect(content).toEqual([{ type: 'text', text: expect.stringMatching(message) }])
  expect(JSON.stringify(logs)).not.toMatch(/private-|somebody/u)
  expect(ask).not.toHaveBeenCalled()
  nothingSent()
})
