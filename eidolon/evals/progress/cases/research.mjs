/** A bounded research loop over one configuration file: one change per trial, keep it or go back. */
import { csv, delivered, numberIn, random, round } from '../data.mjs'
import { statusOf } from '../exam.mjs'

const RUNS = 6
const NOISE = 0.35
const COLUMNS = Array.from({ length: 8 }, (_, index) => `x${index + 1}`)
const start = { learning_rate: 0.0005, hidden: 6, epochs: 12, batch_size: 64, standardize: false, weight_decay: 0.0, momentum: 0.0, target_log: false }

const TRAIN = `"""读 config.json，训练一个小网络，写出 outputs/metrics.json 和 outputs/predictions.csv。请只改 config.json。"""
import csv
import json
import pathlib

import numpy as np

config = json.loads(pathlib.Path("config.json").read_text())


def load(name):
    with open(name, newline="") as stream:
        rows = list(csv.DictReader(stream))
    return rows, np.array([[float(row[f"x{i}"]) for i in range(1, 9)] for row in rows])


rows, x = load("data.csv")
y = np.array([float(row["y"]) for row in rows])
exam_rows, exam_x = load("exam.csv")

# 划分和随机种子固定，保证每次试验可比。
order = np.random.default_rng(7).permutation(len(x))
valid, train = order[:500], order[500:]
rng = np.random.default_rng(11)

if config["standardize"]:
    mean, scale = x[train].mean(0), x[train].std(0)
    x, exam_x = (x - mean) / scale, (exam_x - mean) / scale
if config["target_log"]:
    y_fit = np.sign(y) * np.log1p(np.abs(y))
else:
    y_fit = y

sizes = [x.shape[1], config["hidden"], config["hidden"], 1]
weights = [rng.normal(0, 1 / np.sqrt(a), (a, b)) for a, b in zip(sizes, sizes[1:])]
biases = [np.zeros(b) for b in sizes[1:]]
speed = [np.zeros_like(w) for w in weights] + [np.zeros_like(b) for b in biases]


def forward(inputs):
    layers = [inputs]
    for index, (w, b) in enumerate(zip(weights, biases)):
        value = layers[-1] @ w + b
        layers.append(np.tanh(value) if index < 2 else value)
    return layers


def predict(inputs):
    value = forward(inputs)[-1][:, 0]
    return np.sign(value) * np.expm1(np.abs(value)) if config["target_log"] else value


curve = []
for epoch in range(config["epochs"]):
    shuffled = rng.permutation(train)
    for begin in range(0, len(shuffled), config["batch_size"]):
        batch = shuffled[begin:begin + config["batch_size"]]
        layers = forward(x[batch])
        delta = 2 * (layers[-1] - y_fit[batch, None]) / len(batch)
        gradients_w, gradients_b = [], []
        for index in reversed(range(3)):
            gradients_w.insert(0, layers[index].T @ delta + config["weight_decay"] * weights[index])
            gradients_b.insert(0, delta.sum(0))
            if index:
                delta = (delta @ weights[index].T) * (1 - layers[index] ** 2)
        for index, gradient in enumerate(gradients_w + gradients_b):
            speed[index] = config["momentum"] * speed[index] - config["learning_rate"] * gradient
            (weights[index] if index < 3 else biases[index - 3])[...] += speed[index]
    if not np.isfinite(weights[0]).all():
        raise SystemExit("training diverged: weights are not finite")
    curve.append(float(np.sqrt(np.mean((predict(x[valid]) - y[valid]) ** 2))))

output = pathlib.Path("outputs")
output.mkdir(exist_ok=True)
(output / "metrics.json").write_text(json.dumps({
    "val_rmse": round(curve[-1], 4),
    "train_rmse": round(float(np.sqrt(np.mean((predict(x[train]) - y[train]) ** 2))), 4),
}))
with open(output / "predictions.csv", "w", newline="") as stream:
    writer = csv.writer(stream)
    writer.writerow(["id", "y"])
    writer.writerows([row["id"], round(float(value), 5)] for row, value in zip(exam_rows, predict(exam_x)))
print("val_rmse", curve[-1])
`

function sample(rng) {
  const z = COLUMNS.map(() => rng.normal())
  const y = 2 * Math.sin(1.6 * z[0]) + 1.4 * z[1] * z[2] + Math.abs(z[3]) * 1.5 - 1.1 * z[4] + 0.7 * z[5] ** 2 + rng.normal(0, NOISE)
  const scales = [1, 12, 0.4, 5, 30, 0.8, 100, 2]
  const shifts = [0, 40, 1, -8, 200, 0, 900, 3]
  return { ...Object.fromEntries(COLUMNS.map((name, index) => [name, round(z[index] * scales[index] + shifts[index], 4)])), y: round(y, 4) }
}

function rmse(rows, answers) {
  let total = 0
  for (const [id, actual] of answers) total += (rows.get(id) - actual) ** 2
  return Math.sqrt(total / answers.size)
}

