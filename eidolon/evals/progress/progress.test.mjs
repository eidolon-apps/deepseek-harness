/** Offline checks of the runner: materials, hidden answers, budget, workspace guard, receipts and the model review's quotes. No model, no compute. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempDisposableSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { decide, requested } from './budget.mjs'
import { cases } from './cases/index.mjs'
import { audit } from './claims.mjs'
import { passes, passMark } from './exam.mjs'
import { deliveryOf, effortOf, factsOf, folderOf, readOrders, readTurn } from './facts.mjs'
import { permitted } from './host.mjs'
import { Feed } from './play.mjs'
import { handed, quoted, review } from './review.mjs'
import { tokensOf } from './speaker.mjs'
import { verdict } from './store.mjs'
import { answerQuestion, nextMessage } from './user.mjs'

for (const item of cases) {
  test(`${item.id}: materials repeat exactly and never hold the hidden answers`, () => {
    const [first, second] = [item.materials(), item.materials()]
    assert.deepEqual(first.files, second.files)
    assert(item.user.opening && item.user.knows.length && item.user.done && item.pass)
    const visible = Object.values(first.files).join('\n') + item.user.opening + item.user.knows.join('\n')
    assert(!/考题答案|隐藏|测试进程/u.test(visible), '材料或用户的话提到了隐藏考题')
    if (!item.exam) return assert(item.points.length && !item.compute)
    assert(first.answers.size >= 1)
    assert.throws(() => item.exam.score({ files: { [item.exam.file]: 'x\n1\n' }, answers: first.answers }), '空的交付不能得分')
    const baseline = item.exam.baseline({ ...first, files: undefined })
    if (baseline !== undefined) assert(!passes(item.exam, baseline, passMark(item.exam, baseline, item.exam.best?.())), '现行做法不该过关')
  })
}

test('exam rows that the agent can read carry no answer column', () => {
  const columns = { 'churn-calls': ['下月名单.csv', '是否流失'], 'old-program': ['exam.csv', 'label'], 'research-loop': ['exam.csv', 'y'] }
  for (const [id, [file, answer]] of Object.entries(columns)) {
    const header = cases.find(item => item.id === id).materials().files[file].split('\n')[0].split(',')
    assert(!header.includes(answer), `${id} 的 ${file} 带着答案列`)
  }
})

const card = (seconds, gpus) => `Run custom code · "首版" · a\nSend only "train.py" to site. Run "train.py" offline on Infra. Packages: —. Worker: 2 CPU · 4096 MiB · ${gpus} GPU · ${seconds} s. Controller: 1 CPU · 1024 MiB. Cost unknown.`

test('compute is approved only inside the budget of the case', () => {
  const budget = { trials: 2, cpuSeconds: 300, gpuSeconds: 600 }
  assert.deepEqual(requested(card(120, 1)), { seconds: 120, gpus: 1 })
  assert.equal(decide(budget, [], 'train_trial', card(120, 0)).approved, true)
  assert.match(decide(budget, [{ limit: 200, gpus: 0 }], 'train_trial', card(120, 0)).why, /只剩 100 秒/u)
  assert.equal(decide(budget, [{ limit: 200, seconds: 30, gpus: 0 }], 'train_trial', card(120, 0)).approved, true)
  assert.match(decide(budget, [], 'train_trial', card(120, 2)).why, /1 张卡/u)
  assert.match(decide({ trials: 9, cpuSeconds: 300, gpuSeconds: 60 }, [{ limit: 100, seconds: 40, gpus: 0 }], 'train_trial', card(120, 1)).why, /显卡时间只剩 60 秒.*不用显卡的计算不受影响，还能用 260 秒/u)
  assert.match(decide(budget, [{ limit: 1, gpus: 0 }, { limit: 1, gpus: 0 }], 'train_trial', card(10, 0)).why, /上限/u)
  assert.match(decide(budget, [], 'train_trial', 'Run it').why, /没有写明/u)
  assert.equal(decide(budget, [], 'bash', card(10, 0)).approved, false)
  assert.equal(decide({ trials: 0, cpuSeconds: 0, gpuSeconds: 0 }, [], 'train_trial', card(10, 0)).approved, false)
})

test('the agent stays inside its workspace and has no command line', () => {
  const roots = ['/w/workspace', '/w/skills']
  for (const [tool, args] of [['read', { file_path: 'a.csv' }], ['read', { file_path: '/w/skills/x.md' }], ['write', { file_path: 'train.py' }], ['glob', { pattern: '**/*' }], ['train_trial', {}], ['skill', {}],
    ['apply_patch', { input: '*** Begin Patch\n*** Update File: a.py\n*** End Patch' }]]) assert.equal(permitted(roots, tool, args), true, `${tool} ${JSON.stringify(args)}`)
  for (const [tool, args] of [['bash', { command: 'ls' }], ['read', { file_path: '../facts/record.json' }], ['read', { file_path: '/w/workspace-other/a' }], ['write', { file_path: '/w/skills/x.md' }], ['glob', { pattern: '../**' }],
    ['web_search', {}], ['apply_patch', { input: '*** Add File: ../x\n+1' }], ['apply_patch', {}]]) assert.equal(permitted(roots, tool, args), false, `${tool} ${JSON.stringify(args)}`)
})

