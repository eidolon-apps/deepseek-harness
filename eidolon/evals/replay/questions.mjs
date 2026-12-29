/** Exercise the native DSH question handler with a scripted provider. No model, approval or site call. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { latestPersistedSessionPaths } from '../../../packages/test-support/session-snapshot/lib/index.js'
import { profileFor } from './profile.mjs'

using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-question-'))
const home = realpathSync(sandbox.path)
const { options, calls, step, cwd } = profileFor(home, join(home, 'unused'), true)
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
  const session = harness.session('eidolon-question')
  async function send(id, prompt, tool, args) {
    writeFileSync(step, JSON.stringify({ id, prompt, tool, args }))
    assert.equal((await session.run(prompt)).finalResponse, 'OK')
  }
  await send('save', '先留下研究问题。', 'train_plan', {
    goal: '核对材料', revision: 0, items: [{ id: 'input', title: '原材料', question: '来源可靠吗？', deliverable: 'proposal' }],
  })
  for (const [i, prompt] of prompts.entries()) await send('choose-' + i, prompt, 'ask_user_question', { questions: [question] })
  writeFileSync(join(cwd, 'example.ts'), 'export const add = (a: number, b: number) => a + b\n')
  await send('code', '帮我看一下 example.ts 的函数签名。', 'read', { file_path: 'example.ts' })
  await send('read', '看看原记录。', 'train_plan', {})
}
assert.equal(received, 3)
const dir = join(home, 'sessions')
const files = latestPersistedSessionPaths(readdirSync(dir, { recursive: true }))
const events = files.flatMap(file => readFileSync(join(dir, file), 'utf8').trim().split('\n').map(JSON.parse))
const results = events.filter(row => row.type === 'tool/result').map(row => row.data.message)
assert.equal(results.length, 6)
assert.match(results[1].content[0].text, /修正内容/u)
assert.match(results[2].content[0].text, /cancel|dismiss|declin|skip|取消|跳过/iu)
assert.match(results[3].content[0].text, /先保留两份，只看差异/u)
assert.match(results[4].content[0].text, /export const add/u)
assert.deepEqual(events.filter(row => row.type === 'tool/call').map(row => row.data.name),
  ['train_plan', 'ask_user_question', 'ask_user_question', 'ask_user_question', 'read', 'train_plan'])
assert.equal(JSON.parse(results[5].content[0].text).revision, 1)
assert(!existsSync(calls))
console.log('DSH received a choice, a cancellation and a free reply. Ordinary code reading worked in the same Session. No further plan edits or site calls.')
