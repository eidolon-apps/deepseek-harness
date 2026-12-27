/** Replay per-message project choices or the teacher approval flow in an isolated SDK profile. */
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

/** Match the composer’s ordinary text and exercise the Host even when a tool claims a valid but unsent target. */
function projectTurns(projectId) {
  const target = projectRevision => ({ projectId, projectRevision })
  const message = (revision, question) => `${question}\n\n项目仅用于定位，远程任务需单独确认。\nprojectId=${projectId} projectRevision=${revision}`
  const edit = { revision: 1, goal: '核对所有投诉' }
  return [
    {
      id: 'save-scope', tool: 'train_plan', prompt: message(2, '写转人工标准。'),
      args: {
        ...target(2), revision: 0, goal: '核对客服记录', selectedIds: ['handover'],
        items: [{ id: 'handover', title: '转人工', question: '是否需要转人工？', unit: '会话', criteria: '客户主动要求时转人工', deliverable: 'standard' }],
      },
    },
    { id: 'read-scope', tool: 'train_plan', prompt: message(3, '再帮我核对一下刚才的标准。'), args: target(3) },
    { id: 'discussion', tool: 'train_plan', prompt: '只讨论，不改项目。扩大范围有什么影响？', args: { ...target(3), ...edit } },
    { id: 'stale-scope', tool: 'train_plan', prompt: message(2, '再把范围扩到所有投诉。'), args: { ...target(2), ...edit } },
  ]
}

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
  const response = JSON.parse(result.finalResponse)
  assert.equal(response.failure, undefined, `Project fixture ${action} failed: ${response.failure}`)
  return response
}

const projects = await gateway('prepare')
const { a, b } = projects
assert.notEqual(a, b)
const [name] = sessionFixtureNames(readdirSync(folder))
const expected = read(join(folder, name))
assertSessionFixtureVersion(name, expected)
const bound = expected.replaceAll('{{project:1}}', a)
const turns = teacher ? recordedTurns(bound) : projectTurns(a)
assert.equal(turns.length, teacher ? 8 : 4)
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
const result = await gateway('read', { ...projects, checkFirstSession: true })
assert(!existsSync(join(cwd, '.eidolon')))
assert(!existsSync(join(home, 'eidolon-train')))
const files = latestPersistedSessionPaths(readdirSync(join(home, 'sessions'), { recursive: true }))
const path = files.find(file => rows(read(join(home, 'sessions', file)))[0].id === first)
const raw = read(join(home, 'sessions', path))
const version = assertPersistedSessionVersion(basename(path), raw)
const results = rows(raw).filter(row => row.type === 'tool/result')
assert.equal(results.length, turns.length)
assert.equal(results[0].data.meta.eidolonTraining.projectId, a)
const events = rows(raw).slice(1)
const positions = events.flatMap(({ type, data }, resultSeq) => {
  if (type !== 'tool/result' || data.message.isError) return []
  const { eidolonTraining: target, eidolonArtifacts: { format, kinds, commitId } } = data.meta
  assert.equal(format, 1)
  assert(!JSON.stringify(data.message.content).includes(commitId))
  const callId = data.message.source.callId
  const turnSeq = events.findIndex(row => row.type === 'turn/start' && row.data.turn === data.turn)
  const callSeq = events.findIndex(row => row.type === 'tool/call' && row.data.callId === callId && row.data.turn === data.turn)
  assert(turnSeq >= 0 && turnSeq < callSeq && callSeq < resultSeq)
  return [{ turnSeq, callSeq, resultSeq, callId, commitId, kinds, target }]
})
assert.deepEqual(result.positions, positions.toReversed())
if (review) {
  assert.deepEqual(positions[0].kinds, ['brief', 'data'])
  review.check(result, results.map(row => row.data), read(calls))
} else {
  const title = rows(raw).find(row => row.type === 'session/title').data.title
  assert(title.startsWith('写转人工标准。') && !title.includes('projectId'))
  assert.equal(result.revision, 3)
  assert.equal(result.history.length, 2)
  assert.equal(result.snapshot.plan.revision, 1)
  assert.equal(result.snapshot.plan.goal, '核对客服记录')
  assert(!existsSync(calls))
  assert.equal(results[1].data.meta.eidolonTraining.projectId, a)
  for (const rejected of results.slice(2)) {
    assert.equal(rejected.data.message.isError, true)
    assert.match(rejected.data.message.content[0].text, /refresh the project above the chat input/u)
  }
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
  : 'an edit and a follow-up, then rejected untargeted and stale edits. Second project unchanged.')