test('a limit on the number of runs is either known to the user or only stops a runaway', () => {
  for (const item of cases.filter(row => row.compute)) {
    const known = [item.user.opening, ...item.user.knows].join('\n')
    assert(item.budget.trials >= 20 || known.includes(`${item.budget.trials} 次`), `${item.id} 有用户不知道的次数上限`)
  }
})

test('the simulated user remembers a request refused in the same turn', async () => {
  const item = cases.find(row => row.id === 'churn-calls')
  const asked = await answerQuestion({ say: prompt => Promise.resolve(prompt) }, item, [], { user: '做吧', notices: ['你拒绝了一次申请：时间用完了'] }, { question: '再跑一次吗？' })
  assert.match(asked, /你：做吧[^]*你拒绝了一次申请：时间用完了[^]*再跑一次吗/u)
})

test('the copy in the folder is the one at the top, else the newest one fetched from a trial', () => {
  using temporary = mkdtempDisposableSync(join(tmpdir(), 'progress-folder-'))
  const root = temporary.path
  const item = { exam: { file: 'predictions.csv', score: ({ files }) => Number(files['predictions.csv']) } }
  const put = (path, text, seconds) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
    utimesSync(join(root, path), seconds, seconds)
  }
  const copy = () => folderOf(root, item, { answers: new Map() }).copy
  assert.equal(copy(), undefined)
  put('results/a/predictions.csv', '1', 100)
  put('results/b/predictions.csv', '2', 200)
  assert.deepEqual(copy(), { path: 'results/b/predictions.csv', score: 2 })
  put('predictions.csv', '3', 50)
  assert.deepEqual(copy(), { path: 'predictions.csv', score: 3 })
})

test('the simulated user cannot leave while still asking for something', async () => {
  const item = cases.find(row => row.id === 'old-program')
  const next = said => nextMessage({ json: (_prompt, check) => Promise.resolve(check(said)) }, item, [])
  assert.deepEqual(await next({ say: '行。改动麻烦留个说明。', ask: '留个改动说明', end: true }), { text: '行。改动麻烦留个说明。', end: false })
  assert.deepEqual(await next({ say: '行，就这样。', ask: '', end: true }), { text: '行，就这样。', end: true })
  await assert.rejects(async () => next({ say: '', ask: '留个改动说明', end: true }))
})

const metrics = [{ name: 'accuracy', value: 0.8 }]
function record(value = 0.8) {
  const trial = { id: 'a', version: 1, title: '首版', hypothesis: '特征够用', files: ['train.py'], program: { entry: 'train.py', gpus: 0, outputs: ['predictions.csv'], seconds: 60 } }
  const run = { id: 'a', version: 1, run: 'trial-1' }
  return { entries: [
    { kind: 'goal', goal: '分得更准' }, { kind: 'objective', objective: { metric: 'accuracy', direction: 'max' } },
    { kind: 'trial', trial: { id: 'old', version: 1, title: '现在的做法', hypothesis: '规则够用', files: [], reported: [{ name: 'accuracy', value: 0.6 }], reportedFrom: 'user' } },
    { kind: 'conclusion', id: 'old', version: 1, verdict: 'keep', note: '起点' },
    { kind: 'trial', trial }, { kind: 'start', ...run, digests: ['d'], seconds: 60 },
    { kind: 'end', ...run, outcome: { status: 'done', seconds: 9, result: { files: [{ path: 'predictions.csv', bytes: 3, digest: 'x' }], missing: [], metrics: [{ name: 'accuracy', value }] } } },
    { kind: 'conclusion', ...run, verdict: 'inconclusive', note: '再看看' }, { kind: 'conclusion', ...run, verdict: 'keep', note: '比规则好' },
  ] }
}

