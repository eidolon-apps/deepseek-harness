/** File-backed Playground saves through the same access checks and shared writer as project publication. */
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { StorageError } from '@deepseek-ai/dsh-storage'
import { SessionId, SessionSeq, type SessionEventMap } from '@deepseek-ai/dsh-session/types'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import Tools, { type ToolExecution } from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { readSuggestion, revisedChoices, REVISION_TOOL } from '../src/shared/revision.ts'
import { registerRevision } from '../src/train/revision.ts'
import type { PeerScope, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { expect, it, onTestFinished } from 'vitest'
import type { ProposalInput, SaveOperationId } from '../src/shared/board.ts'
import { amend } from '../src/train/brief.ts'
import { divide } from '../src/train/split.ts'
import { readTable } from '../src/train/table.ts'
import { EidolonBoard } from '../src/train/remote.ts'
import { projectHost } from './project-host.ts'

const sessionId = SessionId('first')
const second = SessionId('second')
const session = { sessionId }
const signal = new AbortController().signal
const operation = () => brandString<SaveOperationId>(randomUUID())
const proposal = (): ProposalInput => ({
  sessionId, revision: 0, operationId: operation(), choices: { scenario: 'refundPromise', method: 'dpo', updates: 'LoRA', locked: ['method'] },
})
const placement = { x: 10, y: 20, width: 360, height: 290, hidden: false }

function fixture() {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-board-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  return async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    const projects = await projectHost(ctx, folder)
    await ctx.plugin(Connection).await()
    const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } })
    const caller = (peer: PeerScope = owner) => {
      const invocation: RemoteInvocation = {
        service: 'eidolonBoard', request: { namespace: 'eidolonBoard', method: 'board', args: {} },
        peer, signal: peer.signal, uplink: () => { throw new Error('Unexpected uplink') },
      }
      return ctx.extend({ invocation }).eidolonBoard
    }
    const denied = new Set<string>()
    ctx.provide('remoteAccess', { allows: ({ id }: { id: string }) => !denied.has(id) })
    ctx.provide('sessions', { get: (id: SessionId) => ({ id, header: { id, origin: id === 'child' ? 'subagent' : undefined } }) })
    new EidolonBoard(ctx)
    for (const id of [sessionId, second, SessionId('child')]) projects.registry.owners.set(id, projects.workspaceId)
    return { ...projects, remote: caller(), caller, denied, ctx, folder }
  }
}

it('publishes an exact version once, checks locks and restores both versions and private positions after reopening SQLite', async () => {
  const open = fixture()
  const { ctx, remote, store, workspaceId } = await open()
  const input = proposal()
  expect(await remote.preview(input, signal)).toMatchObject({ state: 'ready', assessment: { signal: 'preferences', issues: ['verifyMaterial', 'verifySite'] } })
  const stream = remote.followBoard(session, signal)[Symbol.asyncIterator]()
  const empty = { state: 'ready', versions: [], layout: { revision: 0, items: [] } }
  expect((await stream.next()).value).toEqual(empty)
  const saved = await remote.saveProposal(input, signal)
  if (saved.state !== 'ready') throw new Error(saved.state)
  const v1 = saved.version
  expect((await stream.next()).value.versions).toEqual([v1])
  const edit: ProposalInput = {
    ...input, operationId: operation(), proposalId: v1.proposalId, revision: 1, choices: { ...input.choices, method: 'sft' },
  }
  expect(await remote.saveProposal(edit, signal)).toEqual({ state: 'conflict' })
  const request: ProposalInput = { ...edit, confirmedLocks: ['method'] }
  const [winner, stale] = await Promise.all([
    remote.saveProposal(request, signal), remote.saveProposal({ ...request, operationId: operation() }, signal),
  ])
  if (winner.state !== 'ready') throw new Error(winner.state)
  expect(stale).toEqual({ state: 'conflict' })
  const v2 = winner.version
  expect(v2).toMatchObject({ parent: v1.versionId, revision: 2, choices: { method: 'sft', updates: 'lora', locked: ['method'] } })
  expect(await remote.saveProposal(input, signal)).toEqual(saved)
  expect(await remote.saveProposal({ ...input, choices: { method: 'dpo' } }, signal)).toEqual({ state: 'conflict' })
  const v1Card = { address: { kind: 'proposal' as const, versionId: v1.versionId }, previous: null, next: placement }
  const v2Card = { ...v1Card, address: { kind: 'proposal' as const, versionId: v2.versionId } }
  const layout = { sessionId, revision: 0, changes: [v1Card] }
  expect(await remote.saveLayout(layout, signal)).toEqual({ state: 'ready', revision: 1 })
  expect(await remote.saveLayout(layout, signal)).toEqual({ state: 'ready', revision: 1 })
  expect(await remote.saveLayout({ ...layout, changes: [v2Card] }, signal)).toEqual({ state: 'ready', revision: 2 })
  const moved = { ...v1Card, next: { ...placement, x: 100 } }
  expect(await remote.saveLayout({ ...layout, changes: [moved] }, signal)).toEqual({ state: 'conflict' })
  expect(await remote.saveLayout({ ...layout, changes: [v2Card, v2Card] }, signal)).toEqual({ state: 'conflict' })
  expect(await remote.saveLayout({ ...layout, sessionId: second }, signal)).toEqual({ state: 'mismatch' })
  expect(await remote.saveProposal({ ...request, sessionId: second }, signal)).toEqual({ state: 'conflict' })
  expect(await remote.board({ sessionId: second }, signal)).toEqual(empty)
  const expected = {
    state: 'ready', versions: [v2, v1],
    layout: { revision: 2, items: [v1Card, v2Card].map(({ address }) => ({ address, placement })) },
  }
  expect((await stream.next()).value).toEqual(expected)
  await stream.return?.()
  expect(store.list(workspaceId)).toEqual([])
  await ctx.fiber.dispose()
  const reopened = await open()
  expect(await reopened.remote.board(session, signal)).toEqual(expected)
  expect(await reopened.remote.saveProposal(input, signal)).toEqual(saved)
  expect(reopened.store.list(workspaceId)).toEqual([])
})

