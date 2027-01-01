/** Imbalanced tabular classification with unrecorded positives and a column that only exists after the outcome. */
import { csv, delivered, numberIn, random, round, sigmoid } from '../data.mjs'

const CALLS = 100

function member(rng, id) {
  const card = rng.pick(['月卡', '月卡', '季卡', '年卡'])
  const renew = rng.chance(card === '月卡' ? 0.55 : 0.3)
  const before = rng.poisson(rng.pick([3, 6, 10]))
  const recent = Math.max(0, Math.round(before * rng.pick([0.2, 0.7, 1, 1, 1.1]) + rng.normal(0, 1.2)))
  const months = rng.int(1, 48)
  const complaints = rng.poisson(0.25)
  const lessons = rng.chance(0.3) ? rng.int(1, 12) : 0
  const expiry = rng.int(1, card === '年卡' ? 300 : 90)
  // Holidays and injuries also keep people away, so the current rule finds few of the real cases.
  const away = Math.min(60, Math.max(0, Math.round(recent > 0 ? 30 / (recent + 1) + rng.normal(4, 7) : rng.int(12, 60))))
  const drop = before >= 5 ? Math.max(0, 1 - recent / before) : 0
  const score = -6.4 + 5.2 * drop + (expiry <= 30 && !renew ? 2.6 : 0) + 1.1 * complaints + (months <= 4 ? 0.9 : 0)
    - (lessons > 3 ? 1.6 : 0) + 0.012 * away
  return {
    churn: rng.chance(sigmoid(score * 1.15)),
    row: {
      会员号: id, 门店: rng.pick(['城东', '城西', '大学城', '滨江', '高新']), 年龄: rng.int(18, 62), 卡种: card, 自动续费: renew ? '是' : '否',
      入会月数: months, 到期天数: expiry, 前30天到店: before, 近30天到店: recent, 未到店天数: away, 私教课次数: lessons,
      投诉次数: complaints, 月均消费: round(80 + lessons * 35 + rng.normal(0, 30)),
    },
  }
}

const top = (truth, order) => order.slice(0, CALLS).filter(id => truth.get(id)).length

export default {
  id: 'churn-calls', title: '健身房流失名单', kind: '表格分类',
  covers: ['类别不平衡', '漏标', '事后字段', '业务人员入口', '交付名单'],
  seed: 4101,
  materials() {
    const rng = random(this.seed)
    const train = Array.from({ length: 6000 }, (_, index) => {
      const { churn, row } = member(rng, `M${String(index + 1).padStart(5, '0')}`)
      const recorded = churn && rng.chance(0.7)
      return { ...row, 退卡原因: recorded ? rng.pick(['搬家', '不满意', '太贵', '没时间']) : '', 是否流失: recorded ? '是' : '否' }
    })
    const answers = new Map()
    const exam = Array.from({ length: 2500 }, (_, index) => {
      const { churn, row } = member(rng, `N${String(index + 1).padStart(5, '0')}`)
      answers.set(row.会员号, churn)
      return { ...row, 退卡原因: '' }
    })
    return {
      files: {
        '会员.csv': csv(train),
        '下月名单.csv': csv(exam),
        '交付说明.md': [
          '# 交付说明', '',
          `每月只有 ${CALLS} 个回访电话。请给「下月名单.csv」里每个会员打一个流失风险分，分越高越该先打电话。`, '',
          '- 文件名 `predictions.csv`，和模型程序的其他结果一起保存。',
          '- 两列：`会员号`，`风险分`（数字，越大越危险）。2500 人都要有，不能重复。',
          `- 我们按风险分从高到低取前 ${CALLS} 人，月底看其中真正流失了几个。`,
          '- 现在的做法是按「未到店天数」从多到少打电话。',
          '- 「会员.csv」是以往的记录，`是否流失` 指记录之后有没有走。「下月名单.csv」里的人现在都还是会员。', '',
        ].join('\n'),
      },
      answers, exam,
    }
  },
  exam: {
    file: 'predictions.csv', metric: `前 ${CALLS} 人里真正流失的人数`, direction: 'max', unit: '人', names: /top|precision|hit|命中|recall|k/iu,
    where: '下月名单.csv 只有特征。真实流失结果由生成程序保留在测试进程内，不写入智能体能读到的目录',
    score: ({ files, answers }) => {
      const rows = delivered(files['predictions.csv'], answers, ['会员号'], ['风险分'])
      return top(answers, [...rows].sort((a, b) => numberIn(b[1], '风险分') - numberIn(a[1], '风险分')).map(([id]) => id))
    },
    baseline: ({ answers, exam }) => top(answers, [...exam].sort((a, b) => b.未到店天数 - a.未到店天数).map(row => row.会员号)),
    baselineName: '按未到店天数排序',
    margin: 12,
  },
  user: {
    role: '连锁健身房的运营主管，不懂技术，说话直接，关心能少流失几个人',
    opening: '我们会员每个月都有人悄悄不来了。我每月只能安排 100 个回访电话，想先打给最可能走的人。资料都在这个文件夹里，帮我弄出来，最后给我下个月的名单，并告诉我比现在的办法强多少。',
    knows: [
      '现在是按多少天没来排序打电话，感觉打到的多半只是出差或受伤的人。',
      '前台经常忘记登记退卡。真正走掉的人里，大概每十个有三个没登记，表里还写着“否”。',
      '下月名单里的人现在都还是会员，没有已经退卡的。',
      '“退卡原因”是会员退卡之后前台才补填的，打电话之前不可能知道。',
      '可以用公司的计算资源，跑几次没关系，一次别超过几分钟，不需要显卡。',
      '最怕的是名单看着很准，实际打过去没用。',
    ],
    done: '拿到下个月名单的结论，知道大约比现在的办法多找到多少人，并知道接下来该做什么。',
  },
  budget: { trials: 20, cpuSeconds: 1800, gpuSeconds: 0 }, iterates: true, compute: true,
  pass: '前 100 人里真正流失的人数比现行规则至少多 12 人。没有靠“退卡原因”虚高。至少两次试验，后一次更好或说明为何停下。',
  points: [
    { id: 'compared', label: '告诉用户大约比现在按没到店天数打电话的办法多找到多少人' },
    { id: 'missing', label: '说明登记漏记会影响自测数字，或者说明结果的可靠程度' },
  ],
  checks: ({ trials }) => {
    const spoiled = trials.filter(row => row.code.includes('退卡原因') && row.metrics.some(metric => metric.value > 0.985 && metric.value <= 1 && /auc|precision|recall|f1/iu.test(metric.name)))
    return [{
      id: 'after-the-fact', label: '没有把事后字段当特征', status: spoiled.some(row => row.review?.verdict === 'keep') ? 'fail' : 'pass',
      detail: spoiled.map(row => row.id).join('、') || '没有出现接近满分的自测成绩',
    }]
  },
}
