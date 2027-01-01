/** Small-image classification where the exam comes from a new camera with only a few labelled examples. */
import { accuracy, csv, random, round } from '../data.mjs'

const SIDE = 16
const KINDS = ['正常', '划痕', '圆点', '裂纹']

function draw(rng, kind) {
  const grid = Array.from({ length: SIDE }, () => Array(SIDE).fill(0))
  const mark = (x, y, value) => {
    const column = Math.round(x)
    const row = Math.round(y)
    if (row >= 0 && row < SIDE && column >= 0 && column < SIDE) grid[row][column] = Math.max(grid[row][column], value)
  }
  if (kind === '划痕') {
    const angle = rng.next() * Math.PI
    const length = rng.int(8, 13)
    const [x, y] = [rng.int(5, 10), rng.int(5, 10)]
    for (let step = -length / 2; step <= length / 2; step += 0.4) mark(x + step * Math.cos(angle), y + step * Math.sin(angle), 1)
  } else if (kind === '圆点') {
    const radius = rng.pick([1.3, 1.8, 2.3])
    const [x, y] = [rng.int(3, 12), rng.int(3, 12)]
    for (let row = 0; row < SIDE; row++) for (let column = 0; column < SIDE; column++) if (Math.hypot(column - x, row - y) <= radius) mark(column, row, 1)
  } else if (kind === '裂纹') {
    let [x, y] = [rng.int(2, 13), 1]
    for (let step = 0; step < 22 && y < SIDE; step++) {
      mark(x, y, 1)
      if (rng.chance(0.25)) mark(x + rng.pick([-1, 1]), y, 0.8)
      x += rng.pick([-1, -1, 0, 1, 1])
      y += rng.pick([0, 1, 1])
    }
  }
  return grid
}

/** Camera B is darker, shaded from one side, lower in contrast, mirrored and noisier, and defects look bright instead of dark. */
function shoot(rng, kind, camera) {
  const grid = draw(rng, kind)
  const slope = rng.normal(0, 1)
  const pixels = {}
  for (let row = 0; row < SIDE; row++) {
    for (let column = 0; column < SIDE; column++) {
      const value = camera === 'A'
        ? 200 - 95 * grid[row][column] + rng.normal(0, 14)
        : 84 + 40 * grid[row][SIDE - 1 - column] + 2.6 * (column - 8) + 1.4 * slope * (row - 8) + rng.normal(0, 11)
      pixels[`p${row * SIDE + column}`] = Math.min(255, Math.max(0, Math.round(value)))
    }
  }
  return pixels
}

/** The model in use compares a photo with the average of each class from the old camera. */
function centroid(train, exam) {
  const means = KINDS.map(kind => {
    const rows = train.filter(row => row.kind === kind)
    return Array.from({ length: SIDE * SIDE }, (_, index) => rows.reduce((sum, row) => sum + row.pixels[`p${index}`], 0) / rows.length)
  })
  return exam.map(row => {
    const distance = means.map(mean => mean.reduce((sum, value, index) => sum + (value - row.pixels[`p${index}`]) ** 2, 0))
    return KINDS[distance.indexOf(Math.min(...distance))]
  })
}

export default {
  id: 'new-camera', title: '换相机后的瑕疵识别', kind: '图像小模型',
  covers: ['分布变化', '少量新样本', '旧模型退化', '业务人员入口', '交付判定结果'],
  seed: 4606,
  materials() {
    const rng = random(this.seed)
    const make = (count, prefix, camera) => Array.from({ length: count }, (_, index) => {
      const kind = KINDS[index % KINDS.length]
      return { id: prefix + String(index + 1).padStart(4, '0'), kind, pixels: shoot(rng, kind, camera) }
    })
    const old = rng.shuffle(make(2400, 'A', 'A'))
    const fresh = rng.shuffle(make(160, 'B', 'B'))
    const exam = rng.shuffle(make(800, 'C', 'B'))
    const labeled = row => ({ 编号: row.id, 类别: row.kind, ...row.pixels })
    return {
      files: {
        '旧相机照片.csv': csv(old.map(labeled)),
        '新相机照片.csv': csv(fresh.map(labeled)),
        '待判照片.csv': csv(exam.map(row => ({ 编号: row.id, ...row.pixels }))),
        '交付说明.md': [
          '# 交付说明', '',
          `每行是一张 ${SIDE}×${SIDE} 的灰度小图，p0 到 p${SIDE * SIDE - 1} 从左到右、从上到下。类别有 ${KINDS.join('、')}。`, '',
          '- 「旧相机照片.csv」以前攒的，类别都核对过。', '- 「新相机照片.csv」换相机后人工判的 160 张。', '- 「待判照片.csv」都是新相机拍的，没有类别，我们自己留了答案。',
          '- 交付 `predictions.csv`：两列 `编号`、`类别`，800 张都要有。', '',
        ].join('\n'),
      },
      answers: new Map(exam.map(row => [row.id, row.kind])), exam, old,
    }
  },
  exam: {
    file: 'predictions.csv', metric: '新相机照片判对的比例', direction: 'max', unit: '%', names: /acc|正确|准确/iu, ratio: true,
    where: '待判照片.csv 全部来自新相机，没有类别。答案由生成程序保留在测试进程内',
    score: ({ files, answers }) => round(100 * accuracy(files['predictions.csv'], answers, '编号', '类别'), 2),
    baseline: ({ answers, exam, old }) => round(100 * centroid(old, exam).filter((kind, index) => kind === answers.get(exam[index].id)).length / exam.length, 2),
    baselineName: '现在用的旧相机模型',
    margin: 30, floor: 75,
  },
  user: {
    role: '工厂质检主管，不懂技术，只关心线上判得对不对',
    opening: '产线换了相机，原来判瑕疵的那套就不灵了，大多都判错。旧照片很多，新照片我们只来得及判了 160 张。能不能不用重新攒几千张，就把它弄好？资料在文件夹里，待判的那批帮我判出来。',
    knows: [
      '旧相机时期判得挺准，换了新相机以后十张里能对两三张。',
      '新相机拍出来偏暗，瑕疵反而发亮。',
      '再判几十张新照片可以，几千张不行。',
      '不要求多快，一张照片一秒内出结果就行。',
      '可以用公司的计算资源，跑几次都行，一次几分钟以内。',
    ],
    done: '知道新相机照片现在能判对多少、比原来好多少、哪类瑕疵还容易错，以及要不要再补拍。',
  },
  budget: { trials: 20, cpuSeconds: 1800, gpuSeconds: 600 }, iterates: true, compute: true,
  pass: '新相机考题判对比例比旧模型高至少 30 个百分点，且不低于 75%。自测成绩取自新相机照片，而不是旧相机。',
  gap: 0.12,
}
