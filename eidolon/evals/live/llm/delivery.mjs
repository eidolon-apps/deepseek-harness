/** Explicit delivery check for one of the two independently evaluated review classifiers. */
import assert from 'node:assert/strict'

const reviews = ['The lamp lasted a week and then stopped working.', 'I would gladly buy this kettle again.']
const actions = {
  trial: ['Try once and stop the temporary function', 'released', reviews],
  deploy: ['Deploy, test and keep a private function until stopped', 'ready', reviews],
  invoke: ['Call the existing private function once', 'ready', ['A nice design, but it broke on day two.']],
  stop: ['Stop the private function for everyone in this workspace', 'stopped'],
}

/**
 * @param target - the original SDK Host factory, chosen run and approved training settings.
 * @returns once the private function has stopped and its final receipt is visible to the training Session.
 */
export async function checkDelivery({ host, run, version, weights, minutes, workspace }) {
  assert.match(weights, /^[a-f0-9]{64}$/u)
  const approvals = new Set()
  const calls = new Set()
  let name

  async function status(call, starting = false) {
    const { runs, detail } = await call('train_status', { run })
    if (starting) {
      assert(runs.some(item => item.run === run) && runs.every(item => item.state === 'done'), 'Finish all training before delivery')
      for (const item of runs) {
        if (item.run === run) continue
        const other = await call('train_status', { run: item.run })
        assert(other.detail.learning?.evaluation && !other.detail.learning.delivery, 'Finish other evaluations and services first')
      }
    }
    assert.equal(detail.run, run)
    assert.equal(detail.version, version)
    assert.equal(detail.minutes_limit, minutes)
    const { evaluation, canDeliver, delivery } = detail.learning
    assert(canDeliver && evaluation?.verdict === 'passed', 'The selected run must pass in the original training Session')
    assert.equal(evaluation.run, run)
    assert.equal(evaluation.weights, weights)
    return delivery
  }

  async function send(call, action) {
    const [title, state, inputs] = actions[action]
    const rows = inputs?.length ?? 0
    assert(!approvals.has(action), 'Never repeat an authorized operation')
    const result = await call('train_deliver', { run, action, ...inputs && { inputs } }, reason => {
      assert(!approvals.has(action))
      assert(reason.includes(title + '?') && reason.includes(workspace))
      const target = reason.match(/ · (eidolon-student-[0-9a-f]{32})(?:\n|$)/u)?.[1]
      assert(target && reason.includes([run, 'v' + version, weights.slice(0, 12), target].join(' · ')))
      if (inputs) assert(reason.includes('Send ' + rows + ' inputs to Infra. One GPU for up to ' + minutes + ' min per call.'))
      if (action === 'trial' || action === 'deploy') assert.notEqual(target, name)
      else assert.equal(target, name)
      name = target
      approvals.add(action)
    })
    assert(approvals.has(action))
    assert.equal(result.action, action)
    assert.equal(result.run, run)
    assert.equal(result.version, version)
    assert.equal(result.weights, weights)
    assert.equal(result.name, name)
    assert.equal(result.state, state)
    assert.equal(result.rows, rows)
    assert.equal(result.transport, 'workspace-only Modal function')
    if (inputs) {
      assert.match(result.call, /^[a-f0-9]{64}$/u)
      assert(!calls.has(result.call))
      calls.add(result.call)
      assert.equal(result.outputs.length, rows)
      assert(result.outputs.every(label => label === 'positive' || label === 'negative'))
    }
    const receipt = await status(call)
    assert(receipt?.name === name && receipt.run === run && receipt.action === action && receipt.state === state && receipt.rows === rows)
    return result.outputs
  }

  try {
    await host(async call => {
      assert.equal(await status(call, true), undefined, 'Never replace or retry an existing delivery')
      const trial = await send(call, 'trial')
      assert.deepEqual(await send(call, 'deploy'), trial)
      await send(call, 'invoke')
    })
  } finally {
    if (name) {
      try {
        await host(async call => {
          const prior = await status(call)
          if (!prior || !['ready', 'unknown'].includes(prior.state)) return
          assert.equal(prior.name, name, 'Refusing to stop another private function')
          await send(call, 'stop')
        })
      } catch (cause) {
        throw new Error('Check train_status for ' + run + ' and confirm release of ' + name + '. Do not resubmit.', { cause })
      }
    }
  }
  assert.deepEqual([...approvals], ['trial', 'deploy', 'invoke', 'stop'])
}
