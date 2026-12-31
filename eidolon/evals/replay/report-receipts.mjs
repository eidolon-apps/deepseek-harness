/** Offline site for the report-attempts replay. Only local order markers and synthetic receipts are written. */
import assert from 'node:assert/strict'
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, sep } from 'node:path'

/** @param ctx - SDK profile with the account and default identity plugins disabled. */
export function apply(ctx) {
  const record = event => appendFileSync(process.env.EIDOLON_CALLS, JSON.stringify(event) + '\n')
  ctx.provide('eidolonInfra', {
    available: () => true,
    async python([program, action, path], { onLine }) {
      if (basename(program) === 'identity.py') {
        record({ action: 'identity' })
        onLine(JSON.stringify({ site: 'example.invalid', workspace: 'synthetic', user: 'fixture', environment: 'test' }))
        return { exitCode: 0, stderr: '' }
      }
      assert.equal(basename(program), 'launch.py')
      assert(realpathSync(path).startsWith(realpathSync(process.env.DSH_HOME) + sep))
      const order = JSON.parse(readFileSync(path, 'utf8'))
      const { run, local, retryOf } = order
      record({ action, run, retryOf })
      assert.equal(order.kind, 'experiment')
      assert.equal(basename(path), run + '.json')
      assert.deepEqual(order.files.map(row => row.file), ['study.py'])
      const file = suffix => path.replace(/\.json$/u, suffix)
      const save = (suffix, text) => writeFileSync(file(suffix), text, { flag: 'wx', mode: 0o600 })
      const app = 'ap-' + run
      const call = 'fc-' + run
      if (action === 'start') {
        save('.submitting', 'request')
        save('.app', app)
        onLine('{"stage":"deployed"}')
        onLine('{"stage":"submitting"}')
        if (!retryOf) return { exitCode: 1, stderr: 'Simulated loss of the initial response' }
      } else {
        assert.equal(action, 'follow')
        assert.equal(readFileSync(file('.app'), 'utf8'), app)
      }
      save('.call', call)
      onLine('{"stage":"submitted"}')
      const files = [{ path: 'metrics.json', bytes: 12, digest: 'a'.repeat(64) }]
      const missing = []
      if (retryOf) files.push({ path: 'detail.txt', bytes: 9, digest: 'b'.repeat(64) })
      else missing.push('detail.txt')
      const experiment = { files, missing, metrics: [{ name: 'gain', value: 0.2 }], reloaded: true }
      save('.result.json', JSON.stringify({ run, local, seconds: 2, experiment }))
      save('.release.json', JSON.stringify({ app, call, state: 'STOPPED', tasks: 0 }))
      onLine('{"stage":"finished"}')
      return { exitCode: 0, stderr: '' }
    },
  })
}