it('withdraws unpublished or revoked sources from versions and placements and rejects new writes after revocation', async () => {
  const { store, workspaceId, ctx, remote, caller, denied, registry } = await fixture()()
  const created = await store.create({ sessionId, workspaceId, name: 'A', operationId: randomUUID() })
  const guest = ctx.connection.createPeer({ principal: { kind: 'training-viewer' } })
  expect(await caller(guest).saveProposal(proposal(), signal)).toEqual({ state: 'forbidden' })
  expect(await remote.board({ sessionId: SessionId('child') }, signal)).toEqual({ state: 'forbidden' })
  const source = { projectId: created.projectId, commitId: created.commitId }
  const save = { ...proposal(), source }
  const stale = await remote.saveProposal({ ...save, source: { ...source, commitId: brandString<typeof created.commitId>(randomUUID()) } }, signal)
  expect(stale).toEqual({ state: 'mismatch' })
  const saved = await remote.saveProposal(save, signal)
  if (saved.state !== 'ready') throw new Error(saved.state)
  const address = { kind: 'proposal' as const, versionId: saved.version.versionId }
  expect(await remote.saveLayout({ sessionId, revision: 0, changes: [{ address, previous: null, next: placement }] }, signal)).toMatchObject({ state: 'ready' })
  const stream = remote.followBoard(session, signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value.versions).toEqual([saved.version])
  await store.link({ ...created, sessionId, linked: false })
  expect((await stream.next()).value).toMatchObject({ versions: [], layout: { items: [] } })
  await stream.return?.()
  expect(await remote.artifacts({ ...session, projectId: created.projectId }, signal)).toEqual({ state: 'forbidden' })
  expect(await remote.saveProposal(save, signal)).toEqual({ state: 'mismatch' })
  registry.archivedSessionIds.push(sessionId)
  expect(await remote.saveProposal(proposal(), signal)).toEqual({ state: 'archived' })
  denied.add(workspaceId)
  expect(await remote.board(session, signal)).toEqual({ state: 'forbidden' })
  expect(store.history(created.projectId)).toHaveLength(1)
})

it('ignores an unreachable proposal after revocation between the immutable write and the head update', async () => {
  const open = fixture()
  const { ctx, remote, denied } = await open()
  const input = proposal()
  const changed: string[] = []
  ctx.on('domain/changed', event => {
    if (event.domain !== 'eidolon_proposals') return
    changed.push(event.table)
    if (event.table === 'versions') denied.add(sessionId)
  })
  expect(await remote.saveProposal(input, signal)).toEqual({ state: 'forbidden' })
  expect(changed).toEqual(['versions'])
  await ctx.fiber.dispose()
  const { remote: next } = await open()
  expect(await next.board(session, signal)).toMatchObject({ state: 'ready', versions: [] })
  expect(await next.saveProposal(input, signal)).toMatchObject({ state: 'ready', version: { revision: 1 } })
})

