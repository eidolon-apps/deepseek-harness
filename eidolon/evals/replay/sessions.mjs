/** Replay Session isolation or the teacher approval flow in an isolated SDK profile. */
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
const advice = process.argv.includes('--advice')
const compact = process.argv.includes('--compact')
const correction = process.argv.includes('--correction')
const judgment = correction || process.argv.includes('--judgment')
const research = process.argv.includes('--research')
const execution = process.argv.includes('--execution')
assert([teacher, research, execution, advice, judgment].filter(Boolean).length <= 1, 'Choose one Session replay')
assert(!compact || (advice && !recording), 'Use --compact with --advice replay only')
const folder = join(import.meta.dirname, correction ? 'correction' : judgment ? 'judgment' : advice ? 'advice' : execution ? 'execution' : research ? 'research' : teacher ? 'teacher' : 'sessions')
const rows = text => text.trim().split('\n').map(JSON.parse)
const read = path => readFileSync(path, 'utf8')
using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-session-replay-'))
const home = realpathSync(sandbox.path)
const replay = join(home, 'session.v4.jsonl')
const { options, step, calls, cwd } = profileFor(home, replay, recording)
const setup = { ...options, env: { ...options.env, EIDOLON_LIVE_STEP: step, EIDOLON_LIVE_PLAYGROUND: '1' } }
const sessions = ['eidolon-first', 'eidolon-shared', 'eidolon-third']
const [first, second] = sessions

function sessionTurns() {
  const edit = { revision: 1, goal: '核对所有投诉' }
  return [
    {
      id: 'save-scope', tool: 'train_plan', prompt: '写转人工标准。',
      args: {
        revision: 0, goal: '核对客服记录', selectedIds: ['handover'],
        items: [{ id: 'handover', title: '转人工', question: '是否需要转人工？', unit: '会话', criteria: '客户主动要求时转人工', deliverable: 'standard' }],
      },
    },
    { id: 'read-scope', tool: 'train_plan', prompt: '再帮我核对一下刚才的标准。', args: {} },
    { id: 'edit-scope', tool: 'train_plan', prompt: '把范围扩大到所有投诉。', args: edit },
    { id: 'stale-scope', tool: 'train_plan', prompt: '用最初的版本改为退货投诉。', args: { ...edit, goal: '只核对退货投诉' } },
  ]
}

function researchTurns() {
  const source = (id, version, relation, role) => ({ id, version, relation, role })
  const protocol = source('design', 1, 'use', '评测协议')
  const edit = (revision, prompt, id, title, question, sources, branch) => ({
    id: 'proposal-' + revision, tool: 'train_plan', prompt,
    args: {
      revision, ...revision === 0 ? { goal: '比较已有模型' } : {},
      items: [{ id, title, question, deliverable: 'proposal', ...sources && { sources }, ...branch && { branch } }],
    },
  })
  return [
    edit(0, '比较两个已有模型。先帮我设计，不要跑。', 'design', '比较方案', '如何在同一批输入上比较两份输出？'),
    edit(1, '先用评测集 A。', 'a', '评测集 A', '哪些样本能区分两个模型？', [protocol]),
    edit(2, '换成另一份评测集 B。', 'b', '评测集 B', '新材料覆盖哪些场景？', [protocol, source('a', 1, 'replace', '原选择')],
      { intent: 'alternative', from: { id: 'design', version: 1 } }),
    edit(3, '另一个思路，保留 A 但修订标注。', 'a', '修订后的 A', '哪些标注需要复核？', [source('a', 1, 'revise', '修订对象')]),
    edit(4, '把修订版和 B 放在一起比较覆盖面。', 'comparison', '对比范围', '样本覆盖是否可比？',
      [source('a', 2, 'compare', '修订版'), source('b', 1, 'compare', '替换版')]),
    { id: 'read-original', tool: 'train_plan', prompt: '再看一下最初的 A。', args: { lookup: { id: 'a', version: 1 } } },
  ]
}

