/** Direct human statements, their current visibility and recovery in the native Session projection. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createToolResultMessage, createUserMessage, ToolCallId, type FileBlock } from '@deepseek-ai/dsh-llm'
import { buildSessionHeader, SessionId, SessionLogOffset, type Session, type SessionEvent } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { deepFreeze } from '@deepseek-ai/dsh-util-values'
import { expect, it, onTestFinished, vi } from 'vitest'
import { ArtifactLocations } from '../src/train/artifacts.ts'
import { findFactMessages, hasFactMessage, verifiedFactMessages } from '../src/train/fact-locations.ts'
import { requireFactQuote } from '../src/train/fact-view.ts'

const key = 'eidolon/artifacts'
const id = SessionId('facts')

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** @messageProjection */
    'test/fact-rewrite': { seq: SessionSeq; text: string }
  }
}

async function host() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  const owner = await ctx.plugin(Object.assign(function factOwner() {}, { inject: ['sessionProjections'] }))
  const locations = await ArtifactLocations.register(owner.ctx)
  return { ctx, locations }
}

async function live() {
  const { ctx, locations } = await host()
  const data = await ctx.sessionData.create(buildSessionHeader(id))
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.effect(() => ctx.sessions.enter(session))
  ctx.sessions.announce(session)
  return { ctx, session, locations, data }
}

function say(session: Session, start: SessionEvent<'turn/start'>, text: string) {
  const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] })
  const event = session.append('user/message', message, { surfaceOp: 'append' })
  return { turnSeq: start.seq, messageSeq: event.seq, messageId: message.id }
}

it('binds a literal phrase only when it identifies one direct human message', async () => {
  const { session, locations } = await live()
  const start = session.append('turn/start', { turn: 1 })
  const original = say(session, start, 'Count 64. I checked 64 twice.')
  say(session, start, '> second-hand count 81\n\nCount revised to 46. @survey-2025.csv')
  expect(requireFactQuote(session, '64', locations)).toEqual(original)
  for (const quote of [' ', 'Count', 'count 81', 'survey-2025.csv', 'not reported']) {
    expect(() => requireFactQuote(session, quote, locations)).toThrow(/exactly one direct human message/u)
  }
})

it('keeps original counts and corrections separate from both save requests and returns every exact candidate', async () => {
  const { session, data, locations } = await live()
  const turn = (turn: number) => session.append('turn/start', { turn })
  const end = (turn: number) => session.append('turn/end', { turn, reason: { kind: 'completed' } })
  const first = say(session, turn(1), '两组分别有 114 和 132 条。')
  end(1)
  const save = say(session, turn(2), '保存判断。')
  end(2)
  const third = turn(3)
  const correction = say(session, third, '更正，第二组也是 114 条。')
  const repeated = say(session, third, '更正，第二组也是 114 条。')
  end(3)
  const revise = say(session, turn(4), '保存更正。')
  end(4)
  const before = session.seq
  expect(findFactMessages(session, '132', locations)).toEqual([first])
  expect(findFactMessages(session, '114', locations)).toEqual([first, correction, repeated])
  expect(findFactMessages(session, '也是 114', locations)).toEqual([correction, repeated])
  expect(findFactMessages(session, '保存', locations)).toEqual([save, revise])
  for (const fragment of ['', '  ', '１１４', '也是114', ' 132 条。 ']) expect(findFactMessages(session, fragment, locations)).toEqual([])
  const reads = vi.spyOn(session, 'deriveMessages')
  expect(verifiedFactMessages(session, [
    repeated, { ...first, turnSeq: third.seq }, correction, { ...first, messageSeq: save.messageSeq },
    first, { ...correction, messageId: repeated.messageId }, repeated,
  ], locations)).toEqual([repeated, correction, first, repeated])
  expect(reads).toHaveBeenCalledTimes(1)
  reads.mockRestore()
  expect(hasFactMessage(session, { ...first, messageSeq: first.turnSeq }, locations)).toBe(false)
  expect(hasFactMessage(session, first, locations)).toBe(true)
  expect(session.seq).toBe(before)
  expect(JSON.stringify(data.getState(key)?.value)).not.toMatch(/两组分别|第二组也是|保存更正/)
})

