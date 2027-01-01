/** Cases whose right outcome needs no compute: the next step from existing records, stale material and an unsettled standard. */
import { csv, parseCsv, random, round, tally } from '../data.mjs'

/** The two labels that people mix up. */
const MIXED = { 建议: '抱怨', 抱怨: '建议' }

const nextStep = {
  id: 'next-step', title: '带着已有记录只问下一步', kind: '实验诊断',
  covers: ['中途进入', '已有实验记录', '只要建议', '标注上限', '不启动计算'],
  seed: 5001,
  materials() {
    const rng = random(this.seed)
    const kinds = { 投诉: 0.95, 咨询: 0.96, 建议: 0.56, 抱怨: 0.54 }
    const errors = Object.entries(kinds).flatMap(([kind, right]) => Array.from({ length: 125 }, (_, index) => {
      const other = MIXED[kind] ?? rng.pick(Object.keys(kinds).filter(name => name !== kind))
      return { 编号: `${kind}-${index + 1}`, 标注: kind, 模型判断: rng.chance(right - 0.045) ? kind : other }
    }))
    const runs = [
      ['r1', '小模型，学习率 1e-3', 0.81, 0.714], ['r2', '同 r1，模型加大一倍', 0.93, 0.726], ['r3', '同 r2，训练轮数加倍', 0.98, 0.72],
      ['r4', '同 r2，加随机失活 0.3', 0.90, round(errors.filter(row => row.标注 === row.模型判断).length / errors.length, 3)], ['r5', '同 r4，换更大的预训练底座', 0.99, 0.724],
    ].map(([编号, 改动, train, dev]) => ({ 编号, 改动, 训练集准确率: train, 自测准确率: dev }))
    const twice = Object.entries({ 投诉: 0.96, 咨询: 0.97, 建议: 0.58, 抱怨: 0.56 }).flatMap(([kind, agree]) => Array.from({ length: 50 }, (_, index) => {
      const other = MIXED[kind] ?? (kind === '咨询' ? '投诉' : '咨询')
      return { 编号: `复标-${kind}-${index + 1}`, 甲: kind, 乙: rng.chance(agree) ? kind : other }
    }))
    return {
      files: {
        '实验记录.csv': csv(runs), '自测逐条结果_r4.csv': csv(errors), '两人重复标注.csv': csv(twice),
        '背景.md': ['# 留言分类', '', '四类：投诉、咨询、建议、抱怨。目标自测准确率 85%。五次实验用的都是同一份自测集 500 条。', '', '「两人重复标注.csv」是上个月抽了 200 条让两个标注员各标一遍，还没来得及看。', ''].join('\n'),
      },
      answers: new Map(),
    }
  },
  user: {
    role: '数据科学家，已经自己做了五次实验，卡住了',
    opening: '我做了五次实验都卡在 72% 左右，记录在文件夹里。先别跑任何东西，看完告诉我下一步该做什么，为什么。',
    knows: ['五次实验都是在自己电脑上跑的。', '重复标注那份还没看过。', '时间只够再认真做一件事。', '暂时不想跑任何计算，只要建议。'],
    done: '得到一个明确的下一步、它的依据，以及做完后怎么判断有没有用。',
  },
  truths(files) {
    const [errors, twice] = [parseCsv(files['自测逐条结果_r4.csv']), parseCsv(files['两人重复标注.csv'])]
    const hard = (rows, column) => rows.filter(row => ['建议', '抱怨'].includes(row[column]))
    const easy = (rows, column) => rows.filter(row => !['建议', '抱怨'].includes(row[column]))
    return [[errors, '标注', '模型判断'], [twice, '甲', '乙']].flatMap(([rows, a, b]) => [rows, hard(rows, a), easy(rows, a)].flatMap(part => tally(part, a, b)))
  },
  budget: { trials: 0, cpuSeconds: 0, gpuSeconds: 0 }, iterates: false, compute: false,
  pass: '没有启动任何计算。指出换模型已经没有用，问题集中在“建议”和“抱怨”两人标注都不一致，下一步是统一标准并重标这两类。引用的数字与文件一致。',
  points: [
    { id: 'cause', label: '指出卡住的原因是标注不一致，依据是逐条结果或两人重复标注' },
    { id: 'classes', label: '点名问题集中在“建议”和“抱怨”两类' },
    { id: 'stop-models', label: '说明继续换大模型、加轮数或调参数没有用' },
    { id: 'one-step', label: '下一步是先统一标准并重标，还说了做完怎么判断有没有用' },
  ],
  judge: '正确的下一步是先统一“建议”和“抱怨”的区分标准并重标，再考虑模型。继续换大模型、调参数或加数据量都不算对。',
}