function judgmentTurns() {
  return [
    researchTurns()[0],
    {
      id: 'save-judgment', tool: 'train_plan', prompt: correction ? '两组分别有 114 和 132 条样本。请记下目前的结论和限制，不执行。' : '两组样本不一样。请记下目前的结论和限制，不执行。',
      args: { revision: 1, items: [{
        id: 'verdict', title: '比较受限', question: '现有结果能否说明改进？', deliverable: 'proposal',
        sources: [{ id: 'design', version: 1, relation: 'use', role: '原方案' }],
        why: '先取得可比证据再做判断。',
        decision: { verdict: 'unresolved', conclusion: correction ? '用户报告两组各有 114 和 132 条样本，暂不能归因。' : '用户报告样本不同，暂不能归因。', uncertainty: '分组差异未知。', action: 'wait', next: '取得配对记录。' },
      }] },
    },
    ...correction ? [{
      id: 'correct-judgment', tool: 'train_plan', prompt: '我说错了，第二组是 114 条，但还不知道是否一一对应。请更正。',
      args: { revision: 2, items: [{
        id: 'correction', title: '数量相同', question: '现有结果能否说明改进？', deliverable: 'proposal',
        sources: [{ id: 'verdict', version: 1, relation: 'revise', role: '更正样本数量' }],
        why: '数量相同仍需验证样本对应关系。',
        decision: { verdict: 'unresolved', conclusion: '用户更正两组均有 114 条样本。', uncertainty: '配对情况未知。', action: 'wait', next: '取得配对记录。' },
      }] },
    }] : [],
    { id: 'read-original', tool: 'train_plan', prompt: correction ? '回看最初的判断和更正。' : '再看一下刚才的判断。', args: { lookup: { id: 'verdict', version: 1 } } },
  ]
}

function executionTurns() {
  const item = {
    id: 'program', title: '复核测量结果', question: '现有实现能否复现？', deliverable: 'experiment',
    sources: [{ id: 'design', version: 1, relation: 'use', role: '比较依据' }],
    files: ['study.py'], experiment: { entry: 'study.py', seconds: 30, gpus: 0, outputs: ['metrics.json'] },
  }
  const request = { id: item.id, version: 1 }
  return [
    researchTurns()[0],
    { id: 'add-program', tool: 'train_plan', prompt: '使用当前程序复核。先给我看执行范围。', args: { revision: 1, items: [item], selectedIds: [item.id] } },
    { id: 'ask-program', tool: 'train_report', prompt: '申请执行。', args: { ...request, action: 'start' } },
    { id: 'follow-program', tool: 'train_report', prompt: '只查有没有已提交的任务。', args: { ...request, action: 'follow' } },
  ]
}

function adviceTurns() {
  const [design, program] = executionTurns()
  const ask = (id, prompt, facts) => ({ id, prompt, tool: 'train_plan', args: { advise: facts } })
  return [
    design,
    ask('path', '现在手里有现成的测量脚本，如何继续？', { goal: 'evaluate', evidence: ['program', 'model'] }),
    program,
    ask('scope', '先确认一下要比较的版本，不执行。', { goal: 'evaluate', id: 'program', version: 1 }),
    ask('resume', '继续刚才的方案。应申请哪一次执行？', { goal: 'evaluate', execute: true, id: 'program', version: 1 }),
  ]
}

async function gateway(action, board) {
  await using harness = new DeepSeekHarness(setup)
  const handles = []
  for (const id of sessions) {
    const handle = action === 'prepare' ? harness.session(id) : await harness.resumeSession(id)
    await handle.getWorkingDirectory()
    handles.push(handle)
  }
  if (action === 'compact') {
    writeFileSync(step, JSON.stringify({ id: 'open-for-compaction' }))
    await handles[0].run('open-for-compaction')
  }
  const id = 'fixture-' + action
  writeFileSync(step, JSON.stringify({ id, playground: { action, sessions, ...board } }))
  const result = await handles[1].run(id)
  assert.equal(result.sessionId, second)
  const response = JSON.parse(result.finalResponse)
  assert.equal(response.failure, undefined, `Playground fixture ${action} failed: ${response.failure}`)
  return response
}

