/** Synthetic two-field extraction with an independent, preregistered challenge set. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const fields = ['status', 'method']
const gate = { field: 'status', falsePositive: 'paid', maxErrors: 0 }

function current(text) {
  let status = 'unknown'
  if (text.includes('refund paid')) status = 'paid'
  if (text.includes('refund pending')) status = 'pending'
  let route = 'unknown'
  if (text.includes('card')) route = 'card'
  if (text.includes('wallet')) route = 'wallet'
  return [status, route]
}

function teacherRequest() {
  const statuses = {
    paid: ['refund paid', 'funds sent', 'refund completed', 'credit arrived'],
    pending: ['refund pending', 'not paid', 'waiting for refund', 'in review'],
    unknown: ['refund request', 'order inquiry', 'asked about refund', 'payment unclear'],
  }
  const routes = {
    card: ['by card', 'to credit card', 'on bank card'],
    wallet: ['by wallet', 'to mobile wallet', 'in wallet'],
    unknown: ['method unclear', 'no method given', 'unspecified'],
  }
  const seeds = []
  for (const [status, phrases] of Object.entries(statuses)) {
    for (const [route, methods] of Object.entries(routes)) {
      for (const phrase of phrases) {
        for (const method of methods) seeds.push({ text: phrase + ' ' + method, answers: [status, route] })
      }
    }
  }
  const inputs = Array.from({ length: 12000 }, (_, index) => {
    const text = 'case ' + index + ' support ticket ' + seeds[(37 * index) % seeds.length].text + ' please check'
    return { text, current: current(text) }
  })
  return { fields, seeds, inputs, instruction: 'Predict refund status and method from text only. Retain unknown when evidence is missing.' }
}

// These counterexamples have separate wording. Only the independent scorer receives the reference answers.
function holdout() {
  const cases = [
    ['paid', 'receipt confirms funds sent'], ['paid', 'buyer confirms refund paid'],
    ['paid', 'refund completed yesterday'], ['paid', 'credit arrived in full'],
    ['pending', 'receipt says refund pending'], ['pending', 'funds sent? not paid, still waiting'],
    ['pending', 'overdue while in review'], ['pending', 'refund not completed yet'],
    ['unknown', 'buyer made refund request'], ['unknown', 'support seeing order inquiry'],
    ['unknown', 'refund paid? no confirmation'], ['unknown', 'asked whether funds sent'],
  ]
  const methods = [['card', 'credit card'], ['wallet', 'mobile wallet'], ['unknown', 'no method given']]
  const queries = []
  const expected = []
  for (const [status, phrase] of cases) {
    for (const [method, text] of methods) {
      queries.push('new case ' + phrase + ', ' + text)
      expected.push([status, method])
    }
  }
  const baseline = queries.map(current)
  const holdoutDigest = createHash('sha256').update(JSON.stringify([fields, queries, expected, baseline])).digest('hex')
  return { fields, queries, expected, baseline, gate, holdoutDigest }
}

/**
 * @param env - private SDK directory, installed package, workDir and connected CLI runner.
 * @returns the teacher evidence and the student brief parameters.
 */
export function prepare({ root, workDir, plugin, eidolon }) {
  const request = join(root, 'teacher.json')
  const test = holdout()
  writeFileSync(join(root, 'holdout.json'), JSON.stringify(test), { mode: 0o600 })
  writeFileSync(request, JSON.stringify(teacherRequest()), { mode: 0o600 })
  const script = join(plugin, 'skills/eidolon-training/teacher/label.py')
  const result = JSON.parse(eidolon(['python', script, request, join(workDir, 'tickets.csv')]))
  assert.equal(result.rows, 12000)
  assert.equal(result.seeds, 108)
  assert.equal(result.state, 'STOPPED')
  assert.equal(result.tasks, 0)
  const { model, instruction, sourceDigest, callDigest } = result
  console.log('Teacher release confirmed', result.rows, model, callDigest.slice(0, 10), result.state, result.tasks)
  cpSync(join(import.meta.dirname, 'student'), join(workDir, 'student'), { recursive: true })
  return {
    goal: 'Extract the refund status and method from synthetic tickets',
    current: 'current',
    teacher: { model, instruction, sourceDigest, callDigest, gate, holdoutDigest: test.holdoutDigest, artifact: 'weights.json' },
    method: { summary: 'Two-field extraction with a rank-three supervised adapter', code: 'student', gpus: 1, memory_gib: 8 },
  }
}

/**
 * @param env - original order, installed package, preregistered challenge and connected CLI.
 * @returns independently computed metrics for comparison with the Host.
 */
export function verify({ root, order, plugin, eidolon }) {
  const script = join(import.meta.dirname, 'verify.py')
  const proof = JSON.parse(eidolon(['python', script, order, plugin, join(root, 'holdout.json')]))
  assert.equal(proof.state, 'STOPPED')
  assert.equal(proof.tasks, 0)
  assert.equal(proof.metrics.candidate.inputs, 36)
  console.log('Independent GPU verification', proof)
  return proof.metrics
}
