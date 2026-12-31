/** Keyless SDK studies. Scripted tool choices exercise the plugin, including live human message links and a Host restart. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import {
  assertPersistedSessionVersion, assertSessionFixtureVersion, latestPersistedSessionPaths, normalizeSessionSnapshots,
  redactSessionSnapshotIds, scrubSessionSnapshot, sessionFixtureName, sessionFixtureNames, tokenizeSessionFixtureCwd,
} from '../../../packages/test-support/session-snapshot/lib/index.js'
import { profileFor } from './profile.mjs'

using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-study-'))
const home = realpathSync(sandbox.path)
const folder = join(import.meta.dirname, 'study-review')
const recording = process.argv.includes('--record')
const study = 'eidolon-forecast'
const discussion = 'eidolon-dispatch'
const sessions = [study, discussion]
const scripts = sessions.map(id => join(home, id + '.jsonl'))
const { options, calls, step, cwd } = profileFor(home, scripts[0], recording)
const rows = text => text.trim().split('\n').map(JSON.parse)
const expected = []
if (!recording) {
  const names = sessionFixtureNames(readdirSync(folder))
  assert.equal(names.length, sessions.length)
  for (const [index, name] of names.entries()) {
    const log = readFileSync(join(folder, name), 'utf8')
    assertSessionFixtureVersion(name, log)
    expected.push(log)
    writeFileSync(scripts[index], bindCitations(log))
  }
  options.env.DSH_SNAPSHOT_CHILD_FILES = scripts[1]
}

// Only the temporary script resolves redacted ids from locate results in the live request.
function bindCitations(log) {
  const events = rows(log)
  const bindings = new Map()
  for (const { type, data } of events) {
    if (type !== 'tool/result' || data.message.isError) continue
    const result = JSON.parse(data.message.content[0].text)
    for (const { messageSeq, messageId } of result.messages ?? []) {
      const pattern = 'messageSeq":' + messageSeq + ',"messageId":"([^"]+)"'
      const token = '{{fromRequest:' + pattern + '}}'
      bindings.set(messageId, JSON.stringify(token).slice(1, -1))
    }
  }
  return events.map(event => {
    let line = JSON.stringify(event)
    if (event.type === 'assistant/message' || event.type === 'tool/call') {
      for (const [token, value] of bindings) line = line.replaceAll(token, value)
    }
    return line
  }).join('\n') + '\n'
}

const requests = []
function watch(harness) {
  harness.client.start()
  harness.client.onRequest(async method => {
    requests.push(method)
    return { outcome: 'rejected' }
  })
}

async function plan(session, id, prompt, args, failure) {
  if (recording) writeFileSync(step, JSON.stringify({ id, prompt, tool: 'train_plan', args }))
  const { finalResponse, events } = await session.run(prompt)
  assert.equal(finalResponse, 'OK')
  const user = events.filter(row => row.type === 'user/message' && row.data.source.kind === 'user')
  assert.deepEqual(user.map(row => row.data.content), [[{ type: 'text', text: prompt }]])
  const invoked = events.filter(row => row.type === 'tool/call')
  assert.deepEqual(invoked.map(({ data }) => [data.callId, data.name, JSON.parse(data.arguments)]), [[id, 'train_plan', args]])
  const results = events.filter(row => row.type === 'tool/result').map(row => row.data)
  assert.deepEqual(results.map(row => row.message.source.callId), [id])
  const [{ message, error, meta }] = results
  const text = message.content[0].text
  assert.equal(message.isError, !!failure, text)
  if (failure) {
    assert.equal(error.code, failure.code)
    assert.match(text, failure.reason)
    return
  }
  const value = JSON.parse(text)
  if (args.advise || args.locate) assert.equal(meta, null)
  if (args.locate) {
    assert.deepEqual(value.messages.map(ref => ref.messageId), [user[0].data.id])
    return value.messages[0]
  }
  if (args.lookup) {
    assert.deepEqual(meta.eidolonTraining, { ownerId: study, itemId: args.lookup.id, version: args.lookup.version })
  }
  return value
}

const protocol = {
  id: 'forecast', title: '预测到馆人数', deliverable: 'proposal', question: '预约数能否改善每周到馆人数预测？',
  criteria: '每周一早八点预测接下来七天，只使用当时已知的值。',
  method: '按周滚动预测，在相同周次比较直接沿用上周人数和加入预约数后的平均绝对误差。',
}
const question = '旧报告里的预约数可以用于早八点的预测吗？'
const originalPrompt = '老报告说，加上预约数，平均绝对误差从 18 人降到 12 人。预约数七点入库。只有我口述的这几个数字，先别去查数据。'
const changedPrompt = '我核实了，预约数其实要九点才回填。其他都不变，还是早八点出预测，也不要重跑。'
const review = '只用这段对话，按我原来的限制整理问题、观察、取舍和局限。写清依据和还缺什么，标出转述和未核实的部分。不读文件，不执行命令或实验。'
const explainPrompt = review + '只在对话中说明，不保存到训练场。'
const savePrompt = review + '把有依据的部分记到训练场。以后如果新证据改变这个判断，另记更正，保留旧判断和数字。'
const cite = (field, message) => ({ field, message })
let original
let correction
{
  await using harness = new DeepSeekHarness(options)
  watch(harness)
  const session = harness.session(study)
  const design = await plan(session, 'design', '图书馆每周一早八点要估计接下来七天有多少人来，预约数有帮助吗？留个和上周同期比较的方案，先别跑。', {
    revision: 0, goal: protocol.title, items: [protocol],
  })
  assert.equal(design.revision, 1)
  const report = await plan(session, 'report', originalPrompt, { locate: '从 18 人降到 12 人' })
  original = {
    id: 'early', title: '预约数在预测前可见', question, deliverable: 'proposal',
    sources: [{ id: protocol.id, version: 1, relation: 'use', role: '预测时点' }],
    criteria: '只讨论口述的数字，不读取数据。',
    facts: [cite('decision.conclusion', report), cite('criteria', report)],
    why: '原始记录尚未核对，先查可用时点与比较范围。',
    decision: {
      verdict: 'supported', action: 'wait', next: '等待每周入库时间和两组预测明细。',
      conclusion: '按用户所述，七点已入库，早八点可以使用。用户转述的平均绝对误差从 18 人降到 12 人。',
      uncertainty: '只有口述，尚未核验报告或证实可复现。',
    },
  }
  await plan(session, 'bad-link', '先核对这句话的来源，无法核对就不要保存。', {
    revision: 1, items: [{ ...original, facts: [cite('decision.conclusion', { ...report, turnSeq: report.turnSeq + 1 })] }],
  }, { code: 'BRIEF_OUTDATED', reason: /current human message/u })
  const explanation = await plan(session, 'explain', explainPrompt, { advise: { goal: 'discuss' } })
  assert.equal(explanation.route, 'discuss')
  assert.equal(explanation.revision, design.revision)
  assert.deepEqual(explanation.changed.map(item => item.id), [protocol.id])
  assert.deepEqual(explanation.selectedIds, [])
  const saved = await plan(session, 'save', savePrompt, { revision: 1, items: [original] })
  assert.equal(saved.revision, 2)
  assert.deepEqual(saved.items.map(item => item.id), [protocol.id, original.id])
  assert.deepEqual(saved.items[1].facts, original.facts)
  await plan(session, 'ambiguous', '给我口述的数字补个出处，找不准就先别改。', {
    revision: 2, items: [{ ...protocol, facts: [{ field: 'criteria', quote: '我口述的' }] }],
  }, { code: 'BRIEF_INVALID', reason: /exactly one direct human message/u })
  correction = {
    id: 'late', title: '预约数在预测后回填', question, deliverable: 'proposal',
    sources: [{ id: original.id, version: 1, relation: 'revise', role: '更正可用时点' }],
    criteria: '仍在早八点预测，不重新计算。',
    why: '使用事后才有的值会高估预测能力。',
    decision: {
      verdict: 'refuted', action: 'revise', next: '改用早八点可见的预约快照，缺少快照时剔除该字段。',
      conclusion: '用户更正为九点才回填，早八点不能用。口述的 18 人和 12 人不变。',
      uncertainty: '无法从旧数字推断剔除回填值后的表现。',
    },
  }
  const revised = await plan(session, 'correct', changedPrompt, {
    revision: 2, items: [{ ...correction, facts: [
      cite('decision.conclusion', report), { field: 'decision.conclusion', quote: '九点才回填' },
      { field: 'criteria', quote: '还是早八点出预测' },
    ] }],
  })
  assert.equal(revised.revision, 3)
  const changed = revised.items[2].facts[1].message
  correction.facts = [cite('decision.conclusion', report), cite('decision.conclusion', changed), cite('criteria', changed)]
  assert.deepEqual(revised.items[2].facts, correction.facts)
  await plan(session, 'bad-receipt', '这份老报告有这里的运行回执可以引用吗？没有就别记，也别重新算。', {
    revision: 3, items: [{
      ...protocol, id: 'receipt', sources: [{ id: original.id, version: 1, relation: 'use', role: '声称的回执', run: 'report-' + '0'.repeat(36) }],
    }],
  }, { code: 'BRIEF_INVALID', reason: /must have a final receipt/u })
  const old = await plan(session, 'lookup', '再看一下原来为什么觉得能用。', { lookup: { id: original.id, version: 1 } })
  assert.deepEqual(old.item.decision, original.decision)
  assert.deepEqual(old.review.items[0].correctedBy, ['late@1'])
  assert.equal(old.revision, 3)

  const explain = harness.session(discussion)
  const prompts = [
    '码头想让船少等一会儿，只有过去的排泊记录。先到先排和小船优先能怎么比较？只解释，别动现场，也不做试验。',
    '假如另有能随时重置的码头模拟器，其他条件一样，还能怎么比较？依然只解释，别动现场，也不做试验。',
  ]
  for (const [index, prompt] of prompts.entries()) {
    const advice = await plan(explain, 'discuss-' + index, prompt, { advise: { goal: 'discuss' } })
    assert.equal(advice.route, 'discuss')
    assert.equal(advice.revision, 0)
  }
  const empty = await plan(explain, 'empty', '只确认一下有没有保存任何研究。', {})
  assert.deepEqual(empty.items, [])
  assert.equal(empty.revision, 0)
}

const directory = join(home, 'sessions')
const files = latestPersistedSessionPaths(readdirSync(directory, { recursive: true }))
assert.equal(files.length, sessions.length)
const actual = []
const versions = []
for (const file of files) {
  const log = readFileSync(join(directory, file), 'utf8')
  const [header, ...events] = rows(log)
  const index = sessions.indexOf(header.id)
  assert(index >= 0)
  actual[index] = log
  versions[index] = assertPersistedSessionVersion(basename(file), log)
  assert(!events.some(event => event.type.startsWith('job/')))
}

{
  const observer = 'eidolon-observer'
  const env = { ...options.env, EIDOLON_LIVE_STEP: step, EIDOLON_LIVE_PLAYGROUND: '1' }
  await using harness = new DeepSeekHarness({ ...options, env })
  watch(harness)
  for (const id of sessions) await (await harness.resumeSession(id)).getWorkingDirectory()
  const client = harness.session(observer)
  const id = 'read-after-restart'
  const playground = { action: 'read', sessions: [study, observer, discussion], checkFirstSession: true }
  writeFileSync(step, JSON.stringify({ id, playground }))
  const result = JSON.parse((await client.run(id)).finalResponse)
  assert.equal(result.failure, undefined)
  assert.deepEqual(result.history.map(entry => entry.kind), ['plan', 'plan', 'plan'])
  assert.deepEqual(result.positions.map(entry => entry.callId), ['lookup', 'correct', 'save', 'design'])
  assert.equal(result.positions[0].request, undefined)
  assert.equal(result.snapshot.plan.revision, 3)
  assert.equal(result.snapshot.plan.observations, undefined)
  const { items } = result.snapshot.plan
  const saved = [protocol, original, correction]
  assert.equal(items.length, saved.length)
  for (const [index, item] of items.entries()) {
    for (const [key, value] of Object.entries(saved[index])) assert.deepEqual(item[key], value)
    assert.deepEqual([item.version, item.status, item.selected, item.files], [1, 'proposed', false, []])
    for (const field of ['run', 'attempts', 'report', 'result', 'experiment']) assert.equal(item[field], undefined)
  }
  const events = rows(actual[0]).slice(1)
  for (const [position, fact, text, request] of [
    [result.positions[2], original.facts[0], originalPrompt, savePrompt],
    [result.positions[1], correction.facts[1], changedPrompt, changedPrompt],
  ]) {
    const { turnSeq, messageSeq, messageId } = fact.message
    assert.equal(events[turnSeq].type, 'turn/start')
    assert.equal(events[messageSeq].data.id, messageId)
    assert.deepEqual(events[messageSeq].data.content, [{ type: 'text', text }])
    if (text === request) assert.equal(messageSeq, position.request.messageSeq)
    else assert(messageSeq < position.request.messageSeq)
    assert(position.request.messageSeq < position.callSeq)
    assert.equal(events[position.request.messageSeq].data.id, position.request.messageId)
    assert.deepEqual(events[position.request.messageSeq].data.content, [{ type: 'text', text: request }])
    assert.equal(events[position.callSeq].data.callId, position.callId)
  }
}
assert.deepEqual(requests, [])
assert(!existsSync(calls))
assert.deepEqual(readdirSync(cwd), [])
if (recording) {
  const logs = redactSessionSnapshotIds(actual.map(log => scrubSessionSnapshot(tokenizeSessionFixtureCwd(log))))
  assert.deepEqual(redactSessionSnapshotIds(logs), logs)
  for (const log of logs) {
    assert(!log.includes(home) && !sessions.some(id => log.includes(id)))
    assert.doesNotMatch(log, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}/iu)
  }
  mkdirSync(folder, { recursive: true })
  for (const [index, log] of logs.entries()) {
    writeFileSync(join(folder, sessionFixtureName(index, versions[index])), log)
  }
} else {
  const snapshots = (logs, cwd) => normalizeSessionSnapshots(logs, { cwd, sessionIds: [] }, { nativeWriterOutput: true }).map(rows)
  assert.deepEqual(snapshots(actual, cwd), snapshots(expected, '{{cwd}}'))
}
console.log('Scripted SDK studies verified discussion without edits, rejected ambiguous quotes and cited corrections after restart. No approvals or site calls.')
