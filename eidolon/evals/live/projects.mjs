/** Test-only owner client in the isolated SDK profile. All project operations travel through the native Gateway. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

/**
 * @param ctx - the fixture plugin's Context in a fresh SDK home.
 * @param request - prepare three SDK Sessions or inspect their authorized projects.
 * @returns synthetic, owner-visible data for the assertions in the caller.
 */
export async function projectStep(ctx, request) {
  const [first, second, third] = request.sessions
  const peer = ctx.get('connection').createPeer({ principal: { kind: 'owner' } })
  const invoke = async (method, input, states = ['ready', 'empty'], namespace = 'eidolonTraining', owner = peer) => {
    const response = await ctx.get('typertGateway').invoke({ peer: owner, namespace, method, args: { input } })
    assert(states.includes(response.state), `Unexpected ${method} state: ${response.state}`)
    return response
  }
  const board = (method, input, states = ['ready']) => invoke(method, input, states, 'eidolonBoard')
  try {
    if (request.action === 'legacy') {
      const { legacyStep } = await import('../replay/legacy.mjs')
      return await legacyStep(ctx, invoke, request)
    }
    if (request.action === 'fork') {
      assert.equal(request.isolation, 'verified')
      const projectId = request.a
      const parent = { sessionId: second, projectId }
      const { page } = await board('artifacts', parent)
      const brief = page.entries.find(item => item.kinds.includes('brief'))
      assert(brief)
      const initial = await board('board', { sessionId: second })
      const source = ctx.get('sessions').get(second).readonlyView()
      const sessionId = 'session-' + randomUUID()
      const data = await source.fork(sessionId, { at: source.seq - 1 })
      assert(data.inheritedEventCount > brief.resultSeq)
      await ctx.get('agents').createFromData(data)
      const workspace = ctx.get('workspaceRegistry').resolveBySession(second)
      await workspace.attachSession(sessionId)
      const child = { sessionId }
      const result = await board('board', child)
      assert.equal(result.inheritedEventCount, data.inheritedEventCount)
      assert.deepEqual(result.versions, [])
      assert.deepEqual(result.layout, { revision: 0, items: [] })
      assert.equal(result.artifactSeq, undefined)
      const { workspaceId, projects } = await invoke('projects', child)
      assert.equal(workspaceId, request.workspaceId)
      assert(projects.every(row => !row.linkedSessionIds.includes(sessionId)))
      await board('artifacts', { sessionId, projectId }, ['forbidden'])
      const version = { projectId, commitId: brief.commitId }
      await board('preview', { sessionId, source: version, choices: { method: 'sft' } }, ['forbidden'])
      const original = await invoke('snapshot', { ...parent, ...version })
      assert.equal(original.project.version, brief.target.version)
      assert.deepEqual(await invoke('snapshot', { sessionId, ...version }), original)
      await workspace.detachSession(sessionId)
      await board('board', child, ['unassigned'])
      await invoke('snapshot', { sessionId, ...version }, ['unavailable'])
      assert.deepEqual(await board('board', { sessionId: second }), initial)
      return { inherited: data.inheritedEventCount, version: brief.target.version }
    }
    if (request.action === 'prepare') {
      const registry = ctx.get('workspaceRegistry')
      const workspace = await registry.create(process.cwd(), request.reviews ? '公开评论评测' : 'Synthetic project evaluation')
      for (const id of request.sessions) await workspace.attachSession(id)
      if (request.reviews) {
        for (const [sessionId, title] of [[first, '独立复核'], [second, '标注与训练'], [third, '其他任务']]) {
          const named = ctx.get('sessionTitle').rename(ctx.get('sessions').get(sessionId), title)
          assert.equal(named.title, title)
        }
      }
      const workspaceId = workspace.id
      const make = async (sessionId, title) => {
        const created = await invoke('manageProject', { workspaceId, sessionId, title, action: 'create', operationId: randomUUID() })
        const projectId = created.projectId
        const { revision } = created.projects.find(row => row.projectId === projectId)
        await invoke('manageProject', { workspaceId, sessionId: second, projectId, revision, action: 'link' })
        return projectId
      }
      const a = await make(first, request.reviews ? '评论情感分类' : 'A')
      const b = await make(third, request.reviews ? '未参与训练的项目' : 'B')
      const local = { sessionId: second }
      const choices = { scenario: 'refundPromise', method: 'dpo', updates: 'LoRA', locked: ['method'] }
      const reversed = { method: 'dpo', scenario: 'refundPromise', updates: 'LoRA', locked: ['method'] }
      const preview = await board('preview', { ...local, choices })
      assert.deepEqual(preview, await board('preview', { ...local, choices: reversed }))
      assert.equal(preview.assessment.signal, 'preferences')
      assert(preview.assessment.issues.includes('verifyMaterial'))
      const firstSave = { ...local, operationId: randomUUID(), revision: 0, choices }
      const { version } = await board('saveProposal', firstSave)
      const edit = { ...local, proposalId: version.proposalId, operationId: randomUUID(), revision: 1, choices: { ...choices, method: 'sft' } }
      await board('saveProposal', edit, ['conflict'])
      await board('saveProposal', { ...edit, confirmedLocks: ['method'] })
      assert.deepEqual((await board('saveProposal', firstSave)).version, version)
      const address = { kind: 'proposal', versionId: version.versionId }
      const next = { x: 12, y: 20, width: 400, height: 300, hidden: false }
      await board('saveLayout', { ...local, revision: 0, changes: [{ address, previous: null, next }] })
      assert.equal((await invoke('projects', local)).projects.find(row => row.projectId === a).revision, 2)
      if (request.isolation) {
        const projectId = await make(first, 'C')
        await checkIsolation(ctx, invoke, board, {
          projectId, workspaceId, first, second, third, address, next, edit: { ...edit, confirmedLocks: ['method'] },
        })
      }
      return { workspaceId, a, b, proposal: version.versionId, ...request.isolation && { isolation: 'verified' } }
    }
    assert.equal(request.action, 'read')
    const { a, b } = request
    const list = await invoke('projects', { sessionId: second })
    const membership = id => list.projects.find(row => row.projectId === id)
    assert.deepEqual(membership(a).linkedSessionIds, [first, second])
    assert.deepEqual(membership(b).linkedSessionIds, [third, second])
    const history = async id => (await invoke('history', { sessionId: second, projectId: id })).versions
    const versions = await history(a)
    let positions
    if (request.proposal) {
      const local = await board('board', { sessionId: second })
      assert.deepEqual(local.versions.map(row => row.choices.method), ['sft', 'dpo'])
      assert.equal(local.versions[0].parent, request.proposal)
      assert.equal(local.layout.items[0].address.versionId, request.proposal)
      assert.equal(local.layout.revision, 1)
      const independent = await board('board', { sessionId: first })
      assert.equal(independent.versions.length, 0)
      assert.equal(independent.layout.revision, 0)
      const sessionId = request.checkFirstSession ? first : second
      const { page } = await board('artifacts', { sessionId, projectId: a })
      if (request.checkFirstSession) positions = page.entries
      if (versions.some(row => row.kind === 'plan')) assert(page.entries.some(row => row.kinds.includes('plan')))
      for (const occurrence of page.entries) {
        assert(versions.some(row => row.commitId === occurrence.commitId))
        assert(occurrence.callSeq < occurrence.resultSeq)
      }
      await board('artifacts', { sessionId: third, projectId: a }, ['forbidden'])
    }
    const head = { projectId: a, commitId: versions[0].commitId }
    const snapshot = await invoke('snapshot', { sessionId: first, ...head })
    const original = await invoke('snapshot', { sessionId: second, ...head })
    assert.equal(original.state, snapshot.state)
    assert.deepEqual(original.plan?.items.map(({ id, run }) => [id, run]), snapshot.plan?.items.map(({ id, run }) => [id, run]))
    assert.deepEqual(original.runs?.map(row => row.id), snapshot.runs?.map(row => row.id))
    assert.deepEqual(await invoke('snapshot', { sessionId: second, projectId: b }), { state: 'empty' })
    assert.equal((await history(b)).length, 1)
    assert.equal(membership(b).revision, 2)
    assert.deepEqual(await invoke('snapshot', { sessionId: first, projectId: a, commitId: versions.at(-1).commitId }), { state: 'empty' })
    const current = await invoke('projects', { sessionId: first })
    const revision = current.projects.find(row => row.projectId === a).revision
    if (revision !== membership(a).revision) return { changed: true }
    return { revision, snapshot, history: versions, positions }
  } finally { await peer.dispose() }
}

