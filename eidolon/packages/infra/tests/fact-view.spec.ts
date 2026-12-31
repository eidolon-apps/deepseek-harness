/** A real Session and SQLite store exercise the shared authorization and publication path. */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { buildSessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import { pinnedWork } from '../src/shared/research.ts'
import { ArtifactLocations } from '../src/train/artifacts.ts'
import { requireFactQuote, visiblePlan } from '../src/train/fact-view.ts'
import { planView, revisePlan } from '../src/train/plan.ts'
import { EidolonTraining } from '../src/train/remote.ts'
import { toolRecord } from '../src/train/tool-record.ts'
import { playgroundHost } from './playground-host.ts'

async function fixture() {
  const directory = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-fact-view-')))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    rmSync(directory, { recursive: true, force: true })
  })
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  const owner = await ctx.plugin(Object.assign(function facts() {}, { inject: ['sessionProjections'] }))
  const locations = await ArtifactLocations.register(owner.ctx)
  const sessionId = SessionId('research-owner')
  const data = await ctx.sessionData.create(buildSessionHeader(sessionId))
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.effect(() => ctx.sessions.enter(session))
  ctx.sessions.announce(session)
  const { store, registry, workspaceId } = await playgroundHost(ctx, directory)
  registry.owners.set(sessionId, workspaceId)
  await ctx.plugin(Connection).await()
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  const denied = new Set<string>()
  ctx.provide('remoteAccess', { allows: ({ id }: { id: string }) => !denied.has(id) })
  ctx.provide('workingDirectory', { get: () => directory, host: () => undefined })
  const agent = Object.assign({} as Agent, { session, ctx })
  const open = () => toolRecord(ctx, {
    token: Symbol() as ToolExecution['token'], callId: ToolCallId(randomUUID()), agent, signal: peer.signal,
  } as ToolExecution, directory, () => locations)
  new EidolonTraining(ctx, { progress: () => undefined, selfTest() { throw new Error('Unexpected test') } }, 65536,
    { summary: record => planView(record.work, record.sessionId, record.reportVolume) }, locations)
  const remote = ctx.extend({ invocation: {
    service: 'eidolonTraining', request: { namespace: 'eidolonTraining', method: 'snapshot', args: { sessionId } },
    peer, signal: peer.signal, uplink: () => { throw new Error('Unexpected uplink') },
  } }).eidolonTraining
  const read = () => remote.snapshot({ sessionId }, peer.signal)
  const turn = session.append('turn/start', { turn: 1 })
  const message = session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: 'The count was 42. Private annotation.' }], source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  const location = { turnSeq: turn.seq, messageSeq: message.seq, messageId: message.data.id }
  const edit = {
    revision: 0, goal: 'Review the count', items: [{
      id: 'a', title: 'Coverage', deliverable: 'proposal', question: 'Which group?', criteria: '42 observations',
      facts: [{ field: 'criteria', message: requireFactQuote(session, 'The count was 42', locations) }],
    }],
  }
  return { open, sessionId, workspaceId, store, denied, read, edit, location }
}

it('rechecks positions before publishing, including a revocation while queued', async () => {
  const { open, sessionId, workspaceId, store, denied, edit, location } = await fixture()
  const stale = open()
  const entry = revisePlan(stale.work, edit)
  const fact = entry.items[0]!.facts![0]!
  fact.message.messageId = createUserMessage({ content: [], source: { kind: 'user' } }).id
  stale.append(entry)
  await expect(stale.commit()).rejects.toMatchObject({ code: 'BRIEF_OUTDATED' })
  expect(store.get(sessionId)).toBeUndefined()
  const record = open()
  record.append(revisePlan(record.work, edit))
  const publication = record.commit()
  denied.add(workspaceId)
  await expect(publication).rejects.toMatchObject({ code: 'BRIEF_OUTDATED' })
  expect(store.get(sessionId)).toBeUndefined()
  denied.clear()
  const valid = open()
  valid.append(revisePlan(valid.work, edit))
  await valid.commit()
  const saved = store.get(sessionId)!
  expect(JSON.stringify(saved.entries)).toContain(location.messageId)
  expect(JSON.stringify(saved.entries)).not.toContain('The count was 42')
  expect(JSON.stringify(saved.entries)).not.toContain('Private annotation')
})

it('filters message links on read and restores the original link when access returns', async () => {
  const { open, sessionId, workspaceId, store, denied, read, edit, location } = await fixture()
  const record = open()
  record.append(revisePlan(record.work, edit))
  await record.commit()
  const before = store.history(sessionId)
  const snapshot = await read()
  expect(snapshot).toMatchObject({ plan: { items: [{ facts: [{ field: 'criteria', message: location }] }] } })
  if (snapshot.state !== 'empty' || !snapshot.plan) throw new Error('Missing plan')
  const missing = visiblePlan(snapshot.plan, undefined, undefined)
  expect(missing?.items[0]?.unavailableFacts).toEqual(['criteria'])
  expect(JSON.stringify(missing)).not.toContain(location.messageId)
  for (const id of [sessionId, workspaceId]) {
    denied.add(id)
    expect(await read()).toEqual({ state: 'forbidden' })
    expect(open).toThrow('changed')
    denied.delete(id)
    expect(await read()).toEqual(snapshot)
  }
  expect(store.history(sessionId)).toEqual(before)
  const item = {
    ...snapshot.plan.items[0]!, run: 'new', status: 'done' as const, approvedInputs: ['new inputs'],
    attempts: [{ run: 'old', status: 'failed' as const, approvedInputs: ['old inputs'] }],
  }
  expect(pinnedWork(item, 'old')?.approvedInputs).toEqual(['old inputs'])
  expect(pinnedWork(item, 'new')?.approvedInputs).toEqual(['new inputs'])
})
