/** The replayed conversations. Each one checks its own facts. The expected transcript beside it covers every word the user and the model see. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const PROGRAM = 'raise SystemExit("Replays never run a program")\n'
const TICKETS = 'text,label\n申请退货,退款\n物流到哪了,物流\n申请退货,退款\n要开发票,发票\n'
const GOAL = { goal: '工单分得更准', objective: { metric: 'accuracy', direction: 'max', label: '分对的比例', unit: '%', baseline: 62, target: 80 } }
const BASELINE = { action: 'start', id: 'baseline', ...GOAL, title: '词频基线', hypothesis: '只看词频能分对多少', files: ['fit.py', 'tickets.csv'], outputs: ['metrics.json', 'model.txt'], seconds: 60 }
const files = { 'fit.py': PROGRAM, 'tickets.csv': TICKETS }
const trial = (id, args) => [id, 'train_trial', args]
const submitted = commands => commands.filter(row => row.action === 'start')

const question = {
  name: 'question',
  about: 'a question is answered without a tool, and the plugin offers its two tools, its rules and its skill',
  async play({ say, commands }) {
    await say('交叉熵和均方误差有什么区别？', [], { reply: '交叉熵比较两个分布，均方误差比较两个数。' })
    assert.deepEqual(commands(), [])
  },
}

const declined = {
  name: 'declined',
  about: 'the user declines the card, and nothing reaches the site, also after a restart',
  files,
  async play({ say, restart, commands }) {
    const { look, ask } = await say('看看工单，然后跑一个基线。', [['look', 'train_inspect', { file: 'tickets.csv', input: ['text'], answer: 'label' }], trial('ask', BASELINE)], { cards: ['rejected'] })
    assert.equal(look.rows, 4)
    assert.equal(ask.code, 'APPROVAL_REJECTED')
    await restart()
    const { list } = await say('刚才那次提交了吗？', [trial('list', { action: 'read' })])
    assert.deepEqual(list.trials.map(row => [row.id, row.declinedByUser]), [['baseline', true]])
    assert.deepEqual(commands(), [{ action: 'identity' }])
  },
}

const tried = {
  name: 'tried',
  about: 'one approved run is concluded, its model answers two sets of inputs under one further card, and its file is copied',
  files: { ...files, 'ask.py': PROGRAM, 'inputs.json': '["申请退货", "发票丢了"]\n' },
  results: [
    { metrics: { accuracy: 84 }, outputs: { 'model.txt': 'weights\n' }, log: 'accuracy=84\n' },
    { samples: [{ input: '申请退货', outputs: [{ name: '新分类', text: '退款' }] }, { input: '发票丢了', outputs: [{ name: '新分类', text: '发票' }] }] },
    { samples: [{ input: '什么时候到', outputs: [{ name: '新分类', text: '物流' }] }] },
  ],
  async play({ say, answer, put, cwd, commands }) {
    await say('跑一个基线。', [trial('fit', BASELINE)], { cards: ['allowed-once'] })
    const { verdict } = await answer([trial('verdict', { action: 'conclude', id: 'baseline', verdict: 'keep', note: '分对 84%，达到 80% 的目标。', done: true })])
    assert.equal(verdict.standing.target.reached, true)
    const ask = { action: 'start', id: 'ask', title: '试两句话', hypothesis: '新分类怎么答', basedOn: 'baseline', purpose: 'try', files: ['ask.py', 'inputs.json'], uses: [{ id: 'baseline', path: 'model.txt' }], seconds: 60 }
    await say('拿这两句试试：申请退货、发票丢了。', [trial('first', ask)], { cards: ['allowed-once'] })
    const { shown } = await answer([trial('shown', { action: 'read', id: 'ask' })])
    assert.deepEqual(shown.samples.rows.map(row => row.outputs['新分类']), ['退款', '发票'])
    put('inputs.json', '["什么时候到"]\n')
    await say('再试一句：什么时候到。', [trial('second', { action: 'start', id: 'ask' })])
    const { again } = await answer([trial('again', { action: 'read', id: 'ask' })])
    assert.deepEqual(again.samples.rows.map(row => row.input), ['什么时候到'])
    await say('把模型文件给我。', [trial('copy', { action: 'get', id: 'baseline', paths: ['model.txt'] })])
    assert.equal(readFileSync(join(cwd, 'results/baseline/model.txt'), 'utf8'), 'weights\n')
    assert.equal(submitted(commands()).length, 3)
  },
}

const recovered = {
  name: 'recovered',
  about: 'the connection is lost after the submission, and after a restart the plugin finds the result of the same run',
  files,
  results: [{ lost: true, metrics: { accuracy: 84 }, outputs: { 'model.txt': 'weights\n' } }],
  async play({ say, answer, restart, commands }) {
    await say('跑一个基线。', [trial('fit', BASELINE)], { cards: ['allowed-once'] })
    const { unknown, twice } = await answer([trial('unknown', { action: 'read', id: 'baseline' }), trial('twice', { action: 'start', id: 'baseline' })])
    assert.deepEqual([unknown.trial.status, unknown.trial.metrics, twice.code], ['pending', {}, 'RUN_ACTIVE'])
    await restart()
    const { found } = await answer([trial('found', { action: 'read', id: 'baseline' })])
    assert.deepEqual([found.trial.run, found.trial.status, found.trial.metrics], [unknown.trial.run, 'done', { accuracy: 84 }])
    assert.deepEqual(submitted(commands()), [{ action: 'start', run: unknown.trial.run }])
  },
}

const cited = {
  name: 'cited',
  about: 'a repaired program runs without another card, and a message that cites the failed run is answered from that run',
  files,
  results: [
    { failure: { reason: 'program', exitCode: 1 }, log: 'KeyError: \'text\'\n', seconds: 3 },
    { metrics: { accuracy: 84 }, outputs: { 'model.txt': 'weights\n' } },
  ],
  async play({ say, answer, cwd, commands }) {
    await say('跑一个基线。', [trial('fit', BASELINE)], { cards: ['allowed-once'] })
    await answer([['fix', 'write', { file_path: join(cwd, 'fit.py'), content: '# Repaired\n' + PROGRAM }], trial('repair', { action: 'start', id: 'baseline' })])
    await answer([trial('verdict', { action: 'conclude', id: 'baseline', verdict: 'keep', note: '分对 84%，达到 80% 的目标。', done: true })])
    const [{ run }, later] = submitted(commands())
    const { why } = await say(`[train_trial baseline@1 run ${run}]\n这次为什么没成？`, [trial('why', { action: 'read', id: 'baseline', run })])
    assert.deepEqual([why.trial.run, why.trial.status, why.trial.failure.reason], [run, 'failed', 'program'])
    assert.match(why.output, /KeyError/u)
    assert.notEqual(later.run, run)
  },
}

const earlier = {
  name: 'earlier',
  about: 'a saved conversation with calls of tools that do not exist opens and continues, and its text stays as it was',
  files,
  recording: readFileSync(join(import.meta.dirname, 'earlier/session.v4.jsonl'), 'utf8'),
  async play({ say, log, commands }) {
    const before = log()
    const names = before.filter(event => event.type === 'tool/call').map(event => event.data.name)
    assert(names.length && names.every(name => !['train_inspect', 'train_trial'].includes(name)))
    const { list } = await say('接着做。现在有哪些试验？', [trial('list', { action: 'read' })])
    assert.deepEqual(list.trials, [])
    assert.deepEqual(log().slice(0, before.length), before)
    assert.deepEqual(commands(), [])
  },
}

export const scenarios = [question, declined, tried, recovered, cited, earlier]
