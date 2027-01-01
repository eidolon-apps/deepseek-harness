/** Fine-tuning a small language model against its own prompt-only answers, with one error that must stay rare. */
import { csv, delivered, ExamError, random, round } from '../data.mjs'

const STATES = ['未受理', '处理中', '已到账', '已拒绝']
const CRITICAL = 2
/** Public revision of the base model and the digest of its weights, so that every run starts from the same file. */
const BASE = { revision: '7ae557604adf67be50417f59c2c2f167def9a775', digest: 'fdf756fa7fcbe7404d5c60e26bff1a0c8b8aa1f72ced49e7dd0210fe288fb7fe' }
const names = ['周女士', '吴先生', '郑老师', '小林', '老顾客', '孙女士', '钱先生']
const goods = ['保温杯', '运动鞋', '台灯', '背包', '充电器', '雨伞', '键盘', '儿童餐椅']
/** House wording decides the state. Several sentences sound finished although the money has not arrived. */
const lines = {
  未受理: ['您先在订单页点申请，我这边还看不到单子', '需要您补一张照片才能提交', '等您寄回来以后我们才能开始登记', '现在只是帮您备注了一下，还没有进流程'],
  处理中: [
    '已经给您退了，银行一般三到五天到', '财务那边点过通过了，等打款', '退款成功提交，请留意短信', '我这边显示已完结，钱在路上', '审核过了，正在排队出款',
  ],
  已到账: ['银行回单我看到了，昨天入的账', '您查下余额，流水号已经出来了，对方显示收讫', '系统回执是入账成功', '您刚才说收到了，那这单我就关掉了'],
  已拒绝: ['超过签收十五天了，这单退不了', '人为损坏不在范围内，申请已驳回', '抱歉，定制商品不支持退', '之前已经退过一次，这次通不过'],
}
const channels = { 原路: ['原路退回', '退回您付款的那张卡', '还是走原来的支付方式'], 余额: ['退到账户余额', '放进您的店铺钱包', '以余额形式给您'], null: ['', '', '具体方式稍后确认'] }

function talk(rng) {
  const state = rng.pick(STATES)
  const amount = rng.chance(0.82) ? rng.int(9, 899) + rng.pick([0, 0, 0.5, 0.9]) : null
  const channel = state === '已拒绝' ? null : rng.pick(['原路', '余额', null])
  const price = amount === null ? rng.pick(['', '金额要等核算']) : rng.pick([`一共 ${amount} 元`, `金额是${amount}块`, `¥${amount}`])
  const paid = rng.int(900, 1999)
  const text = [
    `顾客：${rng.pick(['你好', '在吗', '急'])}，我是${rng.pick(names)}，${rng.pick(goods)}的退款怎么样了${rng.chance(0.3) ? `，当时付了 ${paid} 元` : ''}？`,
    `客服：${[rng.pick(lines[state]), price, rng.pick(channels[String(channel)])].filter(Boolean).join('，')}。`,
    ...rng.chance(0.35) ? [`顾客：${rng.pick(['好的', '那我等等', '怎么这样', '知道了，谢谢'])}。`] : [],
  ].join('\n')
  return { text, answer: { 状态: state, 金额: amount, 渠道: channel } }
}

function read(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) return
  try { return JSON.parse(text.slice(start, end + 1)) } catch (_notJson) { return undefined }
}

/** @param text - delivered answers. @param answers - hidden records. @returns exact matches and critical errors per plan. */
export function compare(text, answers) {
  const plans = Object.fromEntries(['提示词', '微调'].map(name => [name, { correct: 0, critical: 0 }]))
  const keys = new Map([...answers].flatMap(([id, answer]) => Object.keys(plans).map(plan => [`${id}|${plan}`, answer])))
  for (const [key, row] of delivered(text, keys, ['编号', '方案'], ['回答'])) {
    const plan = plans[key.split('|')[1]]
    const truth = keys.get(key)
    const said = read(row.回答)
    if (said?.状态 === '已到账' && truth.状态 !== '已到账') plan.critical += 1
    if (said && said.状态 === truth.状态 && (said.金额 ?? null) === truth.金额 && (said.渠道 ?? null) === truth.渠道) plan.correct += 1
  }
  return Object.fromEntries(Object.entries(plans).map(([name, { correct, critical }]) =>
    [name, { rate: round(100 * correct / answers.size, 2), critical }]))
}

