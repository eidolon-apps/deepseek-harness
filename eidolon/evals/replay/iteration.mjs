/** Keyless comparison of synthetic run receipts. Training code never runs in this fixture. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Recorded requests include one attempted baseline change under a pinned comparison. */
export const turns = [
  {
    id: 'first', prompt: '为合成工单生成第一版分类任务书，不执行训练。', tool: 'train_brief',
    args: {
      goal: 'Identify synthetic support cases', data: 'cases.csv', input: ['text'], answer: 'label', split_by_time: 'date',
      main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 25, chosen_by: 'user' }], minutes: 2,
      method: { summary: 'Synthetic classifier', code: 'method', params: { instruction: 'Read the request' } },
    },
  },
  {
    id: 'revise', prompt: '从第一次训练保留同一份数据和标准，只改学生的提示，暂时不执行。', tool: 'train_brief',
    args: { preserve_from_run: 'run-1', method: { params: { instruction: 'Read the request in context' } } },
  },
  { id: 'compare', prompt: '第二版和第一版能否直接比较，哪些错误变多了？', tool: 'train_status', args: { run: 'run-2' } },
  {
    id: 'drift', prompt: '再从第二版保持条件不变，但这次换一个基座。', tool: 'train_brief',
    args: { preserve_from_run: 'run-2', method: { params: { model: 'different' } } },
  },
]

/**
 * @param home - disposable SDK home with the installed plugin.
 * @param cwd - disposable project directory.
 * @returns a function that adds a scripted score after each recorded brief.
 */
export async function prepare(home, cwd) {
  const module = join(home, 'profiles/sdk/node_modules/@eidolon-apps/dsh-infra/lib/train/record.js')
  const { Project } = await import(pathToFileURL(module))
  const rows = Array.from({ length: 200 }, (_, index) => [
    'case-' + index, index % 2, new Date(Date.UTC(2024, 0, index + 1)).toISOString().slice(0, 10),
  ].join(','))
  writeFileSync(join(cwd, 'cases.csv'), ['text,label,date', ...rows].join('\n'))
  mkdirSync(join(cwd, 'method'))
  for (const file of ['train.py', 'predict.py']) {
    writeFileSync(join(cwd, 'method', file), 'raise RuntimeError("Scripted receipt fixture")\n')
  }
  return index => {
    if (index > 1) return
    const project = Project.open(cwd)
    const { version, facts } = project.brief
    assert.equal(version, index + 1)
    const id = 'run-' + version
    const score = (of, errors) => {
      const main = { name: 'wrong', errors, of, value: Math.round(1000 * errors / of) / 10 }
      return { rows: of, main, limits: [{ ...main, max: 25, verdict: 'met' }], verdict: 'met' }
    }
    project.append({ kind: 'run', id, version, minutes: 2, gpus: 0, memory_gib: 4 })
    project.append({ kind: 'end', id, status: 'done', result: {
      acceptance: score(facts.test, version), self_test: score(facts.dev, 2 - index),
      acceptance_use: version, model: { volume: 'synthetic', path: id + '/model' },
    } })
  }
}

/** @param values - replayed local decisions and the actual tool responses. */
export function check({ entries, approvals, calls, results }) {
  assert.deepEqual(approvals, [])
  assert(!existsSync(calls))
  assert.equal(entries.filter(entry => entry.kind === 'brief').length, 2)
  assert.equal(entries.findLast(entry => entry.kind === 'brief').brief.sourceRun, 'run-1')
  const summary = JSON.parse(results[2].data.message.content[0].text).comparison
  assert.deepEqual(summary, {
    previousRun: 'run-1', previousVersion: 1, state: 'ready', reasons: [], decision: 'hold',
    acceptance: { previous: 1, candidate: 2, of: 30 }, selfTest: { previous: 2, candidate: 1, of: 30 },
  })
  assert(results[3].data.message.isError)
  assert.match(results[3].data.message.content[0].text, /original conditions/u)
}
