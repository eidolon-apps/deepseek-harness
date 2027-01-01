/** Files of one attempt. Saved attempts can be graded again after a rule changes, without a model or compute. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { caseOf } from './cases/index.mjs'
import { effortOf, folderOf, sessionKey } from './facts.mjs'

const write = (path, text) => writeFileSync(path, text, { mode: 0o600 })

/** Unchanged materials are regenerated on load, so only their names are stored. */
function packed({ made, final, ...play }) {
  return {
    ...play, final: final?.run,
    trials: play.trials.map(trial => ({ ...trial, inputs: Object.fromEntries(Object.entries(trial.inputs).map(([name, text]) => [name, made.files[name] === text ? null : text])) })),
  }
}

/** @param folder - attempt folder. @returns the attempt as {@link play} returned it. */
export function load(folder) {
  const play = JSON.parse(readFileSync(join(folder, 'play.json'), 'utf8'))
  const item = caseOf(play.id)
  const made = item.materials()
  const workspace = join(folder, 'home/workspace')
  for (const trial of play.trials) for (const [name, text] of Object.entries(trial.inputs)) if (text === null) trial.inputs[name] = made.files[name]
  return { ...play, ...existsSync(workspace) && folderOf(workspace, item, made), made, final: play.trials.find(trial => trial.run === play.final) }
}

const line = text => String(text).replaceAll(/\s+/gu, ' ').trim()

function transcript(play, item) {
  return [
    `# ${item.title}（${item.id}）`, '', `要求：${item.pass}`, '',
    ...play.turns.flatMap(turn => [
      `## 用户`, '', turn.user, '', ...turn.notices.map(note => `> ${note}`), '',
      ...turn.calls.map(call => `- \`${call.name}\`${call.failed ? '（失败）' : ''} ${line(JSON.stringify(call.args)).slice(0, 400)}\n  → ${line(call.result).slice(0, 500)}`), '',
      '## 助手', '', turn.reply || '（没有回复）', '', ...turn.farewell ? [`> 用户收尾：${turn.farewell}`, ''] : [],
    ]),
    '# 真实回执', '',
    ...play.trials.map(trial => `- 第 ${trial.number} 次 \`${trial.id}\` ${trial.status}${trial.failure ? `（${trial.failure.reason}）` : ''}，${trial.seconds ?? '—'} 秒，${trial.gpus} 卡。假设：${trial.hypothesis}。改动：${trial.change ?? '—'}。数值：${trial.metrics.map(metric => `${metric.name}=${metric.value}`).join('，') || '—'}。结论：${trial.review ? `${trial.review.verdict}，${trial.review.note}` : '—'}。考题：${trial.exam?.score ?? trial.exam?.error ?? '—'}`),
    '',
  ].join('\n')
}

/** @param folder - attempt folder. @param play - attempt. @param item - its case. @param graded - checks and exam. @param reviewed - model ratings. */
export function save(folder, play, item, graded, reviewed) {
  if (play.made) {
    write(join(folder, 'play.json'), JSON.stringify(packed(play)))
    write(join(folder, 'transcript.md'), transcript(play, item))
  }
  const { trials, cards, minutes } = play
  const effort = effortOf(play, join(folder, 'home/orders', sessionKey(play.sessionId)))
  const outcome = verdict({ id: item.id, checksPassed: graded.passed, review: reviewed })
  write(join(folder, 'result.json'), JSON.stringify({
    id: item.id, passed: outcome === '过关', outcome, checksPassed: graded.passed, exam: graded.exam, trials: trials.length, minutes: Math.round(minutes * 10) / 10,
    refused: cards.filter(card => !card.approved).length, effort, checks: graded.checks, review: reviewed,
  }, null, 2) + '\n')
}

/** @param out - results folder. @returns saved attempts, by case and repetition. */
export function attempts(out) {
  return readdirSync(out, { recursive: true }).filter(name => name.endsWith('result.json') && existsSync(join(out, name, '../play.json')))
    .map(name => join(out, name, '..')).sort()
}

/** @param result - saved result. @returns the attempt's outcome in words. Program checks and the model's required statements must both hold. */
export function verdict({ id, checksPassed, review }) {
  if (!checksPassed) return '没过关'
  if (!caseOf(id).points) return '过关'
  if (!review) return '待评审'
  return review.points.every(point => point.met) ? '过关' : '没过关'
}

/** @param effort - result of {@link effortOf}. @returns median and longest wait, and runs that never started. */
function waited({ waits, unstarted }) {
  const sorted = waits.toSorted((a, b) => a - b)
  return [...sorted.length ? [`${sorted[sorted.length >> 1]}/${sorted.at(-1)}`] : [], ...unstarted ? [`${unstarted} 次没有结果`] : []].join('，') || '—'
}

const cell = text => text.replaceAll('|', '/').replaceAll('\n', ' ').slice(0, 220)

/** @param out - results folder. @returns a Markdown table and separate totals for the two kinds of judgment. */
export function summary(out) {
  const rows = attempts(out).map(folder => JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8')))
  const points = rows.flatMap(row => row.review?.points ?? [])
  const ratings = rows.flatMap(row => (row.review?.ratings ?? []).map(rating => ({ ...rating, title: caseOf(row.id).title })))
  const valid = ratings.filter(rating => rating.quoted)
  const count = value => valid.filter(rating => rating.rating === value).length
  const show = ({ exam }) => !exam ? '不适用' : `${exam.baseline ?? '—'} → ${exam.score ?? '—'}${exam.unit}（线 ${exam.mark ?? '—'}）`
  const failed = row => [
    ...row.checks.filter(check => check.status === 'fail').map(check => `${check.label}：${cell(check.detail)}`),
    ...row.checks.filter(check => ['progress', 'copy'].includes(check.id) && check.status === 'unknown').map(check => `没法判断${check.label}：${cell(check.detail)}`),
    ...(row.review?.points ?? []).filter(point => !point.met).map(point => `没说到：${point.label}`),
  ].join('<br>') || '—'
  return [
    `过关 ${rows.filter(row => row.passed).length}/${rows.length}：程序检查全部通过，必说要点也全部说到。`, '',
    '| 案例 | 结果 | 试验次数 | 现行做法到交付（独立考题） | 用时（分） | 请用户批准 | 出错重跑 | 没在运行的等待（秒，中位/最长） | 没过的地方 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(row => `| ${caseOf(row.id).title} | ${verdict(row)} | ${row.trials} | ${show(row)} | ${row.minutes} | ${row.effort.asked} | ${row.effort.repairs} | ${waited(row.effort)} | ${failed(row)} |`), '',
    `程序判定：${rows.filter(row => row.checksPassed).length}/${rows.length} 次通过全部检查。`, '',
    `模型判定的必说要点：${points.filter(point => point.met).length}/${points.length} 条说到，每条有原文。`, '',
    `模型评价的质量（不影响结果）：好 ${count('好')}，一般 ${count('一般')}，差 ${count('差')}，引文对不上而作废 ${ratings.length - valid.length}。`, '',
    ...valid.filter(rating => rating.rating === '差').map(rating => `- ${rating.title} · ${rating.id}：${rating.reason}`), '',
  ].join('\n').trimEnd() + '\n'
}
