/** Exercise the native owner's Remote calls against the directory produced by the four recorded turns. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'

/**
 * @param options - synthetic SDK profile whose site adapter accepts only identity checks.
 * @param sessionId - original Session to attach to a Workspace.
 * @param step - private controller input for the scripted model.
 * @param record - disposable source from replay.
 * @param original - bytes written by the original tools.
 */
export async function checkImport(options, sessionId, step, record, original) {
  async function restart(id, state) {
    const env = { ...options.env, EIDOLON_LIVE_STEP: step, EIDOLON_LIVE_PROJECTS: '1' }
    await using harness = new DeepSeekHarness({ ...options, env })
    const session = await harness.resumeSession(sessionId)
    writeFileSync(step, JSON.stringify({ id, playground: { action: 'legacy', sessions: [sessionId], state } }))
    const result = JSON.parse((await session.run(id)).finalResponse)
    assert(!result.failure, `Failed ${id}: ${result.failure}`)
    return result
  }
  const imported = await restart('import')
  assert.equal(readFileSync(record, 'utf8'), original)
  const changed = original.replaceAll('核对合成客服记录', '核对修订后的客服记录')
  assert.notEqual(original, changed)
  writeFileSync(record, changed)
  assert.deepEqual(await restart('diverged', imported), { conflict: true, hidden: true })
  assert.equal(readFileSync(record, 'utf8'), changed)
  console.log('Imported once, preserved the source, reopened a pinned standard, hid it after unlinking and refused a changed source.')
}

/**
 * @param ctx - isolated SDK Host of the controller.
 * @param invoke - real owner Gateway with response state checks.
 * @param request - original Session and optional identities carried across restart.
 * @returns the selected projects on first import and a conflict summary on reopening.
 */
export async function legacyStep(ctx, invoke, request) {
  const [sessionId] = request.sessions
  const { state } = request
  const registry = ctx.get('workspaceRegistry')
  const workspace = state ? registry.resolveBySession(sessionId) : await registry.create(process.cwd(), 'Synthetic migration')
  if (!state) await workspace.attachSession(sessionId)
  const selection = { sessionId, workspaceId: workspace.id }
  const preview = await invoke('legacyProject', selection)
  const decision = { ...selection, action: 'import', mode: 'decisions', title: '历史标准', source: state?.source ?? preview.source }
  const history = async projectId => (await invoke('history', { sessionId, projectId })).versions
  if (state) {
    const { sourceId, targetId, reference } = state
    assert.equal(preview.block, 'diverged')
    await invoke('manageProject', decision, ['conflict'])
    assert.deepEqual((await history(targetId))[0].reference, reference)
    await invoke('manageProject', { ...selection, action: 'unlink', projectId: sourceId, revision: 1 })
    const [hidden] = await history(targetId)
    assert.equal(hidden.kind, 'reference')
    assert(!('reference' in hidden))
    assert.equal((await invoke('projects', { sessionId })).projects.length, 2)
    return { conflict: true, hidden: true }
  }
  assert.equal(preview.records, 3)
  assert.equal(preview.plans, 2)
  assert.deepEqual(preview.executions, [])
  assert(!preview.block && !preview.imported)
  const { projectId: sourceId } = await invoke('manageProject', decision)
  assert.equal((await invoke('manageProject', decision)).projectId, sourceId)
  assert.equal((await invoke('legacyProject', selection)).imported, sourceId)
  const versions = await history(sourceId)
  assert.deepEqual(versions.map(row => row.kind), ['plan', 'standard', 'plan', 'imported'])
  const sourceCommit = versions[1].commitId
  const snapshot = commitId => invoke('snapshot', { sessionId, projectId: sourceId, commitId })
  assert.equal((await snapshot(sourceCommit)).plan.revision, 1)
  assert.equal((await snapshot(versions[0].commitId)).plan.revision, 2)
  const { projectId: targetId } = await invoke('manageProject', {
    ...selection, action: 'create', title: '引用标准', operationId: randomUUID(),
  })
  const reference = { sourceId, sourceCommit, purpose: 'review' }
  const cite = { ...selection, action: 'reference', projectId: targetId, revision: 1, sourceRevision: 1, reference }
  await invoke('manageProject', cite)
  assert.deepEqual((await history(targetId))[0].reference, reference)
  return { sourceId, targetId, reference, source: preview.source }
}