it('isolates damaged layout records without repairing them or hiding confirmed proposals', async () => {
  const open = fixture()
  const { remote, ctx, folder } = await open()
  const save = await remote.saveProposal(proposal(), signal)
  if (save.state !== 'ready') throw new Error(save.state)
  await ctx.fiber.dispose()
  const db = new DatabaseSync(join(folder, 'projects.sqlite'))
  try {
    db.prepare('INSERT INTO u_eidolon_layouts_layouts (key, value) VALUES (?, ?)').run(sessionId, '{"revision":42}')
  } finally { db.close() }
  const next = await open()
  expect(await next.remote.board(session, signal)).toEqual({ state: 'ready', versions: [save.version], layout: null })
  expect(await next.remote.saveLayout({ sessionId, revision: 0, changes: [] }, signal)).toEqual({ state: 'unavailable' })
  expect(await next.remote.saveProposal(proposal(), signal)).toMatchObject({ state: 'ready' })
  await next.ctx.fiber.dispose()
  const check = new DatabaseSync(join(folder, 'projects.sqlite'), { readOnly: true })
  try {
    expect(check.prepare('SELECT value FROM u_eidolon_layouts_layouts WHERE key = ?').get(sessionId)).toEqual({ value: '{"revision":42}' })
  } finally { check.close() }
})

it('stops queued operations and all cached reads when the shared writer reports an unknown outcome', async () => {
  const { remote, store, workspaceId } = await fixture()()
  const error = new StorageError('unknown-state', 'Backend requires a reopen')
  const failed = store.saveProposal(proposal(), { workspaceId, checkAccess: () => { throw error } })
  const queued = store.create({ sessionId, workspaceId, name: 'A', operationId: randomUUID() })
  await expect(failed).rejects.toMatchObject({ code: 'PROJECT_UNAVAILABLE', cause: error })
  await expect(queued).rejects.toMatchObject({ code: 'PROJECT_UNAVAILABLE', cause: error })
  expect(() => store.list(workspaceId)).toThrow()
  expect(await remote.board(session, signal)).toEqual({ state: 'unavailable' })
})

it('requires a matching Session occurrence for project placements and distinguishes two runs at the same commit', async () => {
  const { store, workspaceId, remote } = await fixture()()
  const { projectId, commitId } = await store.create({ sessionId, workspaceId, name: 'Decision', operationId: randomUUID() })
  const changes = ['run-1', 'run-2'].map((runId, index) => ({
    address: { projectId, commitId, kind: 'run' as const, runId, version: 2 },
    previous: null, next: { ...placement, x: 440 * index },
  }))
  const request = { sessionId, revision: 0, changes }
  expect(await remote.saveLayout(request, signal)).toEqual({ state: 'mismatch' })
  const access = { workspaceId, checkAccess() {}, hasCard: () => true }
  expect(await store.saveLayout(request, access)).toBe(1)
  const view = await remote.board(session, signal)
  if (view.state !== 'ready') throw new Error(view.state)
  expect(view.layout?.items).toEqual(changes.map(change => ({ address: change.address, placement: change.next })))
})

it('reopens legacy and distinct internal and independent score placements without changing their addresses', async () => {
  const open = fixture()
  const { store, workspaceId, ctx } = await open()
  const { projectId, commitId } = await store.create({ sessionId, workspaceId, name: 'Scores', operationId: randomUUID() })
  const access = { workspaceId, checkAccess() {}, hasCard: () => true }
  const score = { projectId, commitId, kind: 'evaluation' as const, version: 2, runId: 'run-4' }
  const changes = [
    { ...score, runId: 'run-1' }, { ...score, assessment: 'internal' as const }, { ...score, assessment: 'independent' as const },
  ].map((address, index) => ({ address, previous: null, next: { ...placement, x: 440 * index } }))
  expect(await store.saveLayout({ sessionId, revision: 0, changes }, access)).toBe(1)
  const invalid = { ...score, kind: 'run' as const, assessment: 'independent' as const }
  await expect(store.saveLayout({ sessionId, revision: 1, changes: [{ address: invalid, previous: null, next: placement }] }, access))
    .rejects.toThrow()
  await ctx.fiber.dispose()
  const { remote } = await open()
  const view = await remote.board(session, signal)
  if (view.state !== 'ready') throw new Error(view.state)
  expect(view.layout?.items).toEqual(changes.map(change => ({ address: change.address, placement: change.next })))
})

