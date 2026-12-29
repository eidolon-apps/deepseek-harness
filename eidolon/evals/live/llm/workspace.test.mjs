/** Offline preparation checks use synthetic teacher material and no service credentials. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { prepareWorkspace } from './workspace.mjs'

function directories(t) {
  const root = mkdtempSync(join(tmpdir(), 'review-workspace-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const source = join(root, 'teacher')
  mkdirSync(source)
  return { source, destination: join(root, 'reviews'), plugin: join(import.meta.dirname, '../../../packages/infra') }
}

test('a new workspace keeps sealed inputs and the host configuration out of the working directory', t => {
  const options = directories(t)
  const { source, destination } = options
  const table = 'text,label,current\nA useful item.,positive,positive\n'
  writeFileSync(join(source, 'proposals.csv'), table)
  writeFileSync(join(source, 'holdout.json'), JSON.stringify({ holdoutDigest: 'fixture', queries: ['sealed example'] }))
  const calls = []
  const eidolon = args => {
    calls.push(args.slice(2, 3))
    return JSON.stringify({
      inputSource: 'Public test data', model: 'fixture-model', rows: 1, disagreements: 0, state: 'STOPPED', tasks: 0,
      callDigest: '0'.repeat(64), outputDigest: createHash('sha256').update(table).digest('hex'), holdoutDigest: 'fixture',
    })
  }
  prepareWorkspace({ ...options, eidolon })
  assert.deepEqual(calls, [['--check']])
  assert.deepEqual(readdirSync(destination).sort(), ['AGENTS.md', 'student', 'tickets.csv'])
  assert.equal(readFileSync(join(destination, 'tickets.csv'), 'utf8'), table)
  const instructions = readFileSync(join(destination, 'AGENTS.md'), 'utf8')
  assert.doesNotMatch(instructions, /A useful item\.|sealed example|holdout\.json/u)
  const firstSteps = [...new Set(instructions.match(/train_\w+/gu))].slice(0, 4)
  assert.deepEqual(firstSteps, ['train_inspect', 'train_brief', 'train_review', 'train_run'])
  const brief = JSON.parse(instructions.split('\n').find(line => line.startsWith('{')))
  assert.deepEqual([brief.data, brief.input, brief.answer, brief.current], ['tickets.csv', ['text'], 'label', 'current'])
  assert.equal(brief.teacher.model, 'fixture-model')
})

test('an existing directory survives refusal and a failed check leaves the new destination available', t => {
  const options = directories(t)
  const eidolon = () => assert.fail('Teacher verification failed')
  assert.throws(() => prepareWorkspace({ ...options, eidolon, destination: options.source }), { code: 'EEXIST' })
  const nested = join(options.source, 'workDir')
  assert.throws(() => prepareWorkspace({ ...options, eidolon, destination: nested }), /separate/u)
  assert.deepEqual(readdirSync(options.source), [])
  assert.throws(() => prepareWorkspace({ ...options, eidolon }), /Teacher verification failed/u)
  assert(!existsSync(options.destination))
})