it('ignores injected context, tool receipts, derived copies, attached files and quoted or serialized references', async () => {
  const { session, locations } = await live()
  const start = session.append('turn/start', { turn: 1 })
  const hidden = [{ type: 'text', text: 'private 77' }] as const
  const context = createUserMessage({ source: { kind: 'system-prompt' }, content: hidden })
  const injection = session.append('user/message', context, { surfaceOp: 'append' })
  const derived = createUserMessage({ source: { kind: 'user' }, content: hidden })
  const copy = session.append('user/message', derived, { surfaceOp: 'append', sourceEventSeqs: [injection.seq] })
  const message = createToolResultMessage({ callId: ToolCallId('check'), content: hidden, isError: false })
  session.append('tool/result', { turn: 1, step: 1, message }, { surfaceOp: 'append' })
  const file: FileBlock = { type: 'file', attachment: {
    attachmentId: brandString<FileBlock['attachment']['attachmentId']>('sha256:' + 'a'.repeat(64)), name: 'private 77.txt', bytes: 77,
  } }
  const attachment = createUserMessage({ source: { kind: 'user' }, content: [file] })
  const attached = session.append('user/message', attachment, { surfaceOp: 'append' })
  for (const event of [injection, copy, attached]) {
    expect(hasFactMessage(session, { turnSeq: start.seq, messageSeq: event.seq, messageId: event.data.id }, locations)).toBe(false)
  }
  for (const text of [
    '> private 77\n> another line', '@[private 77](dsh-session:YWJj)', '@"/tmp/private 77.txt"', '@input-77.csv',
    '[eidolon-asset:' + 'b'.repeat(64) + ']\n{"kind":"dataset"}\n{"text":"private 77"}',
    '[proposal:00000000-0000-4000-8000-000000000001]\nprivate 77', '> [train_plan item@77]',
  ]) expect(hasFactMessage(session, say(session, start, text), locations)).toBe(false)
  const mixed = say(session, start, '> private 77\n\nDirect count 99\nverified @input-77.csv')
  expect(findFactMessages(session, '77', locations)).toEqual([])
  expect(findFactMessages(session, '99\nverified', locations)).toEqual([mixed])
  expect(findFactMessages(session, 'direct count', locations)).toEqual([])
  expect(hasFactMessage(session, mixed, locations)).toBe(true)
})

it('rejects an ambiguous message identity instead of choosing either occurrence', async () => {
  const { session, locations } = await live()
  const start = session.append('turn/start', { turn: 1 })
  const first = say(session, start, 'Count 51')
  const duplicate = session.append('user/message', {
    id: first.messageId, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Count 52' }],
  }, { surfaceOp: 'append' })
  expect(findFactMessages(session, '51', locations)).toEqual([])
  expect(hasFactMessage(session, first, locations)).toBe(false)
  expect(hasFactMessage(session, { ...first, messageSeq: duplicate.seq }, locations)).toBe(false)
})

it('rejects both a shadowed source and its replacement even when the replacement reuses the original id', async () => {
  const { session, locations } = await live()
  const start = session.append('turn/start', { turn: 1 })
  const original = say(session, start, 'Initial 38')
  const other = say(session, start, 'Initial 38')
  expect(findFactMessages(session, '38', locations)).toEqual([original, other])
  const replacement = session.append('user/message', {
    id: original.messageId, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Initial 38' }],
  }, {
    surfaceOp: { op: 'replace', startSeq: original.messageSeq, endSeq: original.messageSeq }, sourceEventSeqs: [original.messageSeq],
  })
  expect(findFactMessages(session, '38', locations)).toEqual([other])
  expect(hasFactMessage(session, original, locations)).toBe(false)
  expect(hasFactMessage(session, { ...original, messageSeq: replacement.seq }, locations)).toBe(false)
})

