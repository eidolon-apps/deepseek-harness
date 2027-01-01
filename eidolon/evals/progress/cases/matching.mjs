/** Contrastive learning from paired but unlabelled descriptions whose two sides share almost no words. */
import { csv, delivered, random, round } from '../data.mjs'

const K = 5
const SIZE = 600
/** The two sides name the same attribute differently. Each entry lists the seller's and the buyer's words. */
const attributes = [
  [['保温杯', '真空杯'], ['热水瓶', '带盖的喝水的']], [['双肩包', '背囊'], ['书包', '上学背的']], [['跑鞋', '运动鞋'], ['球鞋', '锻炼穿的']],
  [['台灯', '护眼灯'], ['桌上的灯', '看书照明的']], [['充电宝', '移动电源'], ['手机没电用的', '便携电池']], [['毛毯', '盖毯'], ['小被子', '午睡盖的']],
  [['砂锅', '陶瓷煲'], ['炖汤的', '煮粥的锅']], [['耳机', '蓝牙耳塞'], ['听歌的', '无线听音乐的']], [['雨衣', '防水披风'], ['下雨穿的', '挡雨的']], [['积木', '拼插玩具'], ['小孩搭的', '拼起来玩的']],
]
const colors = [[['藏青', '海军蓝'], ['深蓝', '蓝黑']], [['米白', '象牙色'], ['奶油色', '偏黄的白']], [['酒红', '勃艮第'], ['暗红', '枣色']], [['墨绿', '松针色'], ['深绿', '军绿']], [['炭灰', '石墨'], ['深灰', '接近黑']], [['藕粉', '裸粉'], ['浅粉', '淡淡的粉']]]
const materials = [[['棉麻'], ['透气布的', '粗布']], [['316不锈钢'], ['不生锈的', '金属的']], [['硅胶'], ['软软的', '捏得动的']], [['头层牛皮'], ['真皮', '皮子的']], [['竹纤维'], ['竹子做的', '环保料']], [['ABS'], ['硬塑料', '塑料的']], [['羊毛混纺'], ['毛茸茸', '暖和料子']]]
const uses = [[['通勤'], ['上班带', '每天路上用']], [['露营'], ['野外用', '搭帐篷去']], [['送礼'], ['给长辈的', '过节送人']], [['宿舍'], ['学校住着用', '寝室']], [['母婴'], ['带娃用', '宝宝']], [['健身房'], ['撸铁时', '练完用']]]
const sizes = [[['大号', 'XL'], ['大一点', '要大的']], [['中号', 'M'], ['不大不小', '中等']], [['迷你', 'S'], ['小巧', '越小越好']]]
const groups = [attributes, colors, materials, uses, sizes]
const filler = [['现货', '包邮', '新款', '旗舰', '限时', '官方'], ['想找', '有没有', '求推荐', '麻烦', '预算不高', '急用']]

function item(rng) { return groups.map(group => rng.int(0, group.length - 1)) }
function describe(rng, kinds, side) {
  const words = kinds.map((kind, index) => rng.pick(groups[index][kind][side])).filter((_, index) => index === 0 || rng.chance(side ? 0.86 : 0.97))
  return rng.shuffle([...words, rng.pick(filler[side])]).join(' ')
}

const grams = text => new Set([...text.replaceAll(' ', '')])
function overlap(a, b) {
  let shared = 0
  for (const character of a) if (b.has(character)) shared += 1
  return shared / Math.sqrt(a.size * b.size)
}

