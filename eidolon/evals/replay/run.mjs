/** Replay a recorded work plan and rejected report with the installed SDK bundle, without credentials. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { profileFor, recordedTurns } from './profile.mjs'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import {
  assertPersistedSessionVersion, assertSessionFixtureVersion, latestPersistedSessionPaths, normalizeSessionSnapshots,
  redactSessionSnapshotIds, scrubSessionSnapshot, sessionFixtureName, sessionFixtureNames, tokenizeSessionFixtureCwd,
} from '../../../packages/test-support/session-snapshot/lib/index.js'

const rows = text => text.trim().split('\n').map(JSON.parse)
const read = path => readFileSync(path, 'utf8')
const iteration = process.argv.includes('--iteration') ? await import('./iteration.mjs') : undefined
const folder = iteration ? join(import.meta.dirname, 'iteration') : import.meta.dirname
const recording = process.argv.includes('--record')
const name = recording && iteration ? undefined : sessionFixtureNames(readdirSync(folder))[0]
const fixture = name ? join(folder, name) : undefined
const expected = fixture ? read(fixture) : undefined
if (expected) assertSessionFixtureVersion(name, expected)
const turns = iteration?.turns ?? recordedTurns(expected)
assert.equal(turns.length, 4)
using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-replay-'))
const home = realpathSync(sandbox.path)
const { options, step, calls, cwd } = profileFor(home, fixture, recording)
const finishRun = await iteration?.prepare(home, cwd)
const id = 'eidolon-synthetic'
const workspace = join(import.meta.dirname, 'workspace.expected')
const table = read(join(workspace, 'refunds.csv'))
const record = join(cwd, '.eidolon/project.jsonl')
const approvals = []
{
  await using harness = new DeepSeekHarness(options)
  harness.client.start()
  harness.client.onRequest(async (method, params) => {
    approvals.push([method, params.toolName])
    return { outcome: 'rejected' }
  })
  const session = harness.session(id)
  for (const [index, turn] of turns.entries()) {
    if (!iteration && index === 2) writeFileSync(join(cwd, 'refunds.csv'), table)
    if (recording) writeFileSync(step, JSON.stringify(turn))
    const result = await session.run(turn.prompt)
    assert.equal(result.finalResponse, 'OK')
    finishRun?.(index)
  }
}
const before = read(record)
{
  await using reopened = new DeepSeekHarness(options)
  await reopened.resumeSession(id)
}
assert.equal(read(record), before)
const entries = rows(before).map(({ at, ...entry }) => {
  assert.equal(new Date(at).toISOString(), at)
  return entry
})
assert.match(entries[0].id, /^[0-9a-f-]{36}$/u)
entries[0].id = '{{project:1}}'
assert(!existsSync(join(home, 'eidolon-train')))
const files = latestPersistedSessionPaths(readdirSync(join(home, 'sessions'), { recursive: true }))
assert.equal(files.length, 1)
const raw = read(join(home, 'sessions', files[0]))
const version = assertPersistedSessionVersion(basename(files[0]), raw)
const events = rows(raw)
const results = events.filter(row => row.type === 'tool/result')
assert.equal(results.length, 4)
if (iteration) {
  iteration.check({ entries, approvals, calls, results })
} else {
  assert.deepEqual(entries, rows(read(join(workspace, '.eidolon/project.jsonl'))))
  assert.deepEqual(approvals, [['approval/request', 'train_report']])
  assert.equal(read(calls), 'identity.py\n')
  assert.equal(read(join(cwd, 'refunds.csv')), table)
  const inventory = path => readdirSync(path, { recursive: true }).sort()
  assert.deepEqual(inventory(cwd), inventory(workspace))
  assert.equal(results[3].data.error.code, 'APPROVAL_REJECTED')
  const [plan, standard, revision] = results.slice(0, 3).map(row => JSON.parse(row.data.message.content[0].text))
  assert.deepEqual(plan.items.map(item => [item.id, item.status, item.missing]), [['handover', 'ready', []], ['refunds', 'blocked', ['files']]])
  assert.equal(standard.item.status, 'done')
  assert.deepEqual(revision.items.map(item => [item.version, item.status]), [[1, 'done'], [2, 'ready']])
}
const project = results[0].data.meta.eidolonTraining.projectId
assert.match(project, /^[a-f0-9]{64}$/u)
for (const result of results.slice(0, 3)) {
  const target = result.data.meta.eidolonTraining
  assert.equal(target.projectId, project)
  target.projectId = '{{projectView:1}}'
}
const actual = events.map(JSON.stringify).join('\n') + '\n'
if (recording) {
  const [output] = redactSessionSnapshotIds([scrubSessionSnapshot(tokenizeSessionFixtureCwd(actual))])
  assert(!output.includes(home))
  writeFileSync(join(folder, sessionFixtureName(0, version)), output)
} else {
  const snapshot = (log, cwd) => rows(normalizeSessionSnapshots([log], { cwd, sessionIds: [] }, { nativeWriterOutput: true })[0])
  assert.deepEqual(snapshot(actual, cwd), snapshot(expected, '{{cwd}}'))
}
console.log(recording ? 'Recorded' : 'Replayed', iteration
  ? 'a controlled revision, a worse acceptance score and a refused base change. No compute requested.'
  : 'four turns and reopened the session. One standard saved, one report rejected, no compute requested.')

if (!iteration && process.argv.includes('--legacy')) {
  const { checkImport } = await import('./legacy.mjs')
  await checkImport(options, id, step, record, before)
  assert.equal(read(calls), 'identity.py\n')
  assert(!existsSync(join(home, 'eidolon-train')))
}
