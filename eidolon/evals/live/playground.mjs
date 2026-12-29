/** Test-only owner client in the isolated SDK profile. All Playground operations travel through the native Gateway. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

/**
 * @param ctx - the fixture plugin's Context in a fresh SDK home.
 * @param request - prepare three SDK Sessions or inspect their authorized results.
 * @param model - local adapter request for the current turn.
 * @returns synthetic, owner-visible data for the assertions in the caller.
 */
export async function playgroundStep(ctx, request, model) {
  const [first, second, third] = request.sessions
  const peer = ctx.get('connection').createPeer({ principal: { kind: 'owner' } })
  const invoke = async (method, input, states = ['ready', 'empty'], namespace = 'eidolonTraining', owner = peer) => {
    const response = await ctx.get('typertGateway').invoke({ peer: owner, namespace, method, args: { input } })
    assert(states.includes(response.state), `Unexpected ${method} state: ${response.state}`)
    return response
  }
  const board = (method, input, states = ['ready']) => invoke(method, input, states, 'eidolonBoard')
  try {
    if (request.action === 'compact') {
      const agent = ctx.get('agents').get(first)
      assert(agent, 'The disposable test Session must be open')
      const result = await ctx.get('compaction').compactNow(agent, AbortSignal.timeout(30_000))
      return { compacted: result?.shadowedSeqs.length ?? 0 }
    }
    if (request.action === 'capabilities') {
      const system = model.messages.filter(item => item.role === 'system')
        .flatMap(item => item.content).filter(block => block.type === 'text').map(block => block.text).join('\n')
      return {
        tools: model.tools.filter(tool => tool.name.startsWith('train_')).map(tool => tool.name).sort(),
        training: system.includes('# Model evaluation and training'),
        execution: system.match(/## Where experiments run\n([\s\S]+?)\n\n/u)?.[1].split('\n'),
        skill: (await ctx.get('skills').list({ scope: ctx.get('agents').get(first) })).some(item => item.name === 'eidolon-training'),
      }
    }
    if (request.action === 'prepare') {
      const registry = ctx.get('workspaceRegistry')
      const workspace = await registry.create(process.cwd(), request.reviews ? '公开评论评测' : 'Synthetic evaluation')
      for (const id of request.sessions) await workspace.attachSession(id)
      if (request.reviews) {
        for (const [sessionId, title] of [[first, '独立复核'], [second, '标注与训练'], [third, '其他任务']]) {
          const named = ctx.get('sessionTitle').rename(ctx.get('sessions').get(sessionId), title)
          assert.equal(named.title, title)
        }
      }
      const workspaceId = workspace.id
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
      if (request.isolation) {
        await checkIsolation(ctx, invoke, board, { second, address, next, edit: { ...edit, confirmedLocks: ['method'] } })
      }
      return { workspaceId, proposal: version.versionId, ...request.isolation && { isolation: 'verified' } }
    }
    assert.equal(request.action, 'read')
    if (request.isolation) {
      const tools = id => ctx.get('tools').getAll(ctx.get('agents').get(id)).map(tool => tool.name).sort()
      const skill = async id => (await ctx.get('skills').list({ scope: ctx.get('agents').get(id) })).some(item => item.name === 'eidolon-training')
      const original = tools(first)
      const general = original.filter(name => !name.startsWith('train_'))
      assert.equal(original.length - general.length, 13)
      assert.equal(await skill(first), true)
      assert.deepEqual(tools(third), original)
      assert.equal(await skill(third), true)
    }
    const sessionId = request.checkFirstSession ? first : second
    const local = { sessionId }
    const history = async () => (await invoke('history', local)).versions
    const versions = await history()
    const snapshot = await invoke('snapshot', local)
    const { page } = await board('artifacts', local)
    if ((await history())[0]?.commitId !== versions[0]?.commitId) return { changed: true }
    for (const entry of page.entries) {
      assert.equal(entry.target.ownerId, sessionId)
      assert(versions.some(row => row.commitId === entry.commitId))
      assert(entry.callSeq < entry.resultSeq)
    }
    if (request.proposal) {
      const original = await board('board', { sessionId: second })
      assert.equal(original.versions[0].parent, request.proposal)
      assert.equal(original.layout.items[0].address.versionId, request.proposal)
    }
    const empty = { sessionId: third }
    assert.deepEqual((await board('board', empty)).versions, [])
    assert.deepEqual(await invoke('snapshot', empty), { state: 'empty' })
    assert.deepEqual((await invoke('history', empty)).versions, [])
    if (versions.length) await invoke('snapshot', { ...empty, commitId: versions[0].commitId }, ['mismatch'])
    const { assets } = await invoke('assets', empty)
    if (request.checkFirstSession) {
      const history = await invoke('assets', { ...empty, history: 'all' })
      assert.deepEqual(history.assets, assets)
    }
    if (versions.some(row => row.kind === 'brief')) assert(assets.some(asset => asset.kind === 'dataset'))
    assert.deepEqual((await invoke('assets', local)).assets, [])
    const references = assets.map(({ kind, version, summary, content, canTry }) => ({
      kind, version, summary, trialAvailable: canTry === true, fields: Object.keys(JSON.parse(content)),
    }))
    return { revision: versions.length, snapshot, history: versions, positions: page.entries, references }
  } finally { await peer.dispose() }
}

async function checkIsolation(ctx, invoke, board, { second, address, next, edit }) {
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
  } finally { await peer.dispose() }
}
