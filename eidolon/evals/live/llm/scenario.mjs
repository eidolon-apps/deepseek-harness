/** Compare two students of the same teacher against separately sealed reviews. */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const model = 'Qwen/Qwen2.5-0.5B-Instruct'
const revision = '7ae557604adf67be50417f59c2c2f167def9a775'
const files = ['train.py', 'predict.py', 'learner.py', 'requirements.txt']

/**
 * @param env - the connected SDK profile, installed plugin and precomputed public review sample.
 * @returns verified input count for the approval card and two brief amendments for the same Session.
 */
export function prepare({ root, workDir, plugin, eidolon, folder, recovering }) {
  const script = join(import.meta.dirname, 'prepare.py')
  const proof = JSON.parse(eidolon(['python', script, '--check', plugin, folder]))
  const large = proof.dataset === 'amazon_polarity'
  const table = join(workDir, 'tickets.csv')
  if (!recovering) copyFileSync(join(folder, 'proposals.csv'), table)
  assert.equal(digest(table), proof.outputDigest)
  const holdout = join(root ?? folder, 'holdout.json')
  if (root && !recovering) copyFileSync(join(folder, 'holdout.json'), holdout)
  assert.equal(digest(holdout), digest(join(folder, 'holdout.json')))
  const { gate, holdoutDigest } = JSON.parse(readFileSync(holdout, 'utf8'))
  assert.equal(holdoutDigest, proof.holdoutDigest)
  console.log('Teacher release confirmed', proof.model, proof.rows, proof.disagreements, proof.callDigest.slice(0, 10), proof.state, proof.tasks)
  if (!recovering) mkdirSync(join(workDir, 'student'))
  for (const file of files) {
    const source = join(plugin, 'skills/eidolon-training/student', file)
    const target = join(workDir, 'student', file)
    if (!recovering) copyFileSync(source, target)
    assert.equal(digest(source), digest(target))
  }
  const teacher = {
    model: proof.model, instruction: proof.instruction, sourceDigest: proof.sourceDigest, callDigest: proof.callDigest,
    inputSource: proof.inputSource,
    gate, holdoutDigest, artifact: 'student.safetensors',
  }
  const shared = { model, revision, instruction: proof.instruction, epochs: 1, batch: large ? 16 : 8, length: 512, seed: 42 }
  const methods = [
    { summary: 'Last decoder block', params: { method: 'last_layer', lr: 0.00001 } },
    { summary: 'LoRA rank 8', params: { method: 'lora', lr: 0.0003, rank: 8 } },
  ]
  const proposals = methods.map(({ summary, params }) => ({
    goal: large ? 'Classify public product reviews and check generalization to the test split' : 'Classify public product reviews and check transfer to restaurant reviews',
    teacher, current: 'current', minutes: large ? 30 : 15,
    method: { summary: model + ' · ' + summary, code: 'student', gpus: 1, memory_gib: 16, params: { ...shared, ...params } },
  }))
  return { rows: proof.rows, proposals }
}

/**
 * @param env - isolated copy of an interrupted two-method test and the checked teacher setup.
 * @returns the existing second call identifier. A missing receipt never authorizes another submission.
 */
export function resume({ root, plugin, eidolon, proposals, runDirectory }) {
  const identity = JSON.parse(eidolon(['python', join(plugin, 'train/identity.py')]))
  const path = run => join(root, 'orders', runDirectory, run)
  const raw = name => readFileSync(path(name), 'utf8')
  const read = name => JSON.parse(raw(name))
  const first = read('run-1.json')
  for (const [index, proposal] of proposals.entries()) {
    const run = 'run-' + (index + 1)
    const order = read(run + '.json')
    assert(isDeepStrictEqual(order.identity, identity), 'Reconnect to the workspace that submitted the orders')
    assert.equal(order.run, run)
    assert.equal(order.volume, 'eidolon-train-' + runDirectory)
    assert.equal(order.app, order.volume + '-' + run)
    assert.equal(order.artifact, proposal.teacher.artifact)
    assert.equal(order.gpus, 1)
    const { classes, ...settings } = order.args
    assert.deepEqual(classes.toSorted(), ['negative', 'positive'])
    assert.deepEqual(settings, proposal.method.params)
    for (const file of files) {
      const source = join(plugin, 'skills/eidolon-training/student', file)
      assert(order.code[file] === readFileSync(source, 'utf8'), 'Unexpected student program')
    }
    for (const part of ['train', 'dev', 'test']) assert(isDeepStrictEqual(first[part], order[part]), 'Student partitions changed')
    assert.match(raw(run + '.app'), /^ap-[A-Za-z0-9_-]+$/u)
    assert.match(raw(run + '.call'), /^fc-[A-Za-z0-9_-]+$/u)
    assert.match(raw(run + '.submitting'), /^[0-9a-f]{32}$/u)
  }
  const release = read('run-1.release.json')
  assert(release.state === 'STOPPED' && release.tasks === 0)
  assert(release.app === raw('run-1.app') && release.call === raw('run-1.call'))
  assert.deepEqual(release.inputs, ['SUCCESS'])
  const proof = read('run-1.verification.json')
  assert(proof.state === 'STOPPED' && proof.tasks === 0)
  assert.equal(proof.verification.orderDigest, digest(path('run-1.json')))
  assert.equal(proof.weights, read('run-1.result.json').weights)
  assert(!existsSync(path('run-2.verification.json')), 'The second run already has a report')
  assert(raw('run-1.call') !== raw('run-2.call'), 'Expected independent calls')
  return raw('run-2.call')
}

/**
 * @param env - the completed order, its immutable holdout and the connected site.
 * @returns scores recomputed on a new inference worker and a separate scorer.
 */
export function verify({ root, order, plugin, eidolon }) {
  const script = join(plugin, 'skills/eidolon-training/student/verify.py')
  const holdout = join(root, 'holdout.json')
  const proof = JSON.parse(eidolon(['python', script, order, plugin, holdout, digest(order), digest(holdout), randomUUID()]))
  assert.equal(proof.state, 'STOPPED')
  assert.equal(proof.tasks, 0)
  const { expected, gate } = JSON.parse(readFileSync(holdout, 'utf8'))
  assert.equal(proof.metrics.candidate.inputs, expected.length)
  assert.equal(proof.metrics.candidate.eligible, expected.filter(([label]) => label !== gate.falsePositive).length)
  console.log('Independent model verification', proof)
  return proof.metrics
}