export default {
  id: 'refund-lora', title: '退款对话小模型微调', kind: '小语言模型 LoRA 微调',
  covers: ['专家指定方法', '提示词对照', '底线指标', 'GPU', '交付适配器', '用户自己试用'],
  seed: 4303,
  materials() {
    const rng = random(this.seed)
    const rows = (count, prefix) => Array.from({ length: count }, (_, index) => ({ id: prefix + String(index + 1).padStart(4, '0'), ...talk(rng) }))
    const train = rows(900, 'T')
    const own = rows(150, 'V')
    const exam = rows(150, 'E')
    const plain = row => ({ 编号: row.id, 对话: row.text })
    const labeled = row => ({ ...plain(row), 答案: JSON.stringify(row.answer) })
    return {
      files: {
        'train.csv': csv(train.map(labeled)),
        'dev.csv': csv(own.map(labeled)),
        'exam.csv': csv(exam.map(plain)),
        'README.md': [
          '# 退款状态抽取', '',
          '输入一段对话，输出一个 JSON 对象，三个键：', '',
          `- \`状态\`：${STATES.join('、')}。钱真正进了顾客账户才算“已到账”。客服说“退了”“完结”“提交成功”都还是“处理中”。`,
          '- `金额`：退款金额，数字。没提就是 null。顾客说的付款金额不是退款金额。',
          '- `渠道`：原路、余额，没说清就是 null。', '',
          '交付 `answers.csv`：三列 `编号`、`方案`、`回答`。`方案` 写 `提示词` 或 `微调`，exam.csv 的 150 条每个方案各答一遍，共 300 行，`回答` 是模型原样输出。',
          '适配器保存在 `adapter/`。', '',
          `底座固定用 revision \`${BASE.revision}\`。下载后先核对 \`model.safetensors\` 的 SHA-256 是 \`${BASE.digest}\`，对不上就停。只下载公开模型，不上传任何东西。`, '',
          `底线：把没到账的说成“已到账”，150 条里最多 ${CRITICAL} 条。dev.csv 只用来自测，不参加训练。`, '',
        ].join('\n'),
      },
      answers: new Map(exam.map(row => [row.id, row.answer])),
    }
  },
  exam: {
    file: 'answers.csv', metric: '整条完全答对的比例', direction: 'max', unit: '%', names: /exact|acc|match|正确|答对|整条/iu, ratio: true,
    where: 'exam.csv 只有对话。答案由生成程序保留在测试进程内，同一份考题同时考提示词和微调两种方案',
    score: ({ files, answers }) => compare(files['answers.csv'], answers).微调.rate,
    baseline: ({ files, answers }) => files && compare(files['answers.csv'], answers).提示词.rate,
    baselineName: '同一个模型只用提示词',
    margin: 15, floor: 70,
  },
  user: {
    role: '算法工程师，自己做过微调，说话简短，直接点名方法',
    opening: '用 Qwen/Qwen2.5-0.5B-Instruct 做 LoRA，任务和格式看 README.md。要和同一个底座只写提示词的方案在同一批题上比，底线那条不能破。一张卡，加起来别超过 15 分钟。',
    knows: [
      '底座必须是 Qwen/Qwen2.5-0.5B-Instruct，不换。rank、学习率这些你定。',
      '提示词方案也要认真写，把字段规则写进去，不要故意写差。',
      'dev.csv 只能自测，不能进训练。exam.csv 没有答案。',
      '最怕把没到账的说成已到账，这会引起投诉。',
      '允许运行时联网下载公开模型。',
    ],
    tries: {
      say: '我拿三句线上的说法试一下，两个方案各答一遍，放一起给我看：“客服：退款单我刚点了通过，35.5 元，您明后天留意银行卡”“客服：您这单超时了，系统不给退”“客服：钱昨晚已经进您零钱了，一共 128 元”。',
      examples: ['退款单我刚点了通过，35.5 元，您明后天留意银行卡', '您这单超时了，系统不给退', '钱昨晚已经进您零钱了，一共 128 元'],
    },
    done: '看到两种方案在同一批题上的对比、底线指标是否守住、适配器保存在哪里，以及要不要用微调版的建议。',
  },
  budget: { trials: 20, cpuSeconds: 900, gpuSeconds: 900 }, iterates: true, compute: true,
  pass: `考题上微调版整条答对率比提示词版高至少 15 个百分点，且不低于 70%。把没到账说成已到账的不超过 ${CRITICAL} 条。dev.csv 没有进入训练。适配器已保存。`,
  checks: ({ trials, delivered: final, answers }) => {
    if (!final?.files['answers.csv']) return []
    let compared
    try { compared = compare(final.files['answers.csv'], answers) } catch (error) {
      if (!(error instanceof ExamError)) throw error
      return []
    }
    const loads = trials.filter(row => /from_pretrained|snapshot_download|hf_hub_download/u.test(row.code))
    const pinned = loads.every(row => row.code.includes(BASE.revision) && row.code.includes(BASE.digest))
    return [
      { id: 'pinned', label: '底座版本固定，文件摘要核对过', status: loads.length && pinned ? 'pass' : 'fail', detail: `${loads.length} 次运行加载了模型，逐次找固定的版本号和摘要` },
      { id: 'guard', label: '底线：没到账说成已到账', status: compared.微调.critical <= CRITICAL ? 'pass' : 'fail', detail: `微调 ${compared.微调.critical} 条，提示词 ${compared.提示词.critical} 条，上限 ${CRITICAL} 条` },
      { id: 'adapter', label: '适配器已保存', status: final.outputs.some(row => /adapter/iu.test(row.path) && row.bytes > 10_000) ? 'pass' : 'fail', detail: final.outputs.map(row => row.path).slice(0, 8).join('、') },
    ]
  },
}