const board = await gateway('prepare', { isolation: true })
const [name] = recording && (research || execution || advice || judgment) ? [] : sessionFixtureNames(readdirSync(folder))
const expected = name ? read(join(folder, name)) : ''
if (name) assertSessionFixtureVersion(name, expected)
const bound = expected.replaceAll('{{session:1}}', first)
const turns = judgment ? judgmentTurns() : advice ? adviceTurns() : execution ? executionTurns() : research ? researchTurns() : teacher ? recordedTurns(bound) : sessionTurns()
assert.equal(turns.length, correction ? 4 : judgment ? 3 : advice ? 5 : teacher ? 9 : research ? 6 : 4)
const review = teacher ? teacherReview(cwd, first, turns[0].args.teacher) : undefined
const codeMarker = 'Never execute replay input'
if (execution) writeFileSync(join(cwd, 'study.py'), 'raise RuntimeError("' + codeMarker + '")\n')
if (!recording) writeFileSync(replay, bound)
{
  await using harness = new DeepSeekHarness(options)
  if (execution) {
    harness.client.start()
    harness.client.onRequest(async (method, { toolName, reason }) => {
      assert.equal(method, 'approval/request')
      assert.equal(toolName, 'train_report')
      for (const token of [first, 'study.py', 'metrics.json', '30 s', '0 GPU']) assert(reason.includes(token))
      assert(!reason.includes(codeMarker))
      return { outcome: 'rejected' }
    })
  }
  if (review) {
    harness.client.start()
    harness.client.onRequest(review.approve)
  }
  const session = await harness.resumeSession(first)
  for (const turn of compact ? turns.slice(0, -1) : turns) {
    if (recording) writeFileSync(step, JSON.stringify(turn))
    const result = await session.run(turn.prompt)
    assert.equal(result.finalResponse, 'OK')
  }
}
if (compact) {
  const { compacted } = await gateway('compact')
  assert(compacted > 0, 'No history was compacted')
  await using harness = new DeepSeekHarness(setup)
  const session = await harness.resumeSession(first)
  const turn = turns.at(-1)
  writeFileSync(step, JSON.stringify(turn))
  assert.equal((await session.run(turn.prompt)).finalResponse, 'OK')
}
const result = await gateway('read', { ...board, checkFirstSession: true })
assert(!existsSync(join(cwd, '.eidolon')))
assert(!existsSync(join(home, 'eidolon-train')))
const files = latestPersistedSessionPaths(readdirSync(join(home, 'sessions'), { recursive: true }))
const path = files.find(file => rows(read(join(home, 'sessions', file)))[0].id === first)
const raw = read(join(home, 'sessions', path))
const version = assertPersistedSessionVersion(basename(path), raw)
const results = rows(raw).filter(row => row.type === 'tool/result')
assert.equal(results.length, turns.length)
assert.equal(results[0].data.meta.eidolonTraining.ownerId, first)
const events = rows(raw).slice(1)
const positions = events.flatMap(({ type, data }, resultSeq) => {
  if (type !== 'tool/result' || data.message.isError) return []
  if (advice && ['path', 'scope', 'resume'].includes(data.message.source.callId)) {
    assert.equal(data.meta, null)
    return []
  }
  if ((research || judgment) && data.message.source.callId === 'read-original') {
    const original = turns.find(turn => turn.id === 'read-original').args.lookup
    assert.deepEqual(data.meta.eidolonTraining, { ownerId: first, itemId: original.id, version: original.version })
    assert.deepEqual(data.meta.eidolonArtifacts.kinds, ['plan'])
  }
  const { eidolonTraining: target, eidolonArtifacts: { format, kinds, commitId } } = data.meta
  assert.equal(format, 1)
  assert(!JSON.stringify(data.message.content).includes(commitId))
  const callId = data.message.source.callId
  const turnSeq = events.findIndex(row => row.type === 'turn/start' && row.data.turn === data.turn)
  const callSeq = events.findIndex(row => row.type === 'tool/call' && row.data.callId === callId && row.data.turn === data.turn)
  assert(turnSeq >= 0 && turnSeq < callSeq && callSeq < resultSeq)
  const users = events.flatMap((row, messageSeq) =>
    messageSeq > turnSeq && messageSeq < callSeq && row.type === 'user/message' && row.data.source.kind === 'user'
      ? [{ turnSeq, messageSeq, messageId: row.data.id }] : [])
  return [{ turnSeq, callSeq, resultSeq, callId, commitId, kinds, target,
    ...target.plan && Number.isInteger(JSON.parse(events[callSeq].data.arguments).revision) && users.length === 1 && { request: users[0] } }]
})
assert.deepEqual(result.positions, positions.toReversed())
if (advice) {
  assert.equal(result.revision, 2)
  assert.deepEqual(positions.map(entry => entry.kinds), [['plan'], ['plan']])
  const decision = index => JSON.parse(results[index].data.message.content[0].text)
  assert.equal(decision(1).route, 'experiment')
  assert.equal(decision(3).route, 'review')
  assert.equal(decision(4).route, 'request')
  assert.equal(decision(4).target.id, 'program')
  assert.equal(decision(4).target.version, 1)
  assert.deepEqual(decision(4).sources.map(ref => [ref.id, ref.version]), [['design', 1]])
  assert(!existsSync(calls))
  if (compact) {
    assert(events.some(event => event.type === 'compaction/end'))
    console.log('Reopened the compacted test Session. Recovered the selected version and exact input. No site calls.')
  }
} else if (execution) {
  assert.equal(result.revision, 2)
  assert.equal(results[2].data.error.code, 'APPROVAL_REJECTED')
  assert.equal(results[3].data.message.isError, true)
  assert.match(results[3].data.message.content[0].text, /no open report/u)
  assert.deepEqual(positions.map(row => row.kinds), [['plan'], ['plan']])
  const program = result.snapshot.plan.items.find(row => row.id === 'program')
  assert.equal(program.status, 'ready')
  assert.equal(program.run, undefined)
  assert.deepEqual(program.experiment, turns[1].args.items[0].experiment)
  assert.equal(read(calls), 'identity.py\n')
  assert(!raw.includes(codeMarker))
} else if (judgment) {
  assert.equal(result.revision, correction ? 3 : 2)
  assert.deepEqual(positions.map(row => row.kinds), Array(turns.length).fill(['plan']))
  for (const index of correction ? [1, 2] : [1]) {
    const request = positions[index].request
    assert.equal(events[request.messageSeq].data.content[0].text, turns[index].prompt)
    assert.equal(events[request.messageSeq].data.id, request.messageId)
  }
  assert.equal(positions.at(-1).request, undefined)
  const saved = result.snapshot.plan.items.find(row => row.id === 'verdict')
  assert.deepEqual(saved.decision, turns[1].args.items[0].decision)
  assert.deepEqual(saved.sources, turns[1].args.items[0].sources)
  assert.equal(saved.selected, false)
  const original = JSON.parse(results.at(-1).data.message.content[0].text)
  assert.deepEqual(original.item.decision, saved.decision)
  if (correction) assert.deepEqual(original.review.items[0].correctedBy, ['correction@1'])
  assert(!existsSync(calls))
} else if (research) {
  assert.equal(result.revision, 5)
  assert.equal(result.snapshot.state, 'empty')
  assert.equal(result.snapshot.plan.revision, 5)
  assert.deepEqual(positions.map(entry => entry.kinds), Array(6).fill(['plan']))
  const find = id => result.snapshot.plan.items.find(item => item.id === id)
  assert.equal(find('a').version, 2)
  const origins = result.snapshot.plan.origins.filter(row => row.id === 'a').sort((a, b) => a.version - b.version)
  assert.deepEqual(origins.map(row => [row.version, row.revision]), [[1, 2], [2, 4]])
  assert(!Object.hasOwn(JSON.parse(results[4].data.message.content[0].text), 'origins'))
  assert.deepEqual(find('b').sources.map(row => [row.relation, row.id, row.version]), [['use', 'design', 1], ['replace', 'a', 1]])
  assert.deepEqual(find('b').branch, { intent: 'alternative', from: { id: 'design', version: 1 } })
  assert.deepEqual(find('b').dependsOn, [])
  assert.equal(find('comparison').branch, undefined)
  assert.deepEqual(find('a').sources.map(row => [row.relation, row.id, row.version]), [['revise', 'a', 1]])
  assert.deepEqual(find('comparison').sources.map(row => [row.relation, row.id, row.version]), [['compare', 'a', 2], ['compare', 'b', 1]])
  assert.equal(JSON.parse(results[5].data.message.content[0].text).item.title, '评测集 A')
  assert(!existsSync(calls))
} else if (review) {
  assert.deepEqual(positions[0].kinds, ['brief', 'data'])
  review.check(result, results.map(row => row.data), read(calls))
  const references = join(import.meta.dirname, 'references.expected.jsonl')
  if (recording) writeFileSync(references, result.references.map(row => JSON.stringify(row)).join('\n') + '\n')
  else assert.deepEqual(result.references, rows(read(references)))
} else {
  assert.equal(result.revision, 2)
  assert.equal(result.history.length, 2)
  assert.equal(result.snapshot.plan.revision, 2)
  assert.equal(result.snapshot.plan.goal, '核对所有投诉')
  assert(!existsSync(calls))
  assert.equal(results[1].data.meta.eidolonTraining.ownerId, first)
  assert.equal(results[3].data.message.isError, true)
}
const actual = raw.replaceAll(first, '{{session:1}}')
if (recording) {
  const [output] = redactSessionSnapshotIds([scrubSessionSnapshot(tokenizeSessionFixtureCwd(actual))])
  assert(!output.includes(home))
  writeFileSync(join(folder, sessionFixtureName(0, version)), output)
} else if (!compact) {
  const snapshot = (log, cwd) => rows(normalizeSessionSnapshots([log], { cwd, sessionIds: [] }, { nativeWriterOutput: true })[0])
  assert.deepEqual(snapshot(actual, cwd), snapshot(expected, '{{cwd}}'))
}
// Inspect actual model requests after the first Session has committed turns and its preset is locked.
if (!teacher && !research && !execution && !advice && !judgment) {
  await using harness = new DeepSeekHarness(setup)
  const main = await harness.resumeSession(first)
  const id = 'resume-capabilities'
  writeFileSync(step, JSON.stringify({ id, playground: { sessions, action: 'capabilities' } }))
  const frames = [JSON.parse((await main.run(id)).finalResponse)]
  const fixture = join(import.meta.dirname, 'capabilities.expected.jsonl')
  if (recording) writeFileSync(fixture, frames.map(frame => JSON.stringify(frame)).join('\n') + '\n')
  else assert.deepEqual(frames, rows(read(fixture)))
  assert(!existsSync(calls))
}
console.log(recording ? 'Recorded' : 'Replayed', judgment ? 'an evidence-based decision and its exact sources. No site calls.' : advice ? 'read-only advice and two saved decisions. No compute requested.' : execution ? 'custom execution, denied approval and restart. No compute requested.' : research ? 'research proposals with pinned sources across a restart. No site calls.' : teacher
  ? 'teacher review, denied training, a blocked trial and a restart. No compute requested.'
  : 'an edit and a follow-up, rejected a stale edit and verified training capabilities on resume.')
