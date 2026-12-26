/** Replay a stale project edit or the teacher approval flow in an isolated SDK profile. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import {
  assertPersistedSessionVersion, assertSessionFixtureVersion, latestPersistedSessionPaths, normalizeSessionSnapshots,
  redactSessionSnapshotIds, scrubSessionSnapshot, sessionFixtureName, sessionFixtureNames, tokenizeSessionFixtureCwd,
} from '../../../packages/test-support/session-snapshot/lib/index.js'
import { profileFor, recordedTurns } from './profile.mjs'
import { teacherReview } from './teacher.mjs'

const recording = process.argv.includes('--record')
const teacher = process.argv.includes('--teacher')
const folder = join(import.meta.dirname, teacher ? 'teacher' : 'projects')
const rows = text => text.trim().split('\n').map(JSON.parse)
const read = path => readFileSync(path, 'utf8')
using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-project-replay-'))
const home = realpathSync(sandbox.path)
const replay = join(home, 'session.v4.jsonl')
const { options, step, calls, cwd } = profileFor(home, replay, recording)
const setup = { ...options, env: { ...options.env, EIDOLON_LIVE_STEP: step, EIDOLON_LIVE_PROJECTS: '1' } }
const sessions = ['eidolon-first', 'eidolon-shared', 'eidolon-third']
const [first, second] = sessions

async function gateway(action, projects) {
  await using harness = new DeepSeekHarness(setup)
  const handles = []
  for (const id of sessions) {
    const handle = action === 'prepare' ? harness.session(id) : await harness.resumeSession(id)
    await handle.getWorkingDirectory()
    handles.push(handle)
  }
  const id = 'fixture-' + action
  writeFileSync(step, JSON.stringify({ id, playground: { action, sessions, ...projects } }))
  const result = await handles[1].run(id)
  assert.equal(result.sessionId, second)
  return JSON.parse(result.finalResponse)
}

const projects = await gateway('prepare')
const { a, b } = projects
assert.notEqual(a, b)
const [name] = sessionFixtureNames(readdirSync(folder))
const expected = read(join(folder, name))
assertSessionFixtureVersion(name, expected)
const bound = expected.replaceAll('{{project:1}}', a)
const turns = recordedTurns(bound)
assert.equal(turns.length, teacher ? 8 : 2)
const review = teacher ? teacherReview(cwd, a, turns[0].args.teacher) : undefined
if (!recording) writeFileSync(replay, bound)
{
  await using harness = new DeepSeekHarness(options)
  if (review) {
    harness.client.start()
    harness.client.onRequest(review.approve)
  }
  const session = await harness.resumeSession(first)
  for (const turn of turns) {
    if (recording) writeFileSync(step, JSON.stringify(turn))
    const result = await session.run(turn.prompt)
    assert.equal(result.finalResponse, 'OK')
  }
}
const result = await gateway('read', projects)
assert(!existsSync(join(cwd, '.eidolon')))
assert(!existsSync(join(home, 'eidolon-train')))
const files = latestPersistedSessionPaths(readdirSync(join(home, 'sessions'), { recursive: true }))
const path = files.find(file => rows(read(join(home, 'sessions', file)))[0].id === first)
const raw = read(join(home, 'sessions', path))
const version = assertPersistedSessionVersion(basename(path), raw)
const results = rows(raw).filter(row => row.type === 'tool/result')
assert.equal(results.length, turns.length)
assert.equal(results[0].data.meta.eidolonTraining.projectId, a)
if (review) {
  review.check(result, results.map(row => row.data), read(calls))
} else {
  assert.equal(result.revision, 3)
  assert.equal(result.history.length, 2)
  assert.equal(result.snapshot.plan.revision, 1)
  assert.equal(result.snapshot.plan.goal, '核对客服记录')
  assert(!existsSync(calls))
  assert.equal(results[1].data.message.isError, true)
  assert.match(results[1].data.message.content[0].text, /current projectId and projectRevision/u)
}
assert(!raw.includes(b))
const actual = raw.replaceAll(a, '{{project:1}}')
if (recording) {
  const [output] = redactSessionSnapshotIds([scrubSessionSnapshot(tokenizeSessionFixtureCwd(actual))])
  assert(!output.includes(home))
  writeFileSync(join(folder, sessionFixtureName(0, version)), output)
} else {
  const snapshot = (log, cwd) => rows(normalizeSessionSnapshots([log], { cwd, sessionIds: [] }, { nativeWriterOutput: true })[0])
  assert.deepEqual(snapshot(actual, cwd), snapshot(expected, '{{cwd}}'))
}
console.log(recording ? 'Recorded' : 'Replayed', teacher
  ? 'teacher review decisions, a denied training request and a restart. No compute requested.'
  : 'one project edit and a stale revision across three Sessions. Second project unchanged.')