/** Conflicting writes use independent owner connections. Only the fresh test project is unlinked. */
async function checkIsolation(ctx, invoke, board, { projectId, workspaceId, first, second, third, address, next, edit }) {
  const peer = ctx.get('connection').createPeer({ principal: { kind: 'owner' } })
  const other = (method, input, states = ['ready']) => invoke(method, input, states, 'eidolonBoard', peer)
  const local = { sessionId: second }
  try {
    const before = await board('board', local)
    assert.deepEqual(await other('board', local), before)
    assert.deepEqual((await other('saveProposal', edit)).version, before.versions[0])
    await other('saveProposal', { ...edit, operationId: randomUUID(), choices: { method: 'orpo' } }, ['conflict'])
    const move = { ...local, revision: 0, changes: [{ address, previous: null, next }] }
    await other('saveLayout', { ...move, changes: [{ address, previous: null, next: { ...next, x: next.x + 1 } }] }, ['conflict'])
    assert.equal((await other('saveLayout', move)).revision, before.layout.revision)
    assert.deepEqual(await board('board', local), before)
    const history = await invoke('history', { ...local, projectId })
    const source = { projectId, commitId: history.versions[0].commitId }
    const input = { ...local, revision: 0, operationId: randomUUID(), source, choices: { method: 'sft' } }
    const { version } = await board('saveProposal', input)
    assert((await other('board', local)).versions.some(row => row.versionId === version.versionId))
    for (const sessionId of [first, third]) assert.equal((await other('board', { sessionId })).versions.length, 0)
    await other('preview', { sessionId: first, source, choices: input.choices })
    await other('preview', { sessionId: third, source, choices: input.choices }, ['forbidden'])
    const { projects } = await invoke('projects', local)
    const { revision } = projects.find(row => row.projectId === projectId)
    await invoke('manageProject', { ...local, workspaceId, projectId, revision, action: 'unlink' })
    assert.deepEqual(await other('board', local), before)
    await other('preview', { ...local, source, choices: input.choices }, ['forbidden'])
    await other('saveProposal', input, ['mismatch'])
    await other('artifacts', { ...local, projectId }, ['forbidden'])
    await other('preview', { sessionId: first, source, choices: input.choices })
    await other('artifacts', { sessionId: first, projectId })
  } finally { await peer.dispose() }
}
