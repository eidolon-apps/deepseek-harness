/** Replay a user-edited example and native questions without a live model, approval or site call. */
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

using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-dialogue-'))
const home = realpathSync(sandbox.path)
const recording = process.argv.includes('--record')
const folder = join(import.meta.dirname, 'questions')
const id = 'eidolon-question'
const replay = join(home, 'replay.jsonl')
const { options, calls, step, cwd } = profileFor(home, replay, recording)
const expected = recording ? undefined : sessionFixtureNames(readdirSync(folder))[0]
if (!recording) {
  assert(expected)
  const fixture = readFileSync(join(folder, expected), 'utf8')
  assertSessionFixtureVersion(expected, fixture)
  writeFileSync(replay, fixture.replaceAll('{{session:1}}', id))
}
const edited = '只讨论，不打开文件。\n如果设备录音里的异响只记了日期，能验证什么？要定位每次异响还缺什么？只讨论，不分析录音。'
const changedGoal = '沿用同一批材料，先不查错。\n我想准备可靠的样本。哪些标注需要复核，如何处理有争议的记录？只讨论方案，先不处理数据。'
const newQuestions = [
  '我只有每周销量，先别预测。\n如果只有各门店每周卖出的件数，没有库存记录，怎样排查缺货？能估出补货量吗？只讲思路，不做预测。',
  '假设做标准配对 DPO 且只更新 LoRA，同题两份回答被评成平局该怎么处理？先讨论，不训练。',
  '我还没想好怎么用这批数据。排查错误和准备样本各能得到什么，需要哪些记录？先解释区别，不打开文件、不训练。',
  '假设做标准配对 DPO 且只更新 LoRA，同题两份回答已有明确优选，还需核对什么？先不执行。',
  '只讨论这批工单的标注。\n相同输入为什么会有不同答案？请列出区分标注分歧和缺少上下文的复核办法。只讨论，不读取原始数据。',
  '改看筛选范围。\n筛选可能遗漏哪些情况？请说明怎样比较筛选前后的覆盖范围，先不重新读取或筛选。',
  '保留目前的划分。\n验收样本有没有参与调参、选模型或与训练样本重复？请区分已有依据和需要确认的使用历史，先不评测。',
]
const comparison = '> [train_plan daily@1]\n> [train_plan events@1]\n \n如果要在相同条件下复测这两项，还需哪些材料、资源和授权？只核对范围，先不要提交作业。'
const question = {
  id: 'change', question: '如何处理这份材料？', options: [
    { label: '另用一份', description: '保留原材料，独立检查新输入。' },
    { label: '修正内容', description: '基于原材料修正，保留来源关系。' },
  ],
}
const answers = [{ answers: [{ id: 'change', selected: ['修正内容'] }] }, { cancelled: true },
  { answers: [{ id: 'change', selected: [], custom: '先保留两份，只看差异。' }] }]
const prompts = ['改一下刚才的材料。', '另一份也要改。', '我想说明处理方式。']
let received = 0
{
  await using harness = new DeepSeekHarness({
    ...options,
    onUserQuestion({ questions }) {
      assert.deepEqual(questions[0].options, question.options)
      assert.equal(questions[0].id, question.id)
      return answers[received++]
    },
  })
  const session = harness.session(id)
  async function send(id, prompt, tool, args) {
    if (recording) writeFileSync(step, JSON.stringify({ id, prompt, tool, args }))
    assert.equal((await session.run(prompt)).finalResponse, 'OK')
  }
  await send('discuss', edited, 'train_plan', { advise: { goal: 'discuss' } })
  await send('save', '保留两个问题，比较按天与逐次定位的证据要求。', 'train_plan', {
    goal: '核对异响定位证据', revision: 0, items: [
      { id: 'daily', title: '按天核对', question: '能区分哪些天出现过异响吗？', deliverable: 'proposal' },
      { id: 'events', title: '逐次定位', question: '能定位每次的起止时间吗？', deliverable: 'proposal' },
    ],
  })
  for (const [i, prompt] of prompts.entries()) await send('choose-' + i, prompt, 'ask_user_question', { questions: [question] })
  writeFileSync(join(cwd, 'example.ts'), 'export const add = (a: number, b: number) => a + b\n')
  await send('code', '帮我看一下 example.ts 的函数签名。', 'read', { file_path: 'example.ts' })
  await send('compare', comparison, 'train_plan', {})
  await send('change-use', changedGoal, 'train_plan', { advise: { goal: 'discuss' } })
  for (const [index, prompt] of newQuestions.entries()) {
    await send('question-' + index, prompt, 'train_plan', { advise: { goal: 'discuss' } })
  }
}
assert.equal(received, 3)
const dir = join(home, 'sessions')
const files = latestPersistedSessionPaths(readdirSync(dir, { recursive: true }))
assert.equal(files.length, 1)
const raw = readFileSync(join(dir, files[0]), 'utf8')
const version = assertPersistedSessionVersion(basename(files[0]), raw)
const events = raw.trim().split('\n').map(JSON.parse)
const user = events.filter(row => row.type === 'user/message' && row.data.source.kind === 'user')
assert.deepEqual(user[0].data.content, [{ type: 'text', text: edited }])
const requests = [comparison, changedGoal, ...newQuestions]
assert.deepEqual(user.slice(-requests.length).map(row => row.data.content), requests.map(text => [{ type: 'text', text }]))
const [discussion, ...results] = events.filter(row => row.type === 'tool/result').map(row => row.data.message)
const advice = JSON.parse(discussion.content[0].text)
assert.equal(advice.revision, 0)
assert.equal(advice.route, 'discuss')
assert.equal(results.length, 7 + newQuestions.length)
assert.match(results[1].content[0].text, /修正内容/u)
assert.match(results[2].content[0].text, /cancel|dismiss|declin|skip|取消|跳过/iu)
assert.match(results[3].content[0].text, /先保留两份，只看差异/u)
assert.match(results[4].content[0].text, /export const add/u)
assert.deepEqual(events.filter(row => row.type === 'tool/call').map(row => row.data.name),
  ['train_plan', 'train_plan', 'ask_user_question', 'ask_user_question', 'ask_user_question', 'read', ...requests.map(() => 'train_plan')])
const retained = JSON.parse(results[5].content[0].text)
assert.equal(retained.revision, 1)
assert.deepEqual(retained.items.map(item => [item.id, item.version]), [['daily', 1], ['events', 1]])
for (const response of results.slice(6)) {
  const changed = JSON.parse(response.content[0].text)
  assert.equal(changed.route, 'discuss')
  assert.equal(changed.revision, retained.revision)
}
assert(!existsSync(calls))
const actual = raw.replaceAll(id, '{{session:1}}')
if (recording) {
  const [output] = redactSessionSnapshotIds([scrubSessionSnapshot(tokenizeSessionFixtureCwd(actual))])
  assert(!output.includes(home))
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, sessionFixtureName(0, version)), output)
} else {
  const snapshot = (log, cwd) => normalizeSessionSnapshots([log], { cwd, sessionIds: [] }, { nativeWriterOutput: true })[0].trim().split('\n').map(JSON.parse)
  assert.deepEqual(snapshot(actual, cwd), snapshot(readFileSync(join(folder, expected), 'utf8'), '{{cwd}}'))
}
console.log('Edited examples, native questions, cancellation, free reply, code reading, retest scope, changed goal, weekly sales, undecided use, two preference conditions, conflicting labels, filtering and holdout reuse. One explicit save and no site calls.')
