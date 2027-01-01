/**
 * Scripted Infra site. It answers the plugin's own launcher commands from a plan and never runs a program or opens a connection.
 * Its folder holds `plan.json` with one result per submitted order, `open` with the number of answers it may give so far,
 * `calls.jsonl` with every command, and the saved results under `volume/<run>/`.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const ACCOUNT = { site: 'example.invalid', workspace: 'synthetic', user: 'fixture', environment: 'test' }
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const rows = path => existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []

/** @param ctx - Host context with the account plugin disabled. */
export function apply(ctx) {
  const folder = process.env.EIDOLON_REPLAY_SITE
  const at = (...names) => join(folder, ...names)
  const answers = () => existsSync(at('open')) ? Number(readFileSync(at('open'), 'utf8')) : 0
  const started = () => rows(at('calls.jsonl')).filter(row => row.action === 'start')

  /** Write what the launcher leaves beside an order that ended. */
  function finish(order, { metrics = {}, outputs = {}, samples, log = '', failure, seconds = 9 }, file) {
    const saved = { ...Object.keys(metrics).length && { 'metrics.json': JSON.stringify(metrics) }, ...outputs, ...samples && { 'samples.jsonl': samples.map(row => JSON.stringify(row)).join('\n') + '\n' } }
    const files = Object.entries(saved).map(([path, text]) => {
      const target = at('volume', order.run, path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, text)
      return { path, bytes: Buffer.byteLength(text), digest: createHash('sha256').update(text).digest('hex') }
    })
    const save = (suffix, text) => writeFileSync(file(suffix), text, { flag: 'wx', mode: 0o600 })
    if (log) save('.log', log)
    if (samples) save('.samples.jsonl', saved['samples.jsonl'])
    save('.result.json', JSON.stringify({
      run: order.run, local: order.local, seconds, ...failure && { failure },
      result: {
        files, missing: order.spec.outputs.filter(path => saved[path] === undefined), reloaded: true,
        metrics: Object.entries(metrics).map(([name, value]) => ({ name, value })), ...samples && { samples: samples.length },
      },
    }))
    save('.release.json', JSON.stringify({ app: readFileSync(file('.app'), 'utf8'), call: readFileSync(file('.call'), 'utf8'), state: 'STOPPED', tasks: 0 }))
  }

  async function launch(action, path, { onLine, signal }) {
    const order = json(path)
    const say = stage => onLine(JSON.stringify({ stage }))
    if (action === 'fetch') {
      for (const [index, row] of order.files.entries()) copyFileSync(at('volume', order.run, row.path), join(dirname(path), String(index)))
      say('finished')
      return 0
    }
    assert(['start', 'follow'].includes(action), 'Unexpected command ' + action)
    const file = suffix => path.replace(/\.json$/u, suffix)
    const number = started().findIndex(row => row.run === order.run)
    const plan = json(at('plan.json'))
    // A lost connection uses up one answer, and the result needs the next one.
    const turn = number + 1 + plan.slice(0, number).filter(row => row.lost).length
    const { lost, ...result } = plan[number]
    if (action === 'start') {
      for (const [suffix, text] of [['.submitting', 'request'], ['.app', `ap-${order.run}`], ['.call', `fc-${order.run}`]]) writeFileSync(file(suffix), text, { flag: 'wx', mode: 0o600 })
      for (const stage of ['deployed', 'submitting', 'submitted', 'executing']) say(stage)
      while (answers() < turn) await sleep(20, undefined, { signal })
      if (lost) return 1
    } else if (answers() < turn + 1) {
      say('unreachable')
      return 1
    }
    finish(order, result, file)
    say('finished')
    return 0
  }

  ctx.provide('eidolonInfra', {
    available: () => true,
    async python([program, action, path], options) {
      const command = basename(program) === 'identity.py' ? { action: 'identity' } : { action, run: json(path).run }
      appendFileSync(at('calls.jsonl'), JSON.stringify(command) + '\n')
      if (command.action === 'identity') {
        options.onLine(JSON.stringify(ACCOUNT))
        return { exitCode: 0, stderr: '' }
      }
      assert.equal(basename(program), 'launch.py')
      return { exitCode: await launch(action, path, options), stderr: '' }
    },
  })
}