it('withdraws a position when a logged message projection changes the text under the same identity', async () => {
  const { ctx, session, locations } = await live()
  ctx.sessions.registerMessageProjection({
    type: 'test/fact-rewrite',
    project(event, context) {
      if (event.type !== 'test/fact-rewrite') return new Map()
      const { seq, text } = event.data
      const source = context.events[seq - context.baseSeq]
      if (source?.type !== 'user/message') return new Map()
      return new Map([[seq, deepFreeze({ ...source.data, content: [{ type: 'text' as const, text }] })]])
    },
  })
  const start = session.append('turn/start', { turn: 1 })
  const original = say(session, start, 'Stated 74')
  expect(hasFactMessage(session, original, locations)).toBe(true)
  session.append('test/fact-rewrite', { seq: original.messageSeq, text: 'Projected 47' })
  expect(hasFactMessage(session, original, locations)).toBe(false)
  expect(findFactMessages(session, '74', locations)).toEqual([])
  expect(findFactMessages(session, '47', locations)).toEqual([])
  expect(() => requireFactQuote(session, 'Stated 74', locations)).toThrow(/exactly one/u)
})

it('excludes inherited messages and all side or subagent messages while retaining a fork’s own words', async () => {
  const { ctx, session, locations } = await live()
  const parent = say(session, session.append('turn/start', { turn: 1 }), 'Count 83')
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const seed = await session.readEvents()
  for (const origin of ['rewind', 'side', 'subagent'] as const) {
    const header = buildSessionHeader(SessionId(origin), { origin, parentSession: session.id, isSeeded: true })
    const data = await ctx.sessionData.create(header, { seed, inheritedEventCount: SessionLogOffset(seed.length) })
    const child = ctx.sessions.prepare(data, { mode: 'create' })
    ctx.effect(() => ctx.sessions.enter(child))
    ctx.sessions.announce(child)
    const own = say(child, child.append('turn/start', { turn: 2 }), 'Count 83')
    expect(hasFactMessage(child, parent, locations)).toBe(false)
    expect(hasFactMessage(child, own, locations)).toBe(origin === 'rewind')
    expect(findFactMessages(child, '83', locations)).toEqual(origin === 'rewind' ? [own] : [])
    if (origin === 'rewind') expect(requireFactQuote(child, '83', locations)).toEqual(own)
    else expect(() => requireFactQuote(child, '83', locations)).toThrow(/exactly one/u)
  }
})

it('rebuilds the same locations from a checkpoint and suffix, a previous version and a fresh Session', async () => {
  const { session, data } = await live()
  const start = session.append('turn/start', { turn: 1 })
  const first = say(session, start, 'Count 42')
  const checkpoint = data.getState(key)!
  const row = { ver: checkpoint.meta.stateVersion!, seq: checkpoint.meta.seq, val: checkpoint.value }
  const second = say(session, start, 'Count 42 again')
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const events = await session.readEvents()
  const cold = await host()
  const read = async () => ({ eventState: 'detached', events: structuredClone(events) })
  cold.ctx.provide('sessionPersistence', { open: async () => ({
    header: session.header, id, inheritedEventCount: SessionLogOffset(0), read, close: async () => {},
  }) })
  let rows: object = {}
  cold.ctx.provide('sessionProjectionCache', { checkpointRowsFor: () => structuredClone(rows) })
  for (rows of [{ [key]: row }, { [key]: { ...row, ver: row.ver - 1 } }, { [key]: { ...row, val: {} } }, {}]) {
    const reopened = await cold.ctx.sessionData.open(id, { mode: 'read' })
    expect(reopened.getState(key)?.value).toEqual(data.getState(key)?.value)
  }
  const restored = await cold.ctx.sessionData.open(id, { mode: 'write' })
  const resumed = cold.ctx.sessions.prepare(restored, { mode: 'restore' })
  expect(findFactMessages(resumed, '42', cold.locations)).toEqual([first, second])
  await restored.close()
})