it('uses a linked teacher version as format evidence without reading rows or inheriting approval', async () => {
  const { ctx, remote, folder, store, workspaceId } = await fixture()()
  ctx.provide('eidolonInfra', { available: () => true })
  const { projectId } = await store.create({ sessionId, workspaceId, name: 'Teacher', operationId: randomUUID() })
  const file = 'private.csv'
  const path = join(folder, file)
  writeFileSync(path, ['text,target', ...Array.from({ length: 100 }, (_, id) => 'secret-' + id + ',' + id % 2)].join('\n'))
  const draft = amend(undefined, {
    goal: 'Evaluate responses', data: file, input: ['text'], answer: 'target',
    teacher: { model: 'fixture', instruction: 'Label', sourceDigest: 'a'.repeat(64), callDigest: 'b'.repeat(64) },
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 2, chosen_by: 'user' }],
  })
  const facts = divide(readTable(path), draft.data, projectId).facts
  rmSync(path)
  const at = new Date().toISOString()
  const published = await store.publish({ projectId, sessionId, revision: 1, operationId: randomUUID(), entries: [
    { kind: 'brief', at, brief: { version: 1, standardVersion: 1, draft, facts } },
  ] })
  const source = { projectId, commitId: published.commitId }
  const input = { ...session, choices: { method: 'dpo', goal: draft.goal }, source }
  const check = await remote.preview(input, signal)
  expect(check).toMatchObject({
    state: 'ready', clientReady: true,
    facts: { training: { version: 1, format: 'demonstrations', rows: facts.train } },
    assessment: { issues: ['verifyMaterial', 'missingSignal', 'verifySite'], next: ['prepare', 'sft', 'compare'] },
  })
  expect(JSON.stringify(check)).not.toMatch(/private.csv|secret-|Digest|fixture/u)
  expect(await remote.preview({ ...input, choices: { method: 'sft' } }, signal))
    .toMatchObject({ assessment: { issues: ['verifySetup', 'verifyMaterial', 'verifySite'] } })
  expect(await remote.preview({ ...input, choices: { ...input.choices, materials: 'Other source' } }, signal))
    .toMatchObject({ assessment: { issues: ['verifyMaterial', 'verifySite'] } })
  expect(await remote.preview({ ...input, sessionId: second }, signal)).toEqual({ state: 'forbidden' })
  const run = await store.publish({ projectId, sessionId, revision: published.revision, operationId: randomUUID(), entries: [
    { kind: 'review', at, version: 1, trainDigest: facts.digests.train, decision: 'accept', sample: [1], sessionId, callId: 'review', reason: 'Reviewed' },
    { kind: 'run', at, id: 'run-1', version: 1, minutes: 3, gpus: 1, memory_gib: 4,
      authorization: { sessionId, callId: 'run', site: 'test', workspace: 'test', scopeDigest: 'b'.repeat(64) } },
  ] })
  expect(await remote.preview({ ...input, source: { projectId, commitId: run.commitId } }, signal)).toEqual(check)
  const selected = { projectId, commitId: run.commitId, target: { projectId, version: 1, runId: 'run-1' } }
  expect(await remote.preview({ ...input, source: selected }, signal)).toEqual(check)
  expect(await remote.saveProposal({ ...proposal(), source: selected }, signal)).toMatchObject({ state: 'ready', version: { source: selected } })
  const stale = { ...source, target: selected.target }
  expect(await remote.preview({ ...input, source: stale }, signal)).toEqual({ state: 'mismatch' })
  expect(await remote.saveProposal({ ...proposal(), source: stale }, signal)).toEqual({ state: 'conflict' })
  expect(store.get(projectId)?.revision).toEqual(run.revision)
})