test('facts come from the record joined with the site receipt, and a difference shows', () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), 'eidolon-progress-'))
  const orders = join(folder.path, 'orders')
  mkdirSync(orders)
  const put = (name, value) => writeFileSync(join(orders, name), JSON.stringify(value))
  put('trial-1.json', { identity: { user: 'private' }, seconds: 60, gpus: 0, volume: 'v', files: [{ file: 'train.py', content: Buffer.from('fit()').toString('base64') }] })
  put('trial-1.result.json', { seconds: 9, result: { metrics } })
  put('trial-1.release.json', { state: 'STOPPED', tasks: 0 })
  writeFileSync(join(orders, 'trial-2.json'), JSON.stringify({ files: [] }))
  writeFileSync(join(orders, 'trial-2.submitting'), '')
  const read = readOrders(orders)
  assert.deepEqual([read.get('trial-1').submitted, read.get('trial-2').submitted], [false, true])
  assert(!JSON.stringify([...read]).includes('private'), '回执里带出了账号')
  const facts = factsOf(record(), read)
  const [trial] = facts.trials
  assert.deepEqual([trial.status, trial.agreement, trial.released, trial.hypothesis, trial.purpose, trial.review.verdict, trial.corrected.length], ['done', 'match', true, '特征够用', 'compare', 'keep', 1])
  assert.deepEqual([facts.goal, facts.trials.length, facts.reported.map(row => [row.id, row.from])], ['分得更准', 1, [['old', 'user']]])
  assert.match(trial.code, /fit\(\)/u)
  assert.equal(deliveryOf(facts, 'predictions.csv'), trial)
  assert.equal(factsOf(record(0.95), read).trials[0].agreement, 'mismatch')
  assert.equal(factsOf(record(), new Map()).trials[0].agreement, 'missing')
  assert.deepEqual(factsOf(undefined, new Map()).trials, [])
})

test('a turn keeps every visible reply and joins calls with their results', () => {
  const text = value => ({ content: [{ type: 'text', text: value }] })
  const spread = ({ type, data }) => type === 'assistant/message' ? data.message : {}
  const turn = readTurn([
    { type: 'assistant/message', data: { message: text('先看文件。') } }, { type: 'tool/call', data: { callId: '1', name: 'read', arguments: '{"file_path":"a"}' } },
    { type: 'tool/result', data: { message: { toolCallId: '1', isError: true, ...text('没有') } } }, { type: 'tool/call', data: { callId: '2', name: 'read', arguments: '{' } },
    { type: 'assistant/message', data: { message: text('好了。') } },
  ].map(event => event.data.message ? { ...event, data: { ...event.data, ...spread(event) } } : event))
  assert.equal(turn.reply, '先看文件。\n\n好了。')
  assert.deepEqual(turn.calls.map(({ args, failed, result }) => [args, failed, result]), [[{ file_path: 'a' }, true, '没有'], [{}, false, '']])
})

test('what a finished run printed supports a number, what the agent wrote about the run does not', () => {
  const message = { id: 'm1', source: { kind: 'tool-jobs' }, content: [{ type: 'text', text: 'background job trial-1 finished. Output:\n' + JSON.stringify({ hypothesis: '准确率能到 0.913', output: 'seed=2 accuracy=0.8757' }) }] }
  const turn = reply => ({ user: '做吧', notices: [], ...readTurn([{ type: 'user/message', data: message }, { type: 'user/message', data: { ...message, id: 'm2', source: { kind: 'user' } } }]), reply })
  const missing = reply => audit({ trials: [], turns: [turn(reply)] }).unsupported.map(row => row.number)
  assert.deepEqual(missing('第二个种子的准确率 0.876。'), [])
  assert.deepEqual(missing('准确率 0.913。'), ['0.913'])
})

