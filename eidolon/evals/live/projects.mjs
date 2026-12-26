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
  const invoke = async (method, input, states = ['ready', 'empty']) => {
    const response = await ctx.get('typertGateway').invoke({ peer, namespace: 'eidolonTraining', method, args: { input } })
    assert(states.includes(response.state), `Unexpected ${method} state: ${response.state}`)
    return response
  }
  try {
    if (request.action === 'legacy') {
      const { legacyStep } = await import('../replay/legacy.mjs')
      return await legacyStep(ctx, invoke, request)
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
      return { workspaceId, a, b }
    }
    assert.equal(request.action, 'read')
    const { a, b } = request
    const list = await invoke('projects', { sessionId: second })
    const membership = id => list.projects.find(row => row.projectId === id)
    assert.deepEqual(membership(a).linkedSessionIds, [first, second])
    assert.deepEqual(membership(b).linkedSessionIds, [third, second])
    const history = async id => (await invoke('history', { sessionId: second, projectId: id })).versions
    const versions = await history(a)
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
    return { revision, snapshot, history: versions }
  } finally { await peer.dispose() }
}
