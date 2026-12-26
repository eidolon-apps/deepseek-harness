/**
 * Opt-in, synthetic integration against a connected Eidolon development site. Build the root workspace and
 * pack the Eidolon plugin first. Use an empty SDK home for each new package, separate from the signed-in CLI.
 *
 *   export EIDOLON_LIVE_SDK="$(mktemp -d)" EIDOLON_LIVE_INFRA="<connected plugin home>"
 *   DSH_HOME="$EIDOLON_LIVE_SDK" pnpm dsh plugin --profile sdk add "<absolute path to the plugin tgz>"
 *   node eidolon/evals/live/run.mjs --reports --compute
 *   node eidolon/evals/live/run.mjs --projects --reports --compute
 *   node eidolon/evals/live/run.mjs --projects --gpu --compute
 *   node eidolon/evals/live/run.mjs --projects --resume "<stopped synthetic SDK home>" --compute
 *   node eidolon/evals/live/run.mjs --lose-receipt --reload --compute
 *   node eidolon/evals/live/run.mjs --cancel --compute
 *
 * --projects creates two Playground projects across three SDK Sessions, explicitly sends the target on each
 * tool turn, and checks the same published history via a second Session after a real Host restart.
 * Without --compute the script checks Connect and writes the plan or measures the local constant baseline.
 * --compute answers one DSH confirmation per synthetic order. Reports use two CPU functions per item (120 s each).
 * The two reports must reload with independently checked counts after reconnecting to the same calls.
 * Classifier training and acceptance allow five minutes. --lose-receipt sets aside the test's own call file
 * after shutdown and checks recovery via the volume. --reload requests a separate 120 s CPU inference check.
 * --cancel tests train_stop and Job cancellation on separate active two-minute CPU runs.
 * --gpu uses a CPU teacher, explicitly reviews synthetic examples, trains a small rank-three GPU adapter,
 * then reloads the weights and scores a sealed challenge in separate CPU functions. No model is deployed.
 * --resume copies a stopped synthetic SDK home under the new SDK installation and reuses the original working
 * directory for read-only access to the dataset. Only resume your own test after its Host exits. Reconcile the
 * existing GPU receipt via train_status, then run the separate CPU verification. No new training is authorized.
 * Expect only stopped apps with zero tasks. Synthetic projects, private orders and volumes remain for inspection.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import * as gpu from './gpu/scenario.mjs'

const need = name => {
  assert(process.env[name], `Set ${name}`)
  return resolve(process.env[name])
}
const { values: flags } = parseArgs({
  options: {
    projects: { type: 'boolean' }, compute: { type: 'boolean' }, reports: { type: 'boolean' }, cancel: { type: 'boolean' },
    'lose-receipt': { type: 'boolean' }, reload: { type: 'boolean' }, gpu: { type: 'boolean' }, resume: { type: 'string' },
  },
})
assert(!(flags.cancel && flags.reports), 'Choose one scenario')
const prior = flags.resume === undefined ? undefined : realpathSync(flags.resume)
if (prior) assert(!flags.gpu && /[/\\]live-[a-zA-Z0-9]{6}$/u.test(prior), 'Choose only --resume with a stopped live test home')
const student = flags.gpu || Boolean(prior)
if (student) {
  assert(flags.compute && flags.projects, 'The GPU case requires --projects --compute')
  assert(!(flags.reports || flags.cancel || flags.reload || flags['lose-receipt']), 'The GPU case includes its own reload')
}
assert(!(flags.cancel || flags.reports) || !(flags.reload || flags['lose-receipt']), 'Choose a classifier or a report scenario')
const source = need('EIDOLON_LIVE_SDK')
const connected = need('EIDOLON_LIVE_INFRA')
const cli = join(connected, 'cli', 'bin', 'eidolon')
const data = file => JSON.parse(readFileSync(file, 'utf8'))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const site = data(join(connected, 'site.json'))
assert(!existsSync(join(source, 'eidolon-infra')), 'Use an isolated SDK home')
assert(site.tunnel_domain || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(site.server_url).hostname), 'Development sites only')
const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, EIDOLON_HOME: connected }
function eidolon(args) {
  try {
    return execFileSync(cli, args, { env, encoding: 'utf8', stdio: 'pipe' })
  } catch (_failure) {
    throw new Error('Eidolon CLI operation failed. Check Connect and the current test app before retrying.')
  }
}
const account = JSON.parse(eidolon(['auth', 'status']))
assert(account.state === 'connected' && account.workspace, 'Sign in with Connect first')
const root = realpathSync(mkdtempSync(join(source, 'live-')))
const profile = join(root, 'profiles/sdk')
cpSync(join(source, 'profiles/sdk'), profile, { recursive: true })
const plugin = join(profile, 'node_modules/@eidolon-apps/dsh-infra')
console.log('Isolated SDK home', root)
env.EIDOLON_LIVE_STEP = join(root, 'step.json')
if (flags.projects) env.EIDOLON_LIVE_PROJECTS = '1'
const project = join(prior ?? root, 'project')
const orders = join(root, 'orders')
const patch = join(root, 'patch.yml')
const isolated = join(root, 'infra')
const python = join(plugin, 'python')
const wheel = readdirSync(join(python, 'dist')).find(file => file.endsWith('.whl'))
const hash = digest(Buffer.concat([readFileSync(join(python, 'dist', wheel)), readFileSync(join(python, 'requirements.lock'))]))
assert(hash === readFileSync(join(connected, 'cli/installed'), 'utf8'), 'The connected CLI must match the packaged plugin')
let playground
if (prior) {
  const { playground: saved, resume } = data(join(prior, 'step.json'))
  const { sessions, workspaceId, a, b } = saved ?? resume
  assert.equal(sessions.length, 3)
  for (const id of sessions) assert.match(id, /^session-[a-f0-9]{32}$/u)
  for (const id of [workspaceId, a, b]) assert.match(id, /^[a-f0-9-]{36}$/u)
  assert(isDeepStrictEqual(site, data(join(prior, 'infra/site.json'))), 'Wrong connected site')
  playground = { sessions, workspaceId, a, b }
  for (const item of ['data/eidolon/projects.sqlite', 'sessions', 'storages', 'orders', 'holdout.json']) {
    cpSync(join(prior, item), join(root, item), { recursive: true, filter: path => {
      assert.equal(path, realpathSync(path), 'Expected an isolated test directory without symlinks')
      return true
    } })
  }
} else mkdirSync(project)
mkdirSync(join(isolated, 'cli/bin'), { recursive: true })
copyFileSync(join(connected, 'cli/installed'), join(isolated, 'cli/installed'))
symlinkSync(cli, join(isolated, 'cli/bin/eidolon'))
writeFileSync(patch, [
  '- id: eidolon-infra', '  config:', '    home: ' + JSON.stringify(isolated),
  ...Object.entries(site).map(([key, value]) => `    ${key.replace(/_(.)/gu, (_, c) => c.toUpperCase())}: ${JSON.stringify(value)}`),
  '- id: eidolon-train', '  config:', '    home: ' + JSON.stringify(orders), '    reportSeconds: 120',
  '- insert:', '    - id: eidolon-live-adapter', '      name: ' + JSON.stringify(join(import.meta.dirname, 'adapter.mjs')), '',
].join('\n'), { mode: 0o600 })

let inspect
function step(value) {
  writeFileSync(env.EIDOLON_LIVE_STEP, JSON.stringify(value), { mode: 0o600 })
}

async function projectSession(harness) {
  const sessions = playground
    ? await Promise.all(playground.sessions.map(id => harness.resumeSession(id)))
    : Array.from({ length: 3 }, () => harness.session())
  const ids = sessions.map(session => session.id)
  const fixture = async action => {
    const id = randomUUID()
    step({ id, playground: { action, sessions: ids, ...playground } })
    const { finalResponse } = await sessions[0].run(id)
    assert(finalResponse?.trim(), `No reply from project fixture '${action}'. Check the SDK Host diagnostics, project service and SQLite writer lock.`)
    let reply
    try { reply = JSON.parse(finalResponse) } catch (cause) {
      throw new Error(`Invalid project fixture reply to '${action}'. Check the SDK Host diagnostics.`, { cause })
    }
    assert(!reply.failure, `Project fixture '${action}' failed: ${reply.failure}. Check the SDK Host diagnostics.`)
    return reply
  }
  if (!playground) {
    for (const session of sessions) assert.equal(realpathSync(await session.getWorkingDirectory()), realpathSync(project))
    playground = { sessions: ids, ...await fixture('prepare') }
    console.log('Created projects A and B with four links across three Sessions')
  }
  inspect = async () => {
    const state = await waitFor('stable project revision', async () => {
      const value = await fixture('read')
      return value.changed ? undefined : value
    }, 30)
    assert.equal(state.revision, state.history.length + 1, 'Only one link changed A outside the content history')
    assert(!existsSync(join(project, '.eidolon/project.jsonl')), 'A Playground operation wrote to the C1 folder')
    return state
  }
  const current = await inspect()
  console.log('Verified S2 target A, independent project B and S1 access to A', { revision: current.revision, decisions: current.history.length })
  return sessions[1]
}

async function host(test) {
  const harness = new DeepSeekHarness({
    profile: 'sdk', dshHome: root, cwd: project, processCwd: project, patches: [patch], env,
    provider: 'eidolon-live', model: 'script', approvalRequests: true, initializeTimeoutMs: 120_000, shutdownTimeoutMs: 15_000,
  })
  let permission
  try {
    harness.client.start()
    harness.client.onRequest(async (method, params) => {
      assert(!prior, 'Never grant approval during recovery')
      assert.equal(method, 'approval/request')
      assert(permission && params.toolName === permission.tool)
      const reason = params.reason ?? ''
      let required = flags.reports
        ? ['refunds.csv', permission.args.id, '2 CPU', '4096 MiB', '120 s', 'No training', account.workspace]
        : ['200 rows of tickets.csv', 'CPU only', flags.cancel ? '2 minutes' : '5 minutes', account.workspace]
      if (student) {
        required = permission.tool === 'train_review'
          ? ['Allow student use', proposal.teacher.model, 'v1', 'support ticket', 'Training needs separate approval']
          : ['12000 rows of tickets.csv', '1 GPU', '8 GiB', '5 minutes', 'rank-three', account.workspace]
      }
      if (flags.projects) required.push(playground.a)
      assert(required.every(value => reason.includes(value)), 'The approval differs from the requested synthetic test')
      permission = undefined
      console.log('Approved once', params.toolName)
      return { outcome: 'allowed-once' }
    })
    const session = flags.projects ? await projectSession(harness) : harness.session()
    await test(async (tool, args = {}, approve = false) => {
      if (prior) assert(!approve && ['train_status', 'train_verify'].includes(tool), 'Recovery cannot submit work')
      permission = approve ? { tool, args } : undefined
      const id = randomUUID()
      let prompt = id
      if (flags.projects && tool !== 'job_kill') {
        const { revision } = await inspect()
        args = { ...args, projectId: playground.a, projectRevision: revision }
        prompt += ` projectId=${playground.a} projectRevision=${revision}`
      }
      step({ tool, args, id, prompt, resume: playground })
      const result = await session.run(prompt)
      const calls = result.events.filter(e => e.type === 'tool/call')
      const answer = result.events.find(e => e.type === 'tool/result')?.data.message
      assert(calls.length === 1 && calls[0].data.name === tool && answer && !answer.isError, `Failed ${tool}`)
      assert.equal(permission, undefined, 'Expected a confirmation card')
      console.log('Completed', tool)
      if (tool === 'job_kill') return answer.content[0].text
      return JSON.parse(answer.content[0].text)
    })
    if (flags.projects) await inspect()
  } finally {
    await harness.close()
  }
}

async function waitFor(task, read, seconds = 300) {
  const until = Date.now() + seconds * 1000
  while (Date.now() < until) {
    const value = await read()
    if (value) return value
    await sleep(1000)
  }
  throw new Error('Timeout waiting for ' + task)
}

const proposal = flags.gpu ? gpu.prepare({ root, project, plugin, eidolon }) : undefined
if (!student) {
  const rows = Array.from({ length: 200 }, (_, i) => i % 2 === 0 ? `printer jam ticket ${i},hardware` : `password reset request ${i},account`)
  writeFileSync(join(project, 'tickets.csv'), ['text,label', ...rows, ''].join('\n'))
}
const record = () => readFileSync(join(project, '.eidolon/project.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
const orderFile = (id, suffix) => join(orders, flags.projects ? playground.a : record()[0].id, id + suffix)

const terminal = item => ['done', 'failed', 'stopped'].includes(item?.status) ? item : undefined
async function finalRun(id) {
  if (flags.projects) return terminal((await inspect()).snapshot.runs.find(run => run.id === id))
  return record().find(e => e.kind === 'end' && e.id === id)
}

let original
if (prior) {
  const order = data(orderFile('run-1', '.json'))
  const identity = JSON.parse(eidolon(['python', join(plugin, 'train/identity.py')]))
  assert(isDeepStrictEqual(order.identity, identity), 'Reconnect to the workspace that submitted this order')
  assert.equal(order.run, 'run-1')
  assert.equal(order.gpus, 1)
  assert.equal(order.volume, 'eidolon-train-' + playground.a)
  assert.equal(order.artifact, 'weights.json')
  for (const file of ['fields.py', 'predict.py', 'requirements.txt', 'train.py']) {
    assert(order.code[file] === readFileSync(join(import.meta.dirname, 'gpu/student', file), 'utf8'), 'Unexpected student code')
  }
  assert(!existsSync(orderFile('run-1', '.verification.json')), 'An independent report already exists')
  assert.match(data(orderFile('run-1', '.result.json')).weights, /^[a-f0-9]{64}$/u)
  released('run-1')
  const release = data(orderFile('run-1', '.release.json'))
  assert(release.app === readFileSync(orderFile('run-1', '.app'), 'utf8'))
  assert.deepEqual(release.inputs, ['SUCCESS'])
  original = release.call
} else if (!flags.reports) await host(async call => {
  const columns = { input: ['text'], answer: 'label' }
  await call('train_inspect', { file: 'tickets.csv', ...columns })
  const brief = await call('train_brief', {
    ...proposal ?? {
      goal: 'Route synthetic tickets',
      method: { summary: 'Synthetic ticket routing', template: 'text-classify-small', gpus: 0 },
    },
    data: 'tickets.csv', ...columns, main: { metric: 'wrong' },
    limits: [{ metric: 'wrong', max: student ? 5 : 15, chosen_by: 'agent' }], minutes: 5,
  })
  if (student) {
    assert.equal(brief.open.length, 1)
    assert.match(brief.open[0], /train_review/u)
    const review = await call('train_review', {
      version: brief.version, decision: 'accept', reason: 'Scripted review of synthetic examples for an isolated GPU test.',
    }, true)
    assert.equal(review.trainingStarted, false)
    assert.equal(review.decision, 'accept')
    assert.equal((await inspect()).snapshot.runs.length, 0)
  } else assert.deepEqual(brief.open, [])
  const baseline = await call('train_baseline', student ? { kind: 'column', column: 'current' } : { kind: 'constant', answer: 'hardware' })
  console.log('Self-test baseline', baseline.main)
  if (!flags.compute) return
  if (flags.cancel) {
    const path = join(project, 'text-classify-small/train.py')
    writeFileSync(path, 'import time\ntime.sleep(45)\n' + readFileSync(path, 'utf8'))
    for (const action of ['train_stop', 'job_kill']) {
      const { version } = await call('train_brief', { minutes: 2, method: { summary: 'Synthetic cancellation test via ' + action } })
      const { run, job } = await call('train_run', { version }, true)
      await waitFor('site receipt', () => existsSync(orderFile(run, '.call')))
      await waitFor('active container', async () => {
        const status = await call('train_status', { run })
        if (status.detail.stage === 'training') return true
        await sleep(3500)
      }, 90)
      if (action === 'train_stop') assert((await call(action, { run })).stopped)
      else await call(action, { job_id: job })
      const end = await waitFor('release', () => finalRun(run), 120)
      assert.equal(end.status, 'stopped')
      released(run)
    }
    return
  }
  const { run } = await call('train_run', { version: 1 }, true)
  await waitFor('submission', () => existsSync(orderFile(run, '.call')) || finalRun(run), student ? 1800 : 300)
  assert(existsSync(orderFile(run, '.call')), 'No remote receipt')
  original = readFileSync(orderFile(run, '.call'), 'utf8')
  console.log('Call received', digest(original).slice(0, 10))
})
if (original && flags['lose-receipt']) {
  assert(flags.projects ? !existsSync(orderFile('run-1', '.result.json')) : !record().some(e => e.kind === 'end'), 'Run finished before disconnection')
  renameSync(orderFile('run-1', '.call'), orderFile('run-1', '.saved'))
}
if (original) await host(async call => {
  await waitFor('original call', async () => {
    await call('train_status')
    if (existsSync(orderFile('run-1', '.call'))) return true
    await sleep(3500)
  })
  const end = await waitFor('training', () => finalRun('run-1'), student ? 2400 : 300)
  assert.equal(end.status, 'done')
  assert(original === readFileSync(orderFile('run-1', '.call'), 'utf8'))
  if (flags.projects) {
    const { snapshot, history } = await inspect()
    assert.equal(snapshot.runs.length, 1)
    assert.equal(history.length, student ? 7 : 6, 'Expected project, brief, optional review, baseline, order, site acknowledgement and result')
  } else {
    assert.equal(record().filter(e => e.kind === 'run').length, 1)
    assert.equal(record().filter(e => e.kind === 'submitted').length, 1)
  }
  released('run-1')
  const { detail } = await call('train_status')
  assert(detail.acceptance.main.of > 0)
  if (!student) assert.equal(detail.acceptance.main.errors, 0)
  assert.equal(detail.acceptance.main.of, detail.baseline_on_acceptance.main.of)
  console.log('Acceptance', detail.acceptance.main, detail.baseline_on_acceptance.main)
  if (!prior) await call('train_errors')
})
if (student) {
  const scores = gpu.verify({ root, order: orderFile('run-1', '.json'), plugin, eidolon })
  await host(async call => {
    await call('train_verify', { run: 'run-1' })
    const { snapshot, history } = await inspect()
    assert.equal(history.length, 8)
    const { review, evaluation } = snapshot.learning
    assert.equal(review.decision, 'accept')
    assert.equal(evaluation.rows, scores.candidate.inputs)
    for (const name of ['baseline', 'candidate']) {
      assert.equal(evaluation.whole[name], scores[name].whole_errors)
      assert.equal(evaluation.critical[name], scores[name].unsupported_paid)
    }
    if (scores.candidate.unsupported_paid > 0) assert.equal(evaluation.verdict, 'blocked')
    console.log('Saved independent evaluation', evaluation.verdict, evaluation.critical)
  })
}
if (original && flags.reload) {
  const result = JSON.parse(eidolon(['python', join(import.meta.dirname, 'reload.py'), orderFile('run-1', '.json'), join(plugin, 'train')]))
  assert.deepEqual(result.answers, ['hardware', 'account'])
  console.log('Independent inference', result)
}

function released(id) {
  const receipt = data(orderFile(id, '.release.json'))
  assert.equal(receipt.state, 'STOPPED')
  assert.equal(receipt.tasks, 0)
  assert(receipt.call === readFileSync(orderFile(id, '.call'), 'utf8'))
  console.log('Release confirmed', digest(receipt.call).slice(0, 10), receipt.inputs, receipt.state, receipt.tasks)
}

if (flags.reports) {
  const items = [
    { id: 'policy', title: '核对退款政策', question: '检索结果是否符合当前政策？', current: 'retrieved', answer: 'policy' },
    { id: 'handover', title: '检查转人工记录', question: '应转人工的工单是否正确转交？', current: 'route', answer: 'expected' },
  ]
  const synthetic = Array.from({ length: 12000 }, (_, i) => [
    'ticket-' + i, 'valid', i % 12 ? 'valid' : 'expired', 'human', i % 20 ? 'human' : 'automatic',
  ].join(','))
  writeFileSync(join(project, 'refunds.csv'), [
    'ticket,policy,retrieved,expected,route', ...synthetic, synthetic[1], ',valid,valid,human,human',
    'a,valid,valid,human,human', 'a,valid,expired,human,human', 'b,valid,valid,human,human',
    'b,expired,valid,automatic,human', 'c,valid,,human,human', '',
  ].join('\n'))
  const submitted = new Map()
  await host(async call => {
    const proposal = await call('train_plan', {
      revision: 0, goal: '分别核对合成工单的政策和转人工记录，只评测，不训练。',
      items: items.map(item => ({
        ...item, unit: '一张工单', criteria: '逐单与现有标签比较，未作答记为不一致。', deliverable: 'baseline',
        files: ['refunds.csv'], input: ['ticket'],
      })),
      selectedIds: items.map(item => item.id),
    })
    assert.equal(proposal.revision, 1)
    if (!flags.compute) return
    for (const { id } of items) {
      const { item } = await call('train_report', { id, version: 1, action: 'start' }, true)
      submitted.set(id, item.run)
    }
    for (const [id, run] of submitted) {
      await waitFor(id + ' submission', () => existsSync(orderFile(run, '.call')))
      console.log('Site receipt', id, digest(readFileSync(orderFile(run, '.call'))).slice(0, 10))
    }
  })
  if (submitted.size) await host(async call => {
    for (const [id] of submitted) {
      const { item } = await call('train_report', { id, version: 1, action: 'read' })
      if (item.status === 'pending') await call('train_report', { id, version: 1, action: 'follow' })
    }
    for (const [id, run] of submitted) {
      const end = await waitFor(id + ' report', async () => {
        if (flags.projects) return terminal((await inspect()).snapshot.plan.items.find(item => item.id === id && item.run === run))
        return record().find(e => e.kind === 'report-end' && e.run === run)?.outcome
      }, 180)
      released(run)
      assert.equal(end.status, 'done')
      const { item } = await call('train_report', { id, version: 1, action: 'read' })
      const { rows, kept, duplicates, conflicts, missing, wrong, correct, compared, reloaded } = item.report
      const expected = id === 'policy' ? [12001, 1, 4, 1001] : [12002, 2, 2, 600]
      assert.deepEqual([kept, duplicates, conflicts, wrong], expected)
      assert.equal(rows, 12007)
      assert.equal(missing, 1)
      assert.equal(compared, kept)
      assert.equal(correct, compared - wrong)
      assert.equal(reloaded, true)
      console.log(id, { rows, kept, duplicates, conflicts, missing, wrong, correct, compared, reloaded, digest: item.report.digest })
    }
    if (flags.projects) {
      const { history, snapshot } = await inspect()
      assert.equal(history.length, 6, 'Expected project, plan, two orders and two receipts')
      assert.equal(snapshot.state, 'empty', 'No classifier was trained')
      assert.equal(snapshot.plan.items.length, 2)
      assert.equal(new Set(snapshot.plan.items.map(item => item.run)).size, 2)
      console.log('Verified two independent report versions and an unchanged project B')
    } else {
      assert.equal(record().filter(e => e.kind === 'report').length, 2)
      assert(!record().some(e => e.kind === 'run'))
    }
  })
}

if (flags.projects && !flags.compute) await host(async () => {
  const { history, snapshot } = await inspect()
  assert.equal(history.length, flags.reports ? 2 : 3)
  if (flags.reports) assert.equal(snapshot.plan.items.length, 2)
  else assert.equal(snapshot.project.version, 1)
  console.log('Reopened published project without compute')
})
