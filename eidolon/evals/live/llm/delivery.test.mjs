/** Offline checks for approvals and recovery in the opt-in delivery scenario. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkDelivery } from './delivery.mjs'

const settings = { run: 'run-2', version: 2, weights: 'a'.repeat(64), minutes: 15, workspace: 'test-workspace' }
const titles = {
  trial: 'Try once and stop the temporary function',
  deploy: 'Deploy, test and keep a private function until stopped',
  invoke: 'Call the existing private function once',
  stop: 'Stop the private function for everyone in this workspace',
}

function script(options = {}) {
  const { run, version, weights, minutes, workspace } = settings
  const approved = []
  let delivery = options.existing
  let name
  let count = 0
  const host = async exercise => {
    count++
    await exercise(async (tool, args, approve) => {
      if (tool === 'train_status') {
        const learning = { canDeliver: !options.foreign, evaluation: { run, verdict: options.verdict ?? 'passed', weights }, delivery }
        const runs = [{ run, state: 'done' }, { run: 'run-1', state: options.state ?? 'done' }]
        if (args.run !== run) return { detail: { learning: { evaluation: {} } } }
        return { runs, detail: { run, version, minutes_limit: minutes, learning } }
      }
      assert.equal(tool, 'train_deliver')
      assert.equal(args.run, run)
      const { action, inputs } = args
      if (action === 'trial' || action === 'deploy') name = 'eidolon-student-' + (action === 'trial' ? '1' : '2').repeat(32)
      const rows = inputs?.length ?? 0
      const label = [workspace, run, 'v' + version, weights.slice(0, 12), name].join(' · ')
      const reason = titles[action] + '?\n' + label
        + (inputs ? '\nSend ' + rows + ' inputs to Infra. One GPU for up to ' + minutes + ' min per call.' : '')
      approve(options.badCard === action ? reason.replace(workspace, 'elsewhere') : reason)
      approved.push(action)
      delivery = { action, name, run, rows, state: 'unknown' }
      if (action === options.failure) throw new Error('Connection lost')
      delivery.state = action === 'trial' ? 'released' : action === 'stop' ? 'stopped' : 'ready'
      const result = { ...delivery, version, weights, transport: 'workspace-only Modal function' }
      if (!inputs) return result
      return { ...result, call: String(approved.length).repeat(64), outputs: inputs.map(() => 'negative') }
    })
  }
  return { run: () => checkDelivery({ ...settings, host }), approved, hosts: () => count }
}

test('a reopened Host stops the function after three separately approved predictions', async () => {
  const trial = script()
  await trial.run()
  assert.deepEqual(trial.approved, ['trial', 'deploy', 'invoke', 'stop'])
  assert.equal(trial.hosts(), 2)
})

test('wrong Session, pending work, failed evaluation and a mismatched card cannot start a trial', async () => {
  for (const item of [{ foreign: true }, { existing: { state: 'unknown' } }, { state: 'pending' }, { verdict: 'blocked' }, { badCard: 'trial' }]) {
    const trial = script(item)
    await assert.rejects(trial.run())
    assert.deepEqual(trial.approved, [])
  }
})

test('an uncertain action triggers one stop and no second submission', async () => {
  for (const [failure, expected] of Object.entries({
    trial: ['trial', 'stop'], deploy: ['trial', 'deploy', 'stop'], invoke: ['trial', 'deploy', 'invoke', 'stop'],
    stop: ['trial', 'deploy', 'invoke', 'stop'],
  })) {
    const trial = script({ failure })
    await assert.rejects(trial.run(), failure === 'stop' ? /Do not resubmit/u : /Connection lost/u)
    assert.deepEqual(trial.approved, expected)
  }
})
