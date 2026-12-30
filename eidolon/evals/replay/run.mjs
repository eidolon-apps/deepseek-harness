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
const textRoute = process.argv.includes('--text')
const iteration = textRoute ? await import('./text.mjs') : process.argv.includes('--iteration') ? await import('./iteration.mjs') : undefined
const folder = iteration ? join(import.meta.dirname, textRoute ? 'text' : 'iteration') : import.meta.dirname
const recording = process.argv.includes('--record')
const name = recording && iteration ? undefined : sessionFixtureNames(readdirSync(folder))[0]
const fixture = name ? join(folder, name) : undefined
const expected = fixture ? read(fixture) : undefined
if (expected) assertSessionFixtureVersion(name, expected)
const turns = iteration?.turns ?? recordedTurns(expected)
assert.equal(turns.length, iteration ? 5 : 4)
using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-replay-'))
const home = realpathSync(sandbox.path)
const { options, step, calls, cwd } = profileFor(home, fixture, recording)
iteration?.prepare(cwd)
const id = 'eidolon-synthetic'
const workspace = join(import.meta.dirname, 'workspace.expected')
const table = read(join(workspace, 'refunds.csv'))
const record = join(home, 'observed.jsonl')
options.env.EIDOLON_OBSERVED = record
if (iteration) options.env.EIDOLON_SCRIPTED_SCORES = '1'
const dataApproval = [['approval/request', 'train_brief', 'first']]
const approvals = []
{
  await using harness = new DeepSeekHarness(options)
  harness.client.start()
  harness.client.onRequest(async (method, { sessionId, toolName, callId, reason }) => {
    approvals.push([method, toolName, callId])
    if (iteration && toolName === 'train_brief') {
      assert.equal(sessionId, id)
      assert.deepEqual(approvals, dataApproval)
      assert(reason.includes(turns[0].args.data))
      assert(reason.includes('140 training, 30 self-test, 30 acceptance'))
      return { outcome: 'allowed-once' }
    }
    return { outcome: 'rejected' }
  })
  const session = harness.session(id)
  for (const [index, turn] of turns.entries()) {
    if (!iteration && index === 2) writeFileSync(join(cwd, 'refunds.csv'), table)
    if (recording) writeFileSync(step, JSON.stringify(turn))
    const result = await session.run(turn.prompt)
    assert.equal(result.finalResponse, 'OK')
    if (iteration && index < 2) {
      const deadline = Date.now() + 5000
      while (!existsSync(record) || rows(read(record)).filter(e => e.kind === 'end').length <= index) {
        assert(Date.now() < deadline, 'Timed out waiting for a simulated score')
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    }
  }
}
const before = read(record)
const recovered = join(home, 'recovered.jsonl')
options.env.EIDOLON_OBSERVED = recovered
options.env.EIDOLON_REOPEN = id
{
  await using reopened = new DeepSeekHarness(options)
  await reopened.resumeSession(id)
}
assert.equal(read(recovered), before)
const entries = rows(before).map(({ at, ...entry }) => {
  assert.equal(new Date(at).toISOString(), at)
  return entry
})
assert(!existsSync(join(home, 'eidolon-train')))
const files = latestPersistedSessionPaths(readdirSync(join(home, 'sessions'), { recursive: true }))
assert.equal(files.length, 1)
const raw = read(join(home, 'sessions', files[0]))
const version = assertPersistedSessionVersion(basename(files[0]), raw)
const events = rows(raw)
const results = events.filter(row => row.type === 'tool/result')
assert.equal(results.length, turns.length)
if (iteration) {
  assert.deepEqual(approvals, dataApproval)
  iteration.check({ entries, calls, results })
} else {
  assert.deepEqual(entries, rows(read(join(import.meta.dirname, 'decisions.expected.jsonl'))))
  assert.deepEqual(approvals, [['approval/request', 'train_report', turns[3].id]])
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
for (const result of results.slice(0, 3)) assert.equal(result.data.meta.eidolonTraining.ownerId, id)
const actual = raw.replaceAll(id, '{{session:1}}')
if (recording) {
  const [output] = redactSessionSnapshotIds([scrubSessionSnapshot(tokenizeSessionFixtureCwd(actual))])
  assert(!output.includes(home))
  writeFileSync(join(folder, sessionFixtureName(0, version)), output)
} else {
  const snapshot = (log, cwd) => rows(normalizeSessionSnapshots([log], { cwd, sessionIds: [] }, { nativeWriterOutput: true })[0])
  assert.deepEqual(snapshot(actual, cwd), snapshot(expected, '{{cwd}}'))
}
console.log(recording ? 'Recorded' : 'Replayed', textRoute
  ? 'a text pilot, a missed-case preference, an unverified artifact, a rejected cost and review of the earlier run. No compute requested.'
  : iteration
  ? 'a controlled revision, a worse acceptance score, a refused base change and review of the earlier run. No compute requested.'
  : 'four turns and reopened the session. One standard saved, one report rejected, no compute requested.')