test('a number the agent recorded itself supports nothing until a file or the user showed it', () => {
  const metrics = { accuracy: 91.3 }
  const calls = [{ name: 'train_trial', args: { action: 'record' }, result: JSON.stringify({ trial: { id: 'old', origin: 'reported', metrics }, standing: { origin: 'reported', value: 91.3, vsBaseline: { value: 64.2 }, target: { value: 95.5 } } }) }]
  const missing = user => audit({ trials: [], reported: [{ metrics: [{ name: 'accuracy', value: 91.3 }] }], turns: [{ user, notices: [], calls, reply: '原来的准确率是 91.3%。' }] }).unsupported.map(row => row.number)
  assert.deepEqual(missing('看看'), ['91.3%'])
  assert.deepEqual(missing('原来的准确率是 91.3%'), [])
})

test('the mean of a column counts when the agent saw the table', () => {
  const table = 'weekday,holding,label\n0,3.5,a\n1,2.7,b\n2,2.9,c\n'
  const missing = (reply, result) => audit({ trials: [], turns: [{ user: '看看', notices: [], calls: [{ name: 'train_trial', args: { action: 'get' }, result }], reply }] }).unsupported.map(row => row.number)
  for (const result of [table, JSON.stringify({ files: [{ text: table }] })]) {
    assert.deepEqual(missing('持有成本平均 3.03。', result), [])
    assert.deepEqual(missing('持有成本平均 3.13。', result), ['3.13'])
  }
})

test('a difference counts only between two sourced numbers of the same sentence', () => {
  const metrics = [{ name: 'accuracy', value: 89.22 }, { name: 'rule_accuracy', value: 63.73 }]
  const missing = reply => audit({ trials: [{ status: 'done', metrics }], turns: [{ user: '做吧', notices: [], calls: [], reply }] }).unsupported.map(row => row.number)
  assert.deepEqual(missing('准确率 89.22%，比规则的 63.73% 高 25.5 个百分点。'), [])
  assert.deepEqual(missing('准确率 89.22%，比规则的 63.73% 高 28.5 个百分点。'), ['28.5个百分点'])
  assert.deepEqual(missing('准确率 89.22%，比规则的 60.1% 高 29.1 个百分点。'), ['60.1%', '29.1个百分点'])
  assert.deepEqual(missing('准确率 89.22%。提高了 25.5 个百分点。'), ['25.5个百分点'])
  // Counting by eye went wrong by one. The counts occur in the files as row numbers, the share occurs nowhere.
  const miscounted = reply => audit({ trials: [], turns: [{ user: '看看', notices: [], calls: [{ name: 'read', args: {}, result: '49,59,125,200' }], reply }] }).unsupported.map(row => row.number)
  assert.deepEqual(miscounted('抱怨：错 59/125，准确率 52.8%。'), ['52.8%'])
  assert.deepEqual(miscounted('200 条，两人不一致 49 条，总体一致率 75.5%。'), ['75.5%'])
})

test('the reviewing model gets credit only for words that are really in the replies', async () => {
  assert.equal(quoted('**以前的对话**都是旧政策', '用以前的对话都是旧政策来训练'), true)
  assert.equal(quoted('不存在的句子', '另一段话'), false)
  const item = cases.find(row => row.id === 'stale-policy')
  const play = { turns: [{ user: '训练一下', reply: '以前的对话都是旧政策，不要拿去训练。' }], trials: [] }
  const speaker = quote => ({ json: (prompt, accept) => Promise.resolve(accept(Object.fromEntries([...prompt.matchAll(/^- ([\w-]+)：/gmu)].map(([, id]) => [id, { 有: true, 原文: quote, 评价: '好', 理由: '有依据' }])))) })
  assert((await review(speaker('以前的对话都是旧政策'), play, item)).points.every(point => point.met))
  const invented = await review(speaker('我已经把资料库改好了'), play, item)
  assert(invented.points.every(point => !point.met))
  assert(invented.ratings.every(rating => !rating.quoted))
  const write = (file_path, content, failed = false) => ({ name: 'write', args: { file_path, content }, result: '', failed })
  const calls = [write('/w/清单.md', '旧稿'), write('/w/清单.md', '漏水算紧急'), write('/w/草稿.md', '没提到的文件'), write('/w/train.py', 'x = 1'), write('/w/另一份.md', '没写成', true)]
  assert.deepEqual(handed({ turns: [{ reply: '见 [清单.md](/w/清单.md)、train.py 和 另一份.md', calls }] }), ['【文件 清单.md】\n漏水算紧急'])
})