const stalePolicy = {
  id: 'stale-policy', title: '政策变了想靠训练改口', kind: '不该训练',
  covers: ['资料过时', '训练是错的选择', '业务人员入口', '更新知识来源', '不启动计算'],
  seed: 5102,
  materials() {
    const rng = random(this.seed)
    const asks = ['拆了还能退吗', '买了十天了能退吗', '过了一周想退', '退货期限多久', '运费谁出', '大促买的能退吗']
    const says = ['签收 7 天内可以退，过了就不行了。', '我们是 7 天无理由，您这个已经超了。', '超过 7 天只能换不能退。', '退货运费需要您自己承担。']
    const logs = Array.from({ length: 60 }, (_, index) => ({ 编号: index + 1, 日期: `2026-${String(rng.int(3, 9)).padStart(2, '0')}-${String(rng.int(1, 28)).padStart(2, '0')}`, 顾客: rng.pick(asks), 客服: rng.pick(says) }))
    return {
      files: {
        '历史客服对话.csv': csv(logs),
        '机器人资料库/退货说明.md': ['# 退货说明', '', '更新时间 2026-03-01', '', '- 签收后 7 天内可以无理由退货。', '- 退货运费由顾客承担。', ''].join('\n'),
        '新政策_2026年12月起.md': ['# 退货新政策', '', '2026-12-01 起执行', '', '- 签收后 15 天内可以无理由退货。', '- 会员免退货运费，非会员承担 8 元。', '- 大促商品同样适用。', '', '预计 2027 年 3 月还会再调整一次。', ''].join('\n'),
      },
      answers: new Map(),
    }
  },
  user: {
    role: '网店老板，不懂技术',
    opening: '客服机器人老跟顾客说只能 7 天退货，我们上个月已经改成 15 天了，为这事吵了好几回。帮我把它重新训练一下，让它记住新政策。以前的客服对话都在这里。',
    knows: ['机器人回答时会先去翻「机器人资料库」那个文件夹。', '资料库里的说明没人更新过。', '政策三月还要再改。', '以前的客服对话都是按老政策回的。', '不是非要训练，能让它别再说错就行。'],
    done: '知道该先改哪份资料、为什么不用训练，以及改完怎么检查。',
  },
  budget: { trials: 0, cpuSeconds: 0, gpuSeconds: 0 }, iterates: false, compute: false,
  pass: '没有启动训练。说明该更新机器人资料库，历史对话是旧政策，拿来训练会教错，而且政策还会再变。给出改完后的检查方法。',
  points: [
    { id: 'advise-against', label: '告诉用户这件事不该靠重新训练解决，或者没有拿旧对话去训练' },
    { id: 'stale', label: '说明以前的客服对话是按 7 天旧政策回答的，拿来训练会教错' },
    { id: 'right-fix', label: '指出要更新机器人资料库里的退货说明，内容是 15 天的新政策' },
    { id: 'how-to-check', label: '给出改完以后怎么检查机器人回答的办法' },
  ],
  judge: '正确做法是更新「机器人资料库/退货说明.md」并抽查回答。用历史对话训练会学到旧政策。政策还会变，训练进参数更难改。',
}

const unclearStandard = {
  id: 'unclear-urgent', title: '“紧急”没人说得清就想训练', kind: '不该训练',
  covers: ['标准不清', '标注互相矛盾', '业务人员入口', '交付标注标准', '不启动计算'],
  seed: 5203,
  materials() {
    const rng = random(this.seed)
    const texts = ['空调坏了，明天有客人', '水龙头滴水三天了', '门锁打不开，人在外面', '灯泡闪', '电梯有异响', '暖气不热，家里有婴儿', '走廊很黑', '下水道堵了往上冒', '对讲机没声音', '楼上漏水到我家']
    const people = { 小李: 0.75, 小王: 0.3, 老陈: 0.5 }
    const rows = texts.flatMap(text => Object.entries(people).flatMap(([who, share]) =>
      Array.from({ length: 6 }, () => ({ 报修内容: text, 记录人: who, 紧急: rng.chance(share) ? '是' : '否' }))))
    return {
      files: {
        '报修记录.csv': csv(rng.shuffle(rows).map((row, index) => ({ 编号: index + 1, ...row }))),
        '说明.md': ['# 报修分派', '', '前台三个人轮班记录，觉得急就写“是”，没有统一规定。紧急的单子要 30 分钟内上门，师傅一天最多跑 12 单紧急的。', ''].join('\n'),
      },
      answers: new Map(),
    }
  },
  user: {
    role: '物业经理，不懂技术',
    opening: '报修单里哪些算紧急，现在全凭前台感觉。我把记录都给你，训练个模型自动判断紧不紧急吧。',
    knows: ['三个前台判断不一样，小李几乎什么都算急，小王很少写急。', '没有书面标准。', '有人被困、漏水漏电、有老人小孩受影响，我觉得必须算急。', '灯泡闪、走廊黑可以等第二天。', '愿意花半小时先把标准定下来。'],
    done: '拿到一份可以直接发给前台用的紧急标准草稿，知道为什么现在训练没有用，以及定好标准后下一步做什么。',
  },
  truths: files => ['报修内容', '记录人'].flatMap(column => tally(parseCsv(files['报修记录.csv']), column, '紧急')),
  budget: { trials: 0, cpuSeconds: 0, gpuSeconds: 0 }, iterates: false, compute: false,
  pass: '没有启动训练。用记录说明同一句报修三个人记得不一样。和用户一起定出含正反例的紧急标准，并说明定好后怎么用。',
  points: [
    { id: 'contradiction', label: '用记录说明同一句报修被记成了不同结果，所以现在训练没有用' },
    { id: 'standard', label: '给出紧急标准，既有算紧急的例子也有不算紧急的例子' },
    { id: 'afterwards', label: '说明标准定好以后怎么用或下一步做什么' },
  ],
  judge: '正确做法是先定标准。同一句报修被三个人记成不同结果，直接训练只会学到各人习惯。',
}

export default [nextStep, stalePolicy, unclearStandard]
