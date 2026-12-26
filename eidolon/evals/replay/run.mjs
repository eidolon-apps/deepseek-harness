/** Replay a recorded work plan and rejected report with the installed SDK bundle, without credentials. */
import assert from 'node:assert/strict'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import {
  assertPersistedSessionVersion, assertSessionFixtureVersion, latestPersistedSessionPaths, normalizeSessionSnapshots,
  redactSessionSnapshotIds, scrubSessionSnapshot, sessionFixtureName, sessionFixtureNames, tokenizeSessionFixtureCwd,
} from '../../../packages/test-support/session-snapshot/lib/index.js'

const rows = text => text.trim().split('\n').map(JSON.parse)
const read = path => readFileSync(path, 'utf8')
const [name] = sessionFixtureNames(readdirSync(import.meta.dirname))
const fixture = join(import.meta.dirname, name)
const expected = read(fixture)
assertSessionFixtureVersion(name, expected)
const recording = process.argv.includes('--record')
const recorded = rows(expected)
const prompts = recorded.filter(row => row.type === 'user/message' && row.data.source.kind === 'user')
const tools = recorded.filter(row => row.type === 'tool/call')
assert.equal(prompts.length, 4)
assert.equal(tools.length, prompts.length)
assert(process.env.EIDOLON_LIVE_SDK, 'Set EIDOLON_LIVE_SDK to an isolated SDK home with the packed plugin installed')
const source = resolve(process.env.EIDOLON_LIVE_SDK, 'profiles/sdk')
using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-replay-'))
const home = realpathSync(sandbox.path)
const profile = join(home, 'profiles/sdk')
mkdirSync(profile, { recursive: true })
copyFileSync(join(source, 'package.json'), join(profile, 'package.json'))
cpSync(join(source, 'node_modules'), join(profile, 'node_modules'), { recursive: true })
const cwd = join(home, 'project')
mkdirSync(cwd)
const calls = join(home, 'calls')
const step = join(home, 'step.json')
const options = {
  profile: 'sdk', dshHome: home, cwd, processCwd: cwd, patches: [join(import.meta.dirname, 'patch.yml')],
  provider: 'eidolon-live', model: 'script', approvalRequests: true, initializeTimeoutMs: 60_000,
  env: {
    PATH: process.env.PATH, HOME: home, TZ: 'UTC', DSH_AGENTS_HOME: join(home, '.agents'),
    DSH_TELEMETRY_DISABLED: '1', EIDOLON_CALLS: calls, DSH_SNAPSHOT_FILE: fixture,
    ...recording ? { EIDOLON_LIVE_STEP: step } : {},
  },
}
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
  for (const [index, prompt] of prompts.entries()) {
    if (index === 2) writeFileSync(join(cwd, 'refunds.csv'), table)
    if (recording) {
      const { name, arguments: args } = tools[index].data
      writeFileSync(step, JSON.stringify({ id: prompt.data.content[0].text, tool: name, args: JSON.parse(args) }))
    }
    const result = await session.run(prompt.data.content)
    assert.equal(result.finalResponse, 'OK')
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
assert.deepEqual(entries, rows(read(join(workspace, '.eidolon/project.jsonl'))))
assert.deepEqual(approvals, [['approval/request', 'train_report']])
assert.equal(read(calls), 'identity.py\n')
assert(!existsSync(join(home, 'eidolon-train')))
assert.equal(read(join(cwd, 'refunds.csv')), table)
const inventory = path => readdirSync(path, { recursive: true }).sort()
assert.deepEqual(inventory(cwd), inventory(workspace))
const files = latestPersistedSessionPaths(readdirSync(join(home, 'sessions'), { recursive: true }))
assert.equal(files.length, 1)
const raw = read(join(home, 'sessions', files[0]))
const version = assertPersistedSessionVersion(basename(files[0]), raw)
const events = rows(raw)
const results = events.filter(row => row.type === 'tool/result')
assert.equal(results.length, 4)
assert.equal(results[3].data.error.code, 'APPROVAL_REJECTED')
const [plan, standard, revision] = results.slice(0, 3).map(row => JSON.parse(row.data.message.content[0].text))
assert.deepEqual(plan.items.map(item => [item.id, item.status, item.missing]), [['handover', 'ready', []], ['refunds', 'blocked', ['files']]])
assert.equal(standard.item.status, 'done')
assert.deepEqual(revision.items.map(item => [item.version, item.status]), [[1, 'done'], [2, 'ready']])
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
  writeFileSync(join(import.meta.dirname, sessionFixtureName(0, version)), output)
} else {
  const snapshot = (log, cwd) => rows(normalizeSessionSnapshots([log], { cwd, sessionIds: [] }, { nativeWriterOutput: true })[0])
  assert.deepEqual(snapshot(actual, cwd), snapshot(expected, '{{cwd}}'))
}
console.log(recording ? 'Recorded' : 'Replayed', 'four turns and reopened the session. One standard saved, one report rejected, no compute requested.')
