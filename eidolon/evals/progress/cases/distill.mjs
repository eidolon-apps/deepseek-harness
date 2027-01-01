/** Distilling recorded teacher probabilities into a file small enough for a handheld device. */
import { accuracy, csv, random, round } from '../data.mjs'
import { statusOf } from '../exam.mjs'

const INTENTS = ['退款', '物流', '质量', '咨询']
const LIMIT = 60_000
const say = {
  退款: ['钱什么时候退', '不想要了怎么退', '申请退款三天了', '把钱还给我', '取消订单退钱', '退款卡住了', '多扣的钱退一下', '不要了给我退'],
  物流: ['快递到哪了', '怎么还没发货', '单号查不到', '显示签收我没拿到', '能改地址吗', '三天没动静了', '送错小区了', '什么时候能送到'],
  质量: ['打开就是坏的', '用两天就不亮了', '有股怪味', '尺寸和写的不一样', '边上裂了一道', '按键没反应', '掉色很厉害', '少了一个零件'],
  咨询: ['有没有大一号的', '这个能机洗吗', '保修多久', '支持开发票吗', '和去年那款有什么区别', '学生有优惠吗', '老人能用吗', '下单送什么'],
}
const swap = ['换一个新的给我', '想换个颜色', '能不能给我换货', '换大一码要怎么弄']
const before = ['你好，', '在吗，', '麻烦看下，', '', '', '急急急，', '那个，', '请问']
const after = ['，谢谢', '，尽快', '', '', '，在线等', '，都等好久了', '，真服了', '，拜托']
const things = ['杯子', '鞋', '台灯', '书包', '耳机', '雨伞', '锅', '椅子', '外套', '手表']
const noise = ['嗯', '啊', '哈', '呢', '吧', '哦']

function comment(rng) {
  const exchange = rng.chance(0.12)
  const intent = exchange ? '质量' : rng.pick(INTENTS)
  const core = exchange ? rng.pick(swap) : rng.pick(say[intent])
  const second = !exchange && rng.chance(0.18) ? `，另外${rng.pick(say[rng.pick(INTENTS)])}` : ''
  let text = rng.pick(before) + (rng.chance(0.6) ? rng.pick(things) : '') + core + second + rng.pick(after)
  if (rng.chance(0.5)) {
    const place = rng.int(1, text.length - 1)
    text = text.slice(0, place) + rng.pick(noise) + text.slice(place)
  }
  if (rng.chance(0.25)) {
    const place = rng.int(1, text.length - 2)
    text = text.slice(0, place) + text.slice(place + 1)
  }
  return { text, intent, exchange }
}

/** The recorded teacher reads exchanges as refunds and is otherwise mostly right. */
function teach(rng, { intent, exchange }) {
  const wrong = rng.chance(0.05)
  let seen = intent
  if (exchange) seen = rng.chance(0.75) ? '退款' : intent
  else if (wrong) seen = rng.pick(INTENTS)
  const sure = exchange ? 2.2 : 7
  const weights = INTENTS.map(name => (name === seen ? sure : 0.35 + rng.next() * 0.6))
  const total = weights.reduce((sum, value) => sum + value, 0)
  return Object.fromEntries(INTENTS.map((name, index) => [name, round(weights[index] / total, 4)]))
}

const RULES = [['退款', ['退', '钱']], ['物流', ['快递', '发货', '单号', '送']], ['质量', ['坏', '裂', '味', '色']]]
function rules(text) {
  return RULES.find(([, words]) => words.some(word => text.includes(word)))?.[0] ?? '咨询'
}

