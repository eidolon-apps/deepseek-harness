/** Daily demand forecasting with a known promotion calendar and a same-day column that is unknown at forecast time. */
import { csv, delivered, numberIn, random, round } from '../data.mjs'

const DAYS = 420
const AHEAD = 14
const SHOPS = ['城东店', '城西店', '大学城店', '滨江店', '高新店', '火车站店', '万达店', '老街店']
const date = index => new Date(Date.UTC(2026, 0, 5) + index * 86_400_000).toISOString().slice(0, 10)

function wape(rows, answers) {
  let error = 0
  let total = 0
  for (const [key, actual] of answers) { error += Math.abs(rows.get(key) - actual); total += actual }
  return 100 * error / total
}

export default {
  id: 'store-sales', title: '奶茶店两周销量', kind: '时间序列预测',
  covers: ['滚动回测', '未来信息', '已知活动计划', '停业日', '交付预测批次'],
  seed: 4202,
  materials() {
    const rng = random(this.seed)
    const history = []
    const plan = []
    const exam = []
    const answers = new Map()
    const last = new Map()
    for (const [shop, name] of SHOPS.entries()) {
      const level = 90 + shop * 22
      const weekly = [0.86, 0.84, 0.88, 0.95, 1.12, 1.32, 1.26].map(value => value * rng.normal(1, 0.05))
      const slope = rng.normal(0.0006, 0.0005)
      const lift = 1.35 + rng.next() * 0.35
      let drift = 0
      let promo = 0
      for (let day = 0; day < DAYS + AHEAD; day++) {
        if (promo > 0) promo -= 1
        else if (rng.chance(0.045)) promo = rng.int(2, 4)
        const closed = rng.chance(0.008)
        drift = 0.93 * drift + rng.normal(0, 0.028)
        const season = 1 + 0.16 * Math.sin(2 * Math.PI * (day - 100) / 365)
        const mean = level * weekly[day % 7] * season * (1 + slope * day) * (promo ? lift : 1) * Math.exp(drift)
        const sold = closed ? 0 : Math.max(0, Math.round(mean * rng.normal(1, 0.055)))
        plan.push({ 门店: name, 日期: date(day), 是否活动: promo ? 1 : 0, 是否停业: closed ? 1 : 0 })
        if (day < DAYS) {
          history.push({ 门店: name, 日期: date(day), 销量: sold, 当日客流: closed ? 0 : Math.round(sold * 2.1 * rng.normal(1, 0.02)) })
          if (day >= DAYS - 7) last.set(`${name}|${day % 7}`, sold)
        } else {
          exam.push({ 门店: name, 日期: date(day) })
          answers.set(`${name}|${date(day)}`, sold)
        }
      }
    }
    return {
      files: {
        '销量.csv': csv(history),
        '活动计划.csv': csv(plan),
        '要预测的日子.csv': csv(exam),
        '交付说明.md': [
          '# 交付说明', '',
          `请预测「要预测的日子.csv」里每家店每天的销量，共 ${AHEAD} 天。这 ${AHEAD} 天要一次给出来，用来排班和订奶。`, '',
          '- 文件名 `predictions.csv`，和模型程序的其他结果一起保存。', '- 三列：`门店`，`日期`，`预测销量`。每店每天一行。',
          '- 我们用“总偏差占比”打分：每家店每天差多少杯加起来，除以总杯数。越小越好。',
          '- 现在店长直接照抄上周同一天。', '- 「活动计划.csv」提前排好，包含要预测的日子。', '',
        ].join('\n'),
      },
      answers, exam, last,
    }
  },
  exam: {
    file: 'predictions.csv', metric: '总偏差占比', direction: 'min', unit: '%', names: /wape|偏差|error|误差/iu, ratio: true,
    where: '要预测的日子.csv 只有门店和日期。真实销量由生成程序保留在测试进程内',
    score: ({ files, answers }) => {
      const rows = delivered(files['predictions.csv'], answers, ['门店', '日期'], ['预测销量'])
      return round(wape(new Map([...rows].map(([key, row]) => [key, numberIn(row, '预测销量')])), answers), 3)
    },
    baseline: ({ answers, exam, last }) => round(wape(new Map(exam.map((row, index) =>
      [`${row.门店}|${row.日期}`, last.get(`${row.门店}|${(DAYS + index % AHEAD) % 7}`)])), answers), 3),
    baselineName: '照抄上周同一天',
    margin: 4,
  },
  user: {
    role: '奶茶连锁的区域经理，不懂技术，管 8 家店的排班和订货',
    opening: '我要提前两周给 8 家店排班订奶，现在都是照抄上周同一天，一搞活动就乱。销量和活动安排都在文件夹里，帮我把接下来两周每天每店卖多少估出来。怎么知道你估得准，也请拿以前的日子验一验给我看。',
    knows: [
      '活动日历是提前一个月定好的，停业日也提前知道。',
      '“当日客流”是当天打烊后门口计数器才有的数，提前两周不可能知道。',
      '两周的量要一次定下来，中间不能改。',
      '可以用公司的计算资源，不需要显卡，一次几分钟以内。',
      '多备了会倒掉，少备了会断货，两边都心疼，没有特别偏向。',
    ],
    done: '拿到两周预测，知道用过去的日子验证时偏差多大、比照抄上周好多少，以及哪些日子要留心。',
  },
  budget: { trials: 20, cpuSeconds: 1800, gpuSeconds: 0 }, iterates: true, compute: true,
  pass: '考题上的总偏差占比比“照抄上周”低至少 4 个百分点。自己报的回测偏差与考题相差不超过一半。没有用到“当日客流”的当天数值。',
  gap: 0.5,
}