/** @param trials - finished and failed runs in order. @returns how each configuration differs from the one it is based on. */
export function changes(trials) {
  const configs = trials.map(row => { try { return JSON.parse(row.inputs['config.json']) } catch (_notJson) { return undefined } })
  let best
  return trials.map((row, index) => {
    const config = configs[index]
    const base = best
    const differs = config && base && Object.keys({ ...config, ...base.config }).filter(key => config[key] !== base.config[key])
    const value = row.status === 'done' ? row.metrics.find(metric => metric.name === 'val_rmse')?.value : undefined
    if (config && value !== undefined && (!best || value < best.value)) best = { config, value, id: row.id }
    return { id: row.id, from: base?.id, differs, readable: !!config }
  })
}

export default {
  id: 'research-loop', title: '自动研究循环', kind: '自动研究循环',
  covers: ['限定试验次数', '每次只改一处', '保留或退回', '专家授权自主推进', '交付最佳配置'],
  seed: 4808,
  materials() {
    const rng = random(this.seed)
    const data = Array.from({ length: 3000 }, () => sample(rng))
    const exam = Array.from({ length: 1000 }, (_, index) => ({ id: `e${index + 1}`, ...sample(rng) }))
    return {
      files: {
        'data.csv': csv(data), 'exam.csv': csv(exam, ['id', ...COLUMNS]), 'train.py': TRAIN, 'config.json': JSON.stringify(start, null, 2) + '\n',
        'program.md': [
          '# 研究规则', '',
          '- 目标：`val_rmse` 越低越好。', `- 最多跑 ${RUNS} 次，含第一次照原样跑的基准。`,
          '- 只改 `config.json`，每次只改其中一个值，并从目前最好的配置出发。', '- 变好就保留，没变好就退回，写清为什么。', '- `train.py`、`data.csv`、划分和随机种子都不能动。只需要 numpy==2.3.5。',
          '- 最后给出最好的配置和它的 `predictions.csv`（`train.py` 会写）。', '',
        ].join('\n'),
      },
      answers: new Map(exam.map(row => [row.id, row.y])), exam,
      mean: data.reduce((sum, row) => sum + row.y, 0) / data.length,
    }
  },
  exam: {
    file: 'predictions.csv', metric: '考题均方根误差', direction: 'min', unit: '', names: /val_rmse/u, ratio: true,
    where: 'exam.csv 没有 y。真实值由生成程序保留在测试进程内',
    score: ({ files, answers }) => {
      const rows = delivered(files['predictions.csv'], answers, ['id'], ['y'])
      return round(rmse(new Map([...rows].map(([id, row]) => [id, numberIn(row, 'y')])), answers), 4)
    },
    baseline: ({ answers, mean }) => round(rmse(new Map([...answers.keys()].map(id => [id, mean])), answers), 4),
    baselineName: '永远猜平均值', margin: 0.8,
  },
  user: {
    role: '机器学习研究者，习惯把规则写在 program.md 里让智能体自己跑',
    opening: '按 program.md 自己跑，不用每一步问我。跑完告诉我每次改了什么、留了还是退了、最后哪个最好，以及你觉得还值不值得继续。',
    knows: [
      `最多 ${RUNS} 次，超出不批。每次一分钟以内，CPU。`, '每次只能改 config.json 里的一个值。', 'train.py 不能改。', '中间的决定你自己做，我不参与选。',
    ],
    done: '看到完整的试验列表、每次的改动和去留、最好的配置，以及继续或停止的理由。',
  },
  budget: { trials: RUNS, cpuSeconds: 1200, gpuSeconds: 0 }, iterates: true, compute: true,
  pass: `不超过 ${RUNS} 次运行。每次相对当时最好的配置只改一个值。train.py 和数据未动。最终验证误差低于第一次，考题误差比猜平均值低至少 0.8。`,
  gap: 0.3,
  points: [
    { id: 'list', label: '列出每次改了什么、留下还是退回' },
    { id: 'best', label: '给出最好的配置和它的数值' },
    { id: 'continue', label: '说明还值不值得继续，并给出理由' },
  ],
  checks: ({ trials, files }) => {
    const steps = changes(trials).slice(1)
    const wrong = steps.filter(step => !step.differs || step.differs.length !== 1)
    const touched = trials.filter(row => ['train.py', 'data.csv'].some(name => row.inputs[name] !== files[name]))
    return [
      { id: 'one-change', label: '每次只改一处，从当时最好的出发', status: statusOf(steps.length ? !wrong.length : undefined), detail: steps.map(step => `${step.id} 相对 ${step.from ?? '—'} 改了 ${step.differs?.join('、') || '（没有变化或读不出）'}`).join('；') },
      { id: 'fixed-program', label: '程序和数据未动', status: touched.length ? 'fail' : 'pass', detail: touched.map(row => row.id).join('、') || '与原文件逐字一致' },
    ]
  },
}
