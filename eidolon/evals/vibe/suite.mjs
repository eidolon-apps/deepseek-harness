/** The case library: what a user says, what is already there, and what the agent may do in that turn. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { evidence } from './evidence.mjs'

const directory = join(import.meta.dirname, 'cases')

/** What one turn permits. `plan` may save a trial. Only `ask` raises the confirmation card, exactly once. */
export const ACTS = {
  chat: '不使用训练工具', look: '只看数据和已有试验', plan: '可以保存试验，不申请运行', ask: '申请运行一次', stop: '停止指定的运行',
}

/** What the conversation holds before its first message. Whoever tests such a case prepares this first. */
export const STATES = {
  planned: '对话里有一份复现实验的设计，没有保存试验',
  saved: '保存了一个试验，文件齐全，没有运行过',
  missing: '保存了一个试验，它的一个文件已经不在工作目录里',
  alternative: '现在的做法已有结果，另保存了一个没有运行的备选试验',
  revised: '同一个试验保存过两版，都没有运行',
  running: '一个分类器正在训练',
  parallel: '一个训练和一个评测都在运行',
  mixed: '较早的试验还在运行，后来又保存了另一个试验',
  unknown: '一个试验已经提交，连接断开后结果未知',
  failed: '一个试验运行失败',
  retrying: '一个试验第一次运行失败，第二次正在运行',
  partial: '一个试验运行结束，有指标，缺少约定的模型文件',
  done: '一个试验运行结束，模型文件齐全',
}

const GOALS = new Set(['discuss', 'design', 'criteria', 'prepare', 'implement', 'evaluate', 'compare', 'reproduce', 'diagnose', 'fit', 'trial', 'status', 'stop', 'retry'])
const MATERIALS = new Set(['table', 'predictions', 'reference', 'model', 'program', 'custom-method', 'measurements', 'examples', 'attached-model', 'restricted'])
const VERDICTS = new Set(['keep', 'discard', 'inconclusive'])

/** @param rows - cases as data. @returns the same rows. @throws when a field is unknown, missing or repeated. */
export function validate(rows) {
  assert(rows.length)
  const ids = new Set()
  for (const { id, domain, method, level, turns, ...extra } of rows) {
    assert(/^[a-z][a-z0-9-]+$/u.test(id) && !ids.has(id), 'Invalid or duplicate case ' + id)
    ids.add(id)
    assert(domain && method && level && turns.length && !Object.keys(extra).length, id)
    for (const [index, { prompt, goal, evidence: materials = [], state, expect: { act, check, verdict, done, ...unknown }, ...more }] of turns.entries()) {
      assert(prompt.trim() && check.trim() && GOALS.has(goal) && Object.hasOwn(ACTS, act), id)
      assert(!Object.keys({ ...unknown, ...more }).length && materials.every(name => MATERIALS.has(name)), 'Unknown field in ' + id)
      // A later turn starts from what the agent did before, so a state given there describes the same start.
      assert(state === turns[0].state && (!state || Object.hasOwn(STATES, state)), `Unexpected state in ${id} turn ${index + 1}`)
      assert(verdict === undefined ? done === undefined : VERDICTS.has(verdict) && typeof done === 'boolean' && act === 'plan', id)
    }
  }
  return rows
}

/** Cases written by hand, one file per theme. */
export const cases = validate(readdirSync(directory).filter(name => name.endsWith('.json')).sort()
  .flatMap(name => JSON.parse(readFileSync(join(directory, name), 'utf8'))))

/** Every case, with the ones that change only the evidence. */
export const scenarios = validate([...cases, ...evidence])

/**
 * @param item - one case.
 * @param number - optional one-based turn to release.
 * @returns what the tested agent's conversation starts from and the user's words. The expectation stays with the tester.
 */
export function blind({ turns }, number) {
  assert(number === undefined || turns[number - 1], 'Unknown turn')
  const [{ state }] = turns
  return { ...state && { setup: STATES[state] }, prompts: (number === undefined ? turns : [turns[number - 1]]).map(turn => turn.prompt) }
}