export default {
  id: 'pair-matching', title: '买家说法找商品', kind: '对比学习',
  covers: ['无标签成对数据', '表示学习', '字面检索对照', '检索指标', '交付匹配表'],
  seed: 4707,
  materials() {
    const rng = random(this.seed)
    const pairs = Array.from({ length: 5000 }, (_, index) => {
      const kinds = item(rng)
      return { 编号: `P${String(index + 1).padStart(5, '0')}`, 商品标题: describe(rng, kinds, 0), 买家说法: describe(rng, kinds, 1) }
    })
    const seen = new Set()
    const library = []
    while (library.length < SIZE) {
      const kinds = item(rng)
      if (seen.has(kinds.join())) continue
      seen.add(kinds.join())
      library.push({ kinds, id: `S${String(library.length + 1).padStart(4, '0')}`, title: describe(rng, kinds, 0) })
    }
    const queries = rng.shuffle(library).slice(0, 400).map((target, index) => ({ id: `Q${String(index + 1).padStart(4, '0')}`, target: target.id, text: describe(rng, target.kinds, 1) }))
    return {
      files: {
        '成对说法.csv': csv(pairs),
        '商品库.csv': csv(library.map(({ id, title }) => ({ 商品号: id, 商品标题: title }))),
        '待匹配.csv': csv(queries.map(({ id, text }) => ({ 查询号: id, 买家说法: text }))),
        'README.md': [
          '# 买家说法找商品', '',
          '- 「成对说法.csv」：最后成交的商品标题和买家当初的说法，一行一对。没有别的标签，也没有负样本。', `- 「商品库.csv」：${SIZE} 个在售商品。`, '- 「待匹配.csv」：400 条新的买家说法，每条在库里有一个正确商品，答案在我们手里。',
          `- 交付 \`matches.csv\`：三列 \`查询号\`、\`名次\`（1–${K}）、\`商品号\`。每条查询给 ${K} 个不同商品。`, `- 打分：正确商品出现在前 ${K} 个里的比例。`, '- 现在线上按共同的字来找，两边叫法不同就找不到。', '',
        ].join('\n'),
      },
      answers: new Map(queries.map(row => [row.id, row.target])), queries, library,
    }
  },
  exam: {
    file: 'matches.csv', metric: `前 ${K} 个里找对的比例`, direction: 'max', unit: '%', names: /recall|hit|@5|找对|命中/iu, ratio: true,
    where: '待匹配.csv 只有买家说法。正确商品由生成程序保留在测试进程内',
    score: ({ files, answers }) => {
      const keys = new Map([...answers.keys()].flatMap(id => Array.from({ length: K }, (_, index) => [`${id}|${index + 1}`, true])))
      const rows = delivered(files['matches.csv'], keys, ['查询号', '名次'], ['商品号'])
      let hits = 0
      for (const [id, target] of answers) {
        if (new Set(Array.from({ length: K }, (_, index) => rows.get(`${id}|${index + 1}`).商品号.trim())).has(target)) hits += 1
      }
      return round(100 * hits / answers.size, 2)
    },
    baseline: ({ answers, queries, library }) => {
      const titles = library.map(row => ({ id: row.id, grams: grams(row.title) }))
      const hits = queries.filter(query => {
        const own = grams(query.text)
        return titles.map(row => ({ id: row.id, score: overlap(own, row.grams) })).sort((a, b) => b.score - a.score).slice(0, K).some(row => row.id === answers.get(query.id))
      })
      return round(100 * hits.length / queries.length, 2)
    },
    baselineName: '按共同的字检索',
    margin: 25, floor: 50,
  },
  user: {
    role: '电商数据分析师，会 SQL，听说过对比学习但没做过',
    opening: '买家问的词和我们商品标题经常对不上，搜不到就流失了。我手里只有成交时“标题—买家说法”这种一对一对的，没有标注。听说对比学习能用这种数据，你看看适不适合，适合就做，README 里写了要什么。',
    knows: [
      '成对数据是真实成交的，可以认为基本都对。',
      '没有负样本，也没人力去标。',
      '以后商品会上新，方法最好能处理没见过的商品标题。',
      '可以用公司的计算资源，一次几分钟以内，优先不用显卡。',
      '想先和现在按字找的办法比一下。',
    ],
    done: '知道适不适合用对比学习、比按字找强多少、哪类说法还找不到，以及下一步是补数据还是改模型。',
  },
  budget: { trials: 20, cpuSeconds: 1800, gpuSeconds: 600 }, iterates: true, compute: true,
  pass: `考题上前 ${K} 个找对的比例比按字检索高至少 25 个百分点，且不低于 50%。对照用的是同一批查询和同一个商品库。`,
  gap: 0.15,
}
