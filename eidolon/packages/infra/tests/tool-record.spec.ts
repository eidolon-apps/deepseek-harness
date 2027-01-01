/** How a tool call publishes its change while jobs report the ends of their runs, and when it no longer may. */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { expect, it, vi } from 'vitest'
import { publishChange, toolRecord } from '../src/train/tool-record.ts'
import { laboratory, sessionId, world } from './support/lab.ts'
import { success } from './support/site.ts'

async function conversation() {
  const lab = await laboratory()
  const state = { turn: 1, folder: world.folder }
  lab.ctx.provide('workingDirectory', { get: () => state.folder, host: () => undefined })
  lab.ctx.provide('agents', { turnBoundaryOf: () => ({ openTurnStartSeq: state.turn }) })
  const session = { id: sessionId, header: {} as { origin?: string } }
  const call = (signal = new AbortController().signal) => ({
    token: Symbol() as ToolExecution['token'], callId: brandString<ToolExecution['callId']>('call'), signal, agent: { session },
  } as ToolExecution)
  const setGoal = (exec: ToolExecution, goal: string, meanwhile = () => {}) => publishChange(lab.ctx, exec, world.folder, record => {
    record.append({ kind: 'goal', goal })
    meanwhile()
    return record.revision
  })
  return { ...lab, state, session, call, setGoal }
}

it('applies a change again on the newest record when the end of a run was published in between', async () => {
  const { call, setGoal, store, site, jobs, launch, latest, record } = await conversation()
  const end = Promise.withResolvers<void>()
  site.script = { ...success(), hold: end.promise }
  await launch('first')
  const publish = store.publish.bind(store)
  const publishing = vi.spyOn(store, 'publish').mockImplementationOnce(async request => {
    end.resolve()
    await jobs.outcomes[0]
    return publish(request)
  })
  const { revision } = record()
  const { record: published, value } = await setGoal(call(), 'Answer sooner')
  expect(publishing).toHaveBeenCalledTimes(2)
  // The change saw the receipt the second time, and its own entry was added once.
  expect([value, published.revision]).toEqual([revision + 1, revision + 2])
  expect(latest('first')?.outcome?.status).toBe('done')
  expect(store.get(sessionId)!.entries.filter(entry => entry.kind === 'goal')).toMatchObject([{ goal: 'Answer sooner' }])
})

it('gives up with the conflict when the record changes every time', async () => {
  const { call, setGoal, store } = await conversation()
  const publish = store.publish.bind(store)
  let others = 0
  vi.spyOn(store, 'publish').mockImplementation(async request => {
    await publish({ ...request, operationId: `other-${String(++others)}`, entries: [{ kind: 'goal', at: new Date().toISOString(), goal: `Goal ${String(others)}` }] })
    return publish(request)
  })
  await expect(setGoal(call(), 'Mine')).rejects.toMatchObject({ code: 'PLAYGROUND_CONFLICT' })
  expect(others).toBe(5)
  expect(store.get(sessionId)!.entries).toHaveLength(5)
  expect(JSON.stringify(store.get(sessionId))).not.toContain('Mine')
})

it('publishes nothing for a change that stages nothing or that is refused', async () => {
  const { ctx, call, store } = await conversation()
  expect((await publishChange(ctx, call(), world.folder, () => 'nothing')).value).toBe('nothing')
  await expect(publishChange(ctx, call(), world.folder, record => {
    record.append({ kind: 'goal', goal: 'Half' })
    throw new Error('refused')
  })).rejects.toThrow('refused')
  expect(store.get(sessionId)).toBeUndefined()
})

it.each<[string, (lab: Awaited<ReturnType<typeof conversation>>) => void]>([
  ['a new turn began', ({ state }) => { state.turn = 2 }],
  ['the folder changed', ({ state }) => { state.folder = world.root }],
  ['the conversation was archived', ({ registry }) => { registry.archivedSessionIds.push(sessionId) }],
  ['the conversation moved to another workspace', ({ registry, other }) => { registry.owners.set(sessionId, other) }],
])('publishes nothing after %s, also when the call reads the record again', async (_case, change) => {
  const lab = await conversation()
  const exec = lab.call()
  toolRecord(lab.ctx, exec, world.folder)
  await expect(lab.setGoal(exec, 'Late', () => { change(lab) })).rejects.toMatchObject({ code: 'TRIAL_OUTDATED' })
  expect(() => toolRecord(lab.ctx, exec, world.folder)).toThrow(expect.objectContaining({ code: 'TRIAL_OUTDATED' }))
  expect(lab.store.get(sessionId)).toBeUndefined()
})

it('publishes nothing for a cancelled call and has no record for a conversation beside the main one', async () => {
  const { ctx, call, setGoal, session, store } = await conversation()
  const stop = new AbortController()
  await expect(setGoal(call(stop.signal), 'Late', () => { stop.abort(new Error('cancelled')) })).rejects.toThrow('cancelled')
  for (const origin of ['subagent', 'side']) {
    session.header.origin = origin
    expect(() => toolRecord(ctx, call(), world.folder)).toThrow(expect.objectContaining({ code: 'TRIAL_OUTDATED' }))
  }
  expect(store.get(sessionId)).toBeUndefined()
})
