/** Native Session, root tool metadata and cursor recovery of revision-bound positions. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { createToolResultMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { buildSessionHeader, SessionId, SessionLogOffset, type Session, type SessionEvent } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import { artifactReference } from '../src/shared/artifacts.ts'
import { proposalReference, type ProposalVersionId } from '../src/shared/board.ts'
import { historicalAssets } from '../src/train/assets.ts'
import { assetBody, assetMentions, type HistoricalSource } from '../src/shared/assets.ts'
import { ArtifactLocations } from '../src/train/artifacts.ts'
import { revisePlan } from '../src/train/plan.ts'
import { EidolonBoard } from '../src/train/playgrounds/board-remote.ts'
import { openRecord, playgroundHost } from './playground-host.ts'

const id = SessionId('artifact-owner')
const ownerId = brandString<SessionId>('00000000-0000-4000-8000-000000000001')
const another = brandString<SessionId>('00000000-0000-4000-8000-000000000002')
const commitId = '00000000-0000-4000-8000-000000000003'
const metadata = {
  eidolonTraining: { ownerId, version: 1 },
  eidolonArtifacts: { format: 1, commitId, kinds: ['brief', 'data'] },
}
const key = 'eidolon/artifacts'

async function host() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  const owner = await ctx.plugin(Object.assign(function artifactOwner() {}, { inject: ['sessionProjections'] }))
  const locations = await ArtifactLocations.register(owner.ctx)
  return { ctx, locations, owner }
}

async function live() {
  const { ctx, locations, owner } = await host()
  const data = await ctx.sessionData.create(buildSessionHeader(id))
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.effect(() => ctx.sessions.enter(session))
  ctx.sessions.announce(session)
  return { ctx, data, session, locations, owner }
}

it('rejects a collision with another state version without replacing the existing reader', async () => {
  const { ctx, session, locations, owner } = await live()
  await owner.dispose()
  const other = await ctx.sessionProjections.register({
    key, stateVersion: 42, stateSchema: z.number(), init: () => 0, apply: count => count + 1,
  })
  await expect(ArtifactLocations.register(ctx)).rejects.toThrow(/version/i)
  session.append('turn/start', { turn: 1 })
  expect(other.stateOf(session)).toBe(1)
  expect(locations.page(session, ownerId)).toEqual({ entries: [] })
})

function call(session: Session, id: string, name = 'train_brief', turn = 1, args = '{}') {
  return session.append('tool/call', { turn, step: 1, name, callId: ToolCallId(id), arguments: args })
}

function result(session: Session, id: string, meta: JsonValue = metadata, isError = false, turn = 1) {
  const message = createToolResultMessage({
    callId: ToolCallId(id), isError, content: [{ type: 'text', text: 'private sample' }],
  })
  return session.append('tool/result', { turn, step: 1, message, meta }, { surfaceOp: 'append' })
}

function cite(session: Session, text: string) {
  return session.append('user/message', createUserMessage({
    content: [{ type: 'text', text }], source: { kind: 'user' },
  }), { surfaceOp: 'append' })
}

it('links a published plan to the sole human request without storing message text or guessing between messages', async () => {
  const { session, locations, data } = await live()
  const start = session.append('turn/start', { turn: 1 })
  const prompt = cite(session, 'User-supplied figure 1.045')
  const plan = { eidolonTraining: { ownerId, version: 1, plan: true }, eidolonArtifacts: { format: 1, commitId, kinds: ['plan'] } }
  call(session, 'read', 'train_plan')
  result(session, 'read', plan)
  expect(locations.page(session, ownerId).entries[0]?.request).toBeUndefined()
  call(session, 'first', 'train_plan', 1, '{"revision":1}')
  result(session, 'first', { ...plan, eidolonTraining: { ...plan.eidolonTraining, version: 2 } })
  expect(locations.page(session, ownerId).entries[0]?.request).toEqual({
    turnSeq: start.seq, messageId: prompt.data.id, messageSeq: prompt.seq,
  })
  cite(session, 'Second possible source')
  call(session, 'ambiguous', 'train_plan', 1, '{"revision":2}')
  result(session, 'ambiguous', { ...plan, eidolonTraining: { ...plan.eidolonTraining, version: 3 } })
  expect(locations.page(session, ownerId).entries[0]?.request).toBeUndefined()
  expect(JSON.stringify(data.getState(key)?.value)).not.toContain('1.045')
})

it.each(['single', 'ambiguous'])('separates reported counts, save requests and later citations when the correction request is %s', async mode => {
  const { session, locations, data } = await live()
  const end = (turn: number) => session.append('turn/end', { turn, reason: { kind: 'completed' } })
  const save = (turn: number, revision: number, item: JsonValue) => {
    const args = { revision, goal: 'Compare groups', items: [item] }
    const callId = 'save-' + turn
    call(session, callId, 'train_plan', turn, JSON.stringify(args))
    return result(session, callId, {
      eidolonTraining: { ownerId: session.id, version: revision + 1, plan: true },
      eidolonArtifacts: { format: 1, commitId: crypto.randomUUID(), kinds: ['plan'] },
    }, false, turn)
  }
  session.append('turn/start', { turn: 1 })
  const counts = cite(session, 'The groups have 114 and 132 samples.')
  end(1)
  const firstSave = session.append('turn/start', { turn: 2 })
  const initial = cite(session, 'Save the comparison.')
  const item = { id: 'comparison', title: 'Group sizes', question: 'Are they paired?', deliverable: 'proposal' }
  const original = save(2, 0, { ...item, why: 'Reported counts are 114 and 132.' })
  end(2)
  const source = locations.page(session, session.id).entries[0]!
  session.append('turn/start', { turn: 3 })
  const correction = cite(session, 'The second group actually has 114 samples.')
  end(3)
  const secondSave = session.append('turn/start', { turn: 4 })
  if (mode === 'ambiguous') cite(session, 'Keep the original comparison.')
  const update = cite(session, 'Save the correction.')
  const checkpoint = data.getState(key)!
  const corrected = save(4, 1, {
    ...item, id: 'correction', why: 'Both groups have 114 samples.',
    sources: [{ id: item.id, version: 1, relation: 'revise', role: 'Original comparison' }],
  })
  end(4)
  const review = session.append('turn/start', { turn: 5 })
  const quote = cite(session, artifactReference(source, 'plan') + '\nShow the first comparison.')
  end(5)

  const request = { turnSeq: firstSave.seq, messageSeq: initial.seq, messageId: initial.data.id }
  const revised = { turnSeq: secondSave.seq, messageSeq: update.seq, messageId: update.data.id }
  const citation = { turnSeq: review.seq, messageSeq: quote.seq, messageId: quote.data.id }
  const { entries } = locations.page(session, session.id)
  expect(entries.map(row => [row.resultSeq, row.request, row.citation])).toEqual([
    [original.seq, request, citation],
    [corrected.seq, mode === 'single' ? revised : undefined, undefined],
    [original.seq, request, undefined],
  ])
  const positions = entries.flatMap(row => [row.request?.messageSeq, row.citation?.messageSeq])
  expect(positions).not.toContain(counts.seq)
  expect(positions).not.toContain(correction.seq)
  const expected = data.getState(key)?.value
  expect(JSON.stringify(expected)).not.toMatch(/The groups have|The second group|Save the correction|Reported counts|Both groups/)
  const row = { ver: checkpoint.meta.stateVersion!, seq: checkpoint.meta.seq, val: checkpoint.value }
  await expectRecovery(await session.readEvents(), row, expected)
})

it('withholds published request positions on Session or workspace revocation and ignores unpublished results', async () => {
  const directory = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-positions-')))
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }))
  const { ctx, session, locations } = await live()
  const { store, registry, workspaceId } = await playgroundHost(ctx, directory)
  registry.owners.set(id, workspaceId)
  await ctx.plugin(Connection).await()
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  const denied = new Set<string>()
  ctx.provide('remoteAccess', { allows: ({ id }: { id: string }) => !denied.has(id) })
  new EidolonBoard(ctx, locations)
  const remote = ctx.extend({ invocation: {
    service: 'eidolonBoard', request: { namespace: 'eidolonBoard', method: 'artifacts', args: { sessionId: id } },
    peer, signal: peer.signal, uplink: () => { throw new Error('Unexpected uplink') },
  } }).eidolonBoard
  const read = () => remote.artifacts({ sessionId: id }, peer.signal)
  const record = openRecord(store, workspaceId, id, directory)
  const edit = { revision: 0, goal: 'Compare', items: [{ id: 'study', title: 'Scope', question: 'Which groups?', deliverable: 'proposal' }] }
  session.append('turn/start', { turn: 1 })
  const prompt = cite(session, 'Save the scope.')
  call(session, 'save', 'train_plan', 1, JSON.stringify(edit))
  record.append(revisePlan(record.work, edit))
  await record.commit()
  const target = { ownerId: id, version: 1, plan: true }
  const published = { format: 1, commitId: record.commitId!, kinds: ['plan'] }
  result(session, 'save', { eidolonTraining: target, eidolonArtifacts: published })
  call(session, 'unpublished', 'train_plan')
  result(session, 'unpublished', { eidolonTraining: target, eidolonArtifacts: { ...published, commitId } })
  expect(locations.page(session, id).entries).toHaveLength(2)
  const before = store.history(id)
  const visible = await read()
  expect(visible).toMatchObject({ state: 'ready', page: { entries: [{ callId: 'save', request: { messageId: prompt.data.id } }] } })
  for (const resource of [id, workspaceId]) {
    denied.add(resource)
    expect(await read()).toEqual({ state: 'forbidden' })
    denied.delete(resource)
    expect(await read()).toEqual(visible)
  }
  expect(store.history(id)).toEqual(before)
})

it('pairs two destinations with one real result, drops failures and ignores legacy or unsupported metadata', async () => {
  const { ctx, data, session, locations } = await live()
  const start = session.append('turn/start', { turn: 1 })
  const first = call(session, 'first')
  const pending = data.getState(key)?.value
  call(session, 'foreign', 'other')
  result(session, 'foreign')
  expect(data.getState(key)?.value).toBe(pending)
  call(session, 'failed')
  result(session, 'failed', metadata, true)
  result(session, 'failed')
  call(session, 'old')
  result(session, 'old', { eidolonTraining: metadata.eidolonTraining })
  for (const [index, override] of [{ format: 2 }, { kinds: ['brief', 'brief'] }, { kinds: ['run'] }, { commitId: 'bad' }].entries()) {
    const next = 'unknown' + index
    call(session, next)
    result(session, next, { ...metadata, eidolonArtifacts: { ...metadata.eidolonArtifacts, ...override } })
  }
  const finish = result(session, 'first')
  result(session, 'first')
  call(session, 'forgotten')
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  session.append('turn/start', { turn: 2 })
  result(session, 'forgotten', metadata, false, 2)
  const page = locations.page(session, ownerId)
  expect(page.entries).toEqual([{
    target: metadata.eidolonTraining, commitId, kinds: ['brief', 'data'],
    turnSeq: start.seq, callSeq: first.seq, resultSeq: finish.seq, callId: 'first',
  }])
  expect(locations.page(session, another)).toEqual({ entries: [] })
  const commit = page.entries[0]!.commitId
  expect(locations.hasCard(session, ownerId, commit, 'data', { version: 1 })).toBe(true)
  expect(locations.hasCard(session, ownerId, commit, 'run', { version: 1 })).toBe(false)
  expect(locations.hasCard(session, ownerId, commit, 'data', { version: 2 })).toBe(false)
  expect(locations.hasCard(session, another, commit, 'data', { version: 1 })).toBe(false)
  expect(ctx.sessionProjections.getProjections(session).values).not.toHaveProperty(key)
  expect(JSON.stringify(data.getState(key))).not.toContain('private sample')
})

it('excludes inherited positions and citations from a fork while indexing its own results', async () => {
  const { ctx, session, locations } = await live()
  const seed = [
    session.append('turn/start', { turn: 1 }), call(session, 'parent'), result(session, 'parent'),
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
  const parent = locations.page(session, ownerId).entries[0]!
  const header = { ...buildSessionHeader(SessionId('fork')), parentSession: session.id, isSeeded: true }
  const data = await ctx.sessionData.create(header, { seed, inheritedEventCount: SessionLogOffset(seed.length) })
  const fork = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.effect(() => ctx.sessions.enter(fork))
  ctx.sessions.announce(fork)
  fork.append('turn/start', { turn: 2 })
  cite(fork, artifactReference(parent, 'brief'))
  expect(locations.page(fork, ownerId)).toEqual({ entries: [] })
  call(fork, 'child', 'train_brief', 2)
  result(fork, 'child', metadata, false, 2)
  expect(locations.page(fork, ownerId).entries.map(entry => entry.callId)).toEqual(['child'])
  expect(locations.page(session, ownerId).entries).toEqual([parent])
})

it('keeps two runs within the same commit independent for placement', async () => {
  const { session, locations } = await live()
  session.append('turn/start', { turn: 1 })
  for (const id of ['run-1', 'run-2']) {
    call(session, id, 'train_status')
    result(session, id, {
      eidolonTraining: { ownerId, version: 1, runId: id },
      eidolonArtifacts: { format: 1, commitId, kinds: ['run', 'evaluation'] },
    })
  }
  const page = locations.page(session, ownerId)
  expect(page.entries.map(entry => entry.target.runId)).toEqual(['run-2', 'run-1'])
  const commit = page.entries[0]!.commitId
  expect(locations.hasCard(session, ownerId, commit, 'run', { version: 1, runId: 'run-2' })).toBe(true)
  expect(locations.hasCard(session, ownerId, commit, 'evaluation', { version: 1, runId: 'run-1' })).toBe(true)
  expect(locations.hasCard(session, ownerId, commit, 'run', { version: 1, runId: 'run-3' })).toBe(false)
})

it('publishes each section once in a turn and preserves independent retests in later commits', async () => {
  const { session, locations } = await live()
  const target = { ...metadata.eidolonTraining, runId: 'run-1' }
  session.append('turn/start', { turn: 1 })
  for (const [id, name, commit, kinds] of [
    ['first', 'train_status', commitId, ['run', 'evaluation']],
    ['errors', 'train_errors', commitId, ['evaluation']],
    ['poll', 'train_status', commitId, ['run', 'evaluation']],
    ['check', 'train_verify', another, ['evaluation']],
    ['refresh', 'train_status', another, ['run', 'evaluation']],
    ['again', 'train_verify', another, ['evaluation']],
    ['trial', 'train_deliver', commitId, ['delivery']],
    ['wrong', 'train_deliver', another, ['evaluation']],
  ] as const) {
    call(session, id, name)
    result(session, id, { eidolonTraining: target, eidolonArtifacts: { format: 1, commitId: commit, kinds: [...kinds] } })
  }
  expect(locations.page(session, ownerId).entries).toMatchObject([
    { callId: 'trial', kinds: ['delivery'] },
    { callId: 'refresh', kinds: ['run', 'evaluation'] },
    { callId: 'check', kinds: ['evaluation'], assessment: 'independent' },
    { callId: 'first', kinds: ['run', 'evaluation'] },
  ])
  const items = locations.page(session, ownerId).entries
  expect(items[1]!.assessment).toBeUndefined()
  const independent = { ...target, assessment: 'independent' as const }
  expect(locations.hasCard(session, ownerId, items[1]!.commitId, 'evaluation', independent)).toBe(true)
  expect(locations.hasCard(session, ownerId, items[1]!.commitId, 'evaluation', { ...target, assessment: 'internal' })).toBe(true)
  expect(locations.hasCard(session, ownerId, items[3]!.commitId, 'evaluation', independent)).toBe(false)
})

it('pages over interleaved playgrounds using the user message sequence for citations', async () => {
  const { session, locations } = await live()
  session.append('turn/start', { turn: 1 })
  for (let index = 0; index < 65; index++) {
    call(session, 'own-' + index)
    result(session, 'own-' + index, { ...metadata, eidolonTraining: { ownerId, version: index + 1 } })
    call(session, 'other-' + index)
    result(session, 'other-' + index, { ...metadata, eidolonTraining: { ownerId: another, version: index + 1 } })
  }
  const source = locations.page(session, ownerId).entries[0]!
  const quote = artifactReference(source, 'data')
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const second = session.append('turn/start', { turn: 2 })
  cite(session, quote + '\n' + quote)
  cite(session, quote.replace('data', 'run'))
  cite(session, quote.replace(commitId, ownerId))
  const actual = cite(session, 'Why?\n' + quote)
  const first = locations.page(session, ownerId)
  expect(first.entries[0]).toEqual({
    ...source, kinds: ['data'], citation: { messageSeq: actual.seq, messageId: actual.data.id, turnSeq: second.seq },
  })
  expect(first.entries[1]).toEqual(source)
  const next = locations.page(session, ownerId, first.beforeSeq)
  const all = [...first.entries, ...next.entries]
  expect(first.entries).toHaveLength(64)
  expect(next.entries).toHaveLength(2)
  expect(next.beforeSeq).toBeUndefined()
  expect(all.slice(1).map(value => value.callId)).toEqual(Array.from({ length: 65 }, (_, i) => 'own-' + (64 - i)))
  expect(locations.page(session, ownerId, 0)).toEqual({ entries: [] })
})

it('recovers a pending call and its later citation from a checkpoint, a stale row and a cold log', async () => {
  const { data, session, locations, owner, ctx } = await live()
  const events: SessionEvent[] = []
  events.push(session.append('turn/start', { turn: 1 }), call(session, 'source'))
  const checkpoint = data.getState(key)!
  const row = { ver: checkpoint.meta.stateVersion!, seq: checkpoint.meta.seq, val: checkpoint.value }
  events.push(result(session, 'source'))
  const source = locations.page(session, ownerId).entries[0]!
  events.push(session.append('turn/end', { turn: 1, reason: { kind: 'completed' } }))
  const turn = session.append('turn/start', { turn: 2 })
  events.push(turn)
  events.push(cite(session, '> ' + artifactReference(source, 'brief') + '\n> Saved brief\n\nExplain this result'))
  const versionId = brandString<ProposalVersionId>(commitId)
  const token = proposalReference(versionId)
  const mention = cite(session, token + '\nUse the saved version')
  events.push(mention, cite(session, token + '\n' + token), cite(session, token.replace('-4000-', '-0000-')))
  expect(locations.latest(session)).toBe(mention.seq)
  expect([...locations.proposalCitations(session)]).toEqual([[versionId, {
    messageSeq: mention.seq, messageId: mention.data.id, turnSeq: turn.seq,
  }]])
  events.push(session.append('turn/end', { turn: 2, reason: { kind: 'completed' } }))
  const expected = data.getState(key)?.value
  expect(locations.page(session, ownerId).entries).toHaveLength(2)
  await expectRecovery(events, row, expected)
  await owner.dispose()
  expect(data.getState(key)?.meta.registered).toBe(false)
  const replacement = await ArtifactLocations.register(ctx)
  expect(replacement.page(session, ownerId)).toEqual(locations.page(session, ownerId))
})

async function expectRecovery(events: readonly SessionEvent[], row: { ver: number; seq: number; val: unknown }, expected: unknown) {
  const cold = await host()
  const read = vi.fn(async () => ({ eventState: 'detached', events: structuredClone(events) }))
  const close = vi.fn(async () => {})
  const header = buildSessionHeader(id)
  cold.ctx.provide('sessionPersistence', { open: async () => ({ header, id, inheritedEventCount: SessionLogOffset(0), read, close }) })
  let checkpointRows: object = {}
  cold.ctx.provide('sessionProjectionCache', { checkpointRowsFor: () => checkpointRows })
  for (const stored of [{ [key]: row }, { [key]: { ...row, ver: 1 } }, { [key]: { ...row, ver: 999 } }, { [key]: { ...row, val: {} } }, {}]) {
    checkpointRows = structuredClone(stored)
    const opened = await cold.ctx.sessionData.open(id, { mode: 'read' })
    expect(opened.getState(key)?.value).toEqual(expected)
  }
  expect(close).toHaveBeenCalledTimes(5)
}

it('keeps paired prior measurements read-only and omits private strings, failures and inherited approvals', async () => {
  const { session, locations, data } = await live()
  session.append('turn/start', { turn: 1 })
  const meta = {
    eidolonTraining: { projectId: ownerId, version: 1, runId: 'run-1' },
    eidolonArtifacts: { format: 1, commitId, kinds: ['evaluation'] },
  }
  const retest = {
    rows: 1000, whole: { candidate: 50, baseline: 257 }, critical: { eligible: 500, candidate: 36, baseline: 32 }, verdict: 'passed',
  }
  call(session, 'bad', 'train_verify')
  result(session, 'bad', meta, true)
  call(session, 'wrong', 'train_brief')
  result(session, 'wrong', meta)
  call(session, 'checked', 'train_verify')
  const proof = { weights: '1'.repeat(64), scoring: '2'.repeat(64), digest: '3'.repeat(64) }
  const content = { run: 'run-1', version: 1, ...retest, ...proof, input: 'private text', name: 'private service' }
  const message = createToolResultMessage({
    callId: ToolCallId('checked'), isError: false, content: [{ type: 'text', text: JSON.stringify(content) }],
  })
  const entry = session.append('tool/result', { turn: 1, step: 1, message, meta }, { surfaceOp: 'append' })
  expect(locations.archive(session)).toEqual([expect.objectContaining({ resultSeq: entry.seq, retest, independent: true })])
  const keyHash = brandString<HistoricalSource>('a'.repeat(64))
  const [evaluation] = historicalAssets(keyHash, locations.archive(session))
  expect(evaluation).toMatchObject({ kind: 'evaluation', summary: { type: 'independent', errors: 50, critical: 36, eligible: 500 } })
  expect(JSON.parse(evaluation!.content)).toEqual({ ...retest, ...proof })
  const body = assetBody(evaluation!)
  expect([...assetMentions('[eidolon-asset:' + evaluation!.id + '/' + keyHash + ']\n' + body)])
    .toMatchObject([{ id: evaluation!.id, history: keyHash, body }])
  expect(JSON.stringify(data.getState(key))).not.toMatch(/private|projectId|approval/u)
  expect(locations.page(session, ownerId)).toEqual({ entries: [] })
  expect(locations.hasCard(session, ownerId, locations.archive(session)[0]!.commitId, 'evaluation', { version: 1, runId: 'run-1' })).toBe(false)
})

it('indexes multiple incoming references as positions and digests without persisting pasted data in the projection', async () => {
  const { session, locations, data } = await live()
  session.append('turn/start', { turn: 1 })
  const ids = ['a'.repeat(64), 'b'.repeat(64)]
  const sent = cite(session, ids.map(id => '[eidolon-asset:' + id + ']\n{"kind":"dataset"}\n{"text":"not authorized"}\n').join('\n'))
  cite(session, '[eidolon-asset:' + ids[0] + ']\nmissing body')
  expect(locations.references(session).map(row => [row.id, row.messageSeq])).toEqual(ids.reverse().map(id => [id, sent.seq]))
  expect(JSON.stringify(data.getState(key))).not.toContain('not authorized')
  expect(locations.archive(session)).toEqual([])
})