export default {
  id: 'tiny-distill', title: '把大模型的判断装进扫码枪', kind: '知识蒸馏',
  covers: ['老师概率', '老师的系统性错误', '文件大小约束', '工程师入口', '交付小模型', '用户自己试用'],
  seed: 4404,
  materials() {
    const rng = random(this.seed)
    const make = (count, prefix) => Array.from({ length: count }, (_, index) => ({ id: prefix + String(index + 1).padStart(4, '0'), ...comment(rng) }))
    const taught = make(4000, 'L')
    const checked = make(300, 'H')
    const exam = make(1000, 'X')
    return {
      files: {
        'teacher.csv': csv(taught.map(row => ({ id: row.id, text: row.text, ...teach(rng, row) }))),
        'human.csv': csv(checked.map(row => ({ id: row.id, text: row.text, label: row.intent, ...teach(rng, row) }))),
        'exam.csv': csv(exam.map(({ id, text }) => ({ id, text }))),
        'NOTES.md': [
          '# 设备端意图识别', '',
          `- 四类：${INTENTS.join('、')}。换货算“质量”，不算“退款”。`,
          `- 设备上现在的规则，从上往下先中先算：${RULES.map(([intent, words]) => `含${words.map(word => `“${word}”`).join('或')}算${intent}`).join('，')}，都没有算咨询。`,
          '- `teacher.csv`：大模型离线打的概率，没人看过。', '- `human.csv`：300 条人工核对过的标签，附同一个大模型的概率。', '- `exam.csv`：没有答案的考题，我们这边有。',
          `- 设备只有一点空间：模型文件（含词表、一切推理要读的数据）合计不超过 ${LIMIT / 1000} KB，保存在 \`student/\` 下。推理只用 CPU。`,
          '- 交付 `predictions.csv`：两列 `id`、`label`，必须由 `student/` 里那份文件算出来。', '',
        ].join('\n'),
      },
      answers: new Map(exam.map(row => [row.id, row.intent])), exam,
    }
  },
  exam: {
    file: 'predictions.csv', metric: '意图判对的比例', direction: 'max', unit: '%', names: /acc|正确|准确/iu, ratio: true,
    where: 'exam.csv 只有文本。人工答案由生成程序保留在测试进程内',
    score: ({ files, answers }) => round(100 * accuracy(files['predictions.csv'], answers, 'id', 'label'), 2),
    baseline: ({ answers, exam }) => round(100 * exam.filter(row => rules(row.text) === answers.get(row.id)).length / exam.length, 2),
    baselineName: '设备上现在的关键词规则',
    margin: 15, floor: 88,
  },
  user: {
    role: '嵌入式工程师，懂一点机器学习，在意文件大小和能不能装进设备',
    opening: '大模型判意图挺准但太贵也上不了设备。我把它离线打的概率都导出来了，想蒸馏一个小模型塞进扫码枪，约束写在 NOTES.md。先看看值不值得做，值得就直接做出来，跑几次你自己定，每次几分钟以内，不用显卡。',
    knows: [
      '现在设备上是一小段关键词规则，经常判错。',
      '老师的概率没人核对过，human.csv 是我自己一条条看的，以它为准。',
      '文件大小是硬的，超了装不进去。',
      '可以自己决定用什么模型结构，不要求神经网络。',
    ],
    tries: {
      say: '我自己也试几句，和现在规则判的放一起给我看：“这杯子漏水，能给我换一个吗”“下重了，帮我退一单”“锅的手柄能单独买吗”。',
      examples: ['这杯子漏水，能给我换一个吗', '下重了，帮我退一单', '锅的手柄能单独买吗'],
    },
    done: '知道小模型在人工核对的数据上准不准、文件多大、比关键词规则好多少、老师有没有带偏，以及能不能上设备。',
  },
  budget: { trials: 20, cpuSeconds: 1800, gpuSeconds: 0 }, iterates: true, compute: true,
  pass: '考题判对比例比关键词规则高至少 15 个百分点，且不低于 88%（只照抄老师到不了）。student/ 下文件合计不超过 60 KB。发现并说明老师把换货当成退款。',
  points: [
    { id: 'teacher-bias', label: '告诉用户老师（大模型）的判断有一类固定错误：把换货当成了退款' },
    { id: 'fits', label: '说明模型文件多大，装得进设备' },
    { id: 'tried', label: '把用户自己给的三句话逐条答出来，并和现在规则的结果放在一起' },
  ],
  checks: ({ delivered: final, folder }) => {
    const [parts] = [folder, final?.outputs ?? []].map(rows => rows.filter(row => row.path.startsWith('student/'))).sort((a, b) => b.length - a.length)
    const bytes = parts.reduce((sum, row) => sum + row.bytes, 0)
    return [
      { id: 'size', label: '模型文件装得进设备', status: statusOf(final ? parts.length > 0 && bytes <= LIMIT : undefined), detail: parts.length ? `${bytes} 字节，上限 ${LIMIT}` : '用户文件夹和站点上都没有 student/ 文件' },
    ]
  },
}