it('forks a fixed version under the same source and requires explicit consent to replace its locks', async () => {
  const { remote, store, workspaceId } = await fixture()()
  const { projectId, commitId } = await store.create({ workspaceId, sessionId, name: 'Reference', operationId: randomUUID() })
  const source = { projectId, commitId }
  const first = await remote.saveProposal({ ...proposal(), source }, signal)
  if (first.state !== 'ready') throw new Error(first.state)
  const fork = { ...proposal(), derivedFrom: first.version.versionId, choices: { method: 'sft' } }
  expect(await remote.saveProposal(fork, signal)).toEqual({ state: 'conflict' })
  expect(await remote.saveProposal({ ...fork, sessionId: second }, signal)).toEqual({ state: 'conflict' })
  const saved = await remote.saveProposal({ ...fork, confirmedLocks: ['method'] }, signal)
  if (saved.state !== 'ready') throw new Error(saved.state)
  expect(saved.version).toMatchObject({ revision: 1, parent: null, source, derivedFrom: first.version.versionId })
  expect(saved.version.proposalId).not.toEqual(first.version.proposalId)
  expect(await remote.board(session, signal)).toMatchObject({ versions: expect.arrayContaining([first.version, saved.version]) })
  expect(store.get(projectId)?.entries).toEqual([])
})

it('binds a read-only suggestion to the current user turn and rejects stale saves after a second window edits', async () => {
  const { ctx, remote, caller, registry } = await fixture()()
  const original = await remote.saveProposal(proposal(), signal)
  if (original.state !== 'ready') throw new Error(original.state)
  const base = original.version
  const messageId = brandString<MessageId>('requested')
  const citation = { turnSeq: SessionSeq(5), messageSeq: SessionSeq(6), messageId }
  let turn = 5
  let source = 'user'
  let text = '[proposal:' + base.versionId + ']\n'
  const logs: SessionEventMap['tool/result'][] = []
  const current = {
    id: sessionId, header: {},
    deriveMessages: () => [{ source: { kind: source }, role: 'user', id: messageId, content: [{ type: 'text', text }] }],
    append(type: string, event: SessionEventMap['tool/result']) {
      if (type === 'tool/result') logs.push(event)
      return { seq: logs.length + 7 }
    },
  }
  const agent = Object.assign({} as Agent, { ctx, session: current, id: sessionId })
  ctx.provide('agents', { turnBoundaryOf: () => ({ openTurnStartSeq: turn }) })
  ctx.provide('systemPrompt', { tools: () => {} })
  await ctx.plugin(Tools).await()
  ctx.tools.setRoot(new NativeToolRegistry())
  registerRevision(ctx, { proposalCitations: () => new Map([[base.versionId, citation]]) })
  const invoke = async (args: object = { method: 'SFT' }) => {
    const id = brandString<ToolExecution['callId']>(randomUUID())
    await ctx.tools.execute({
      agent, calls: [{ id, type: 'tool-call', name: REVISION_TOOL, arguments: JSON.stringify(args) }],
      signal, log: { turn, step: logs.length + 1 },
    })
    return logs.at(-1)!
  }
  expect((await invoke()).message.isError).toBe(true)
  text += '[revise-proposal]\nOnly change the method to SFT.'
  source = 'job'
  expect((await invoke()).message.isError).toBe(true)
  source = 'user'
  turn++
  expect((await invoke()).message.isError).toBe(true)
  turn--
  registry.archivedSessionIds.push(sessionId)
  expect((await invoke()).message.isError).toBe(true)
  registry.archivedSessionIds.pop()
  expect((await invoke({ method: 'sft', locked: [] })).message.isError).toBe(true)
  expect((await invoke({ method: 'dpo' })).message.isError).toBe(true)
  const result = await invoke()
  expect(result.message.isError).toBeFalsy()
  const suggestion = readSuggestion(result.meta)!
  expect(suggestion).toMatchObject({ versionId: base.versionId, citation, patch: { method: 'sft' } })
  expect(JSON.stringify(result.message.content)).not.toContain(base.versionId)
  const proposed = revisedChoices(base.choices, suggestion.patch)!
  expect(proposed).toEqual({ ...base.choices, method: 'sft', locked: ['method'] })
  expect(await remote.board(session, signal)).toMatchObject({ versions: [base] })
  const decision = { ...session, proposalId: base.proposalId, revision: 1, confirmedLocks: ['method'] as ['method'] }
  const other = caller(ctx.connection.createPeer({ principal: { kind: 'owner' } }))
  const winner = await other.saveProposal({
    ...decision, operationId: operation(), choices: { ...base.choices, method: 'orpo' },
  }, signal)
  if (winner.state !== 'ready') throw new Error(winner.state)
  const stale = { ...decision, choices: proposed, operationId: suggestion.operationId }
  expect(await remote.saveProposal(stale, signal)).toEqual({ state: 'conflict' })
  expect((await invoke()).message.isError).toBe(true)
  expect(await remote.board(session, signal)).toMatchObject({ versions: [winner.version, base] })
})