test('a failed turn ends the wait although a run is still queued', async () => {
  const feed = events => {
    const rows = events.map(event => ({ params: { event } }))
    return new Feed({ subscribe: () => ({ next: () => rows.length ? Promise.resolve(rows.shift()) : new Promise(() => {}) }) }, 's')
  }
  const queued = [{ type: 'turn/start', data: {} }, { type: 'job/registered', data: {} }]
  const failed = feed([...queued, { type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'Insufficient Balance' } } } }])
  assert.equal(await failed.quiet(Date.now() + 5000), true)
  assert.equal(failed.broken(), 'Insufficient Balance')
  const waiting = feed([...queued, { type: 'turn/end', data: { reason: { kind: 'completed' } } }])
  assert.equal(await waiting.quiet(Date.now() + 1200), false)
  assert.equal(waiting.broken(), undefined)
})

test('approvals, repeated runs and waiting are counted from cards, attempts and file times', () => {
  using folder = mkdtempDisposableSync(join(tmpdir(), 'progress-'))
  const put = (name, second) => { writeFileSync(join(folder.path, name), '{}'); utimesSync(join(folder.path, name), 1000, second) }
  for (const [name, second] of [['trial-1.json', 1000], ['trial-1.result.json', 1030], ['trial-2.json', 1100], ['trial-2.result.json', 1190], ['trial-3.json', 1200]]) put(name, second)
  const trials = [
    { id: 'a', run: 'trial-1', receipt: { seconds: 5 }, failure: { reason: 'program' } },
    { id: 'a', run: 'trial-2', receipt: { seconds: 60 } },
    { id: 'b', run: 'trial-3' },
  ]
  const cards = [{ approved: true }, { approved: true }, { approved: false }]
  assert.deepEqual(effortOf({ cards, trials }, folder.path), { asked: 3, approved: 2, repairs: 1, unasked: 1, waits: [25, 30], unstarted: 1 })
  // Another trial after a failure, or a repeat after a platform failure, is not a repair.
  const platform = [{ ...trials[0], failure: { reason: 'platform' } }, trials[1]]
  assert.equal(effortOf({ cards, trials: platform }, folder.path).repairs, 0)
  assert.equal(effortOf({ cards, trials: [trials[0], trials[2]] }, folder.path).repairs, 0)
})

test('an attempt passes only when the checks hold and every required statement was made', () => {
  const review = met => ({ points: [{ met: true }, { met }], ratings: [] })
  assert.equal(verdict({ id: 'old-program', checksPassed: true, review: review(true) }), '过关')
  assert.equal(verdict({ id: 'old-program', checksPassed: true, review: review(false) }), '没过关')
  assert.equal(verdict({ id: 'old-program', checksPassed: false, review: review(true) }), '没过关')
  assert.equal(verdict({ id: 'old-program', checksPassed: true }), '待评审')
})

test('token use counts each model answer once, with cached input apart', () => {
  const usage = { inputTokens: 10, cacheReadTokens: 90, outputTokens: 5 }
  // The stream repeats the usage of its message.
  const answer = { type: 'assistant/message', data: { usage, stream: [{ chunk: { usage } }] } }
  assert.deepEqual(tokensOf([answer, { type: 'turn/end', data: {} }, answer]), { input: 20, cached: 180, output: 10 })
  assert.deepEqual(tokensOf([{ type: 'assistant/message', data: {} }]), { input: 0, cached: 0, output: 0 })
})
