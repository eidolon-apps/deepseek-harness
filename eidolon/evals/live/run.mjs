/**
 * Opt-in integration against a connected Eidolon development site. Build the root workspace and
 * pack the Eidolon plugin first. Use an empty SDK home for each new package, separate from the signed-in CLI.
 *
 *   export EIDOLON_LIVE_SDK="$(mktemp -d)" EIDOLON_LIVE_INFRA="<connected plugin home>"
 *   DSH_HOME="$EIDOLON_LIVE_SDK" pnpm dsh plugin --profile sdk add "<absolute path to the plugin tgz>"
 *   node eidolon/evals/live/run.mjs --reports --compute
 *   node eidolon/evals/live/run.mjs --projects --reports --compute
 *   node eidolon/evals/live/run.mjs --projects --isolation
 *   node eidolon/evals/live/run.mjs --projects --reports --compute --resume "<closed SDK home>"
 *   node eidolon/evals/live/run.mjs --projects --gpu --compute
 *   node eidolon/evals/live/run.mjs --projects --gpu --compute --llm "<prepared reviews directory>"
 *   node eidolon/evals/live/run.mjs --projects --gpu --compute --llm "<prepared reviews directory>" --delivery run-1
 *   node eidolon/evals/live/run.mjs --projects --compute --llm "<prepared reviews directory>" --resume "<closed SDK home>"
 *   node eidolon/evals/live/run.mjs --projects --resume "<stopped synthetic SDK home>" --compute
 *   node eidolon/evals/live/run.mjs --lose-receipt --reload --compute
 *   node eidolon/evals/live/run.mjs --cancel --compute
 *
 * --isolation checks concurrent edits and revocation with a second owner, then forks the restored Session.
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
 * --llm requires the verified public reviews produced by llm/prepare.py. It approves each teacher review and
 * training request in the test adapter, fine-tunes two methods on one split (15 min for UCI, 30 for Amazon Polarity) and
 * reloads each checkpoint on a separate GPU worker. No human review is claimed.
 * Only --delivery run-1 or --delivery run-2 authorizes a private function on a fresh --llm test. The selected
 * student must pass its independent check. The script approves trial, deployment, invocation and stop separately.
 * It sends only fixed synthetic reviews. An uncertain result requires checking the original app before any retry.
 * Test this sequence offline with node --test eidolon/evals/live/llm/delivery.test.mjs.
 * --resume copies a closed SDK home under the new SDK installation and reuses its original working directory
 * for read-only access. Only resume your own test after its Host exits. With --llm the first run must already
 * be verified. Follow only the second call and independently reload it. Never approve or start training.
 * With --reports, validate both original calls before following any pending receipt. No new approvals or orders.
 * Expect only stopped apps with zero tasks. Synthetic projects, private orders and volumes remain for inspection.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import * as gpu from './gpu/scenario.mjs'
import * as llm from './llm/scenario.mjs'
import { checkDelivery } from './llm/delivery.mjs'

const need = name => {
  assert(process.env[name], `Set ${name}`)
  return resolve(process.env[name])
}
const { values: flags } = parseArgs({
  options: {
    projects: { type: 'boolean' }, isolation: { type: 'boolean' }, compute: { type: 'boolean' }, reports: { type: 'boolean' }, cancel: { type: 'boolean' },
    'lose-receipt': { type: 'boolean' }, reload: { type: 'boolean' }, gpu: { type: 'boolean' }, llm: { type: 'string' },
    delivery: { type: 'string' }, resume: { type: 'string' },
  },
})
if (flags.delivery !== undefined) {
  assert(flags.projects && flags.compute && flags.gpu && flags.llm && flags.resume === undefined
    && ['run-1', 'run-2'].includes(flags.delivery), 'Use --delivery run-1 or run-2 only with a fresh --projects --compute --gpu --llm test')
}
if (flags.isolation) assert(flags.projects && Object.keys(flags).length === 2, 'Use --projects --isolation alone on a fresh SDK home')
if (flags.llm !== undefined) assert((flags.gpu || flags.resume) && flags.llm, 'Specify --gpu or --resume with the prepared public sample directory')
assert(!(flags.cancel && flags.reports), 'Choose one scenario')
const prior = flags.resume === undefined ? undefined : realpathSync(flags.resume)
if (prior) assert(!flags.gpu && /[/\\]live-[a-zA-Z0-9]{6}$/u.test(prior), 'Choose only --resume with a stopped live test home')
const resumeReports = Boolean(prior && flags.reports)
if (resumeReports) assert(flags.compute && flags.projects && !flags.llm, 'Report recovery requires --projects --reports --compute without --llm')
const student = flags.gpu || (Boolean(prior) && !resumeReports)
function checkClosed(home) {
  const db = join(home, 'data/eidolon/projects.sqlite')
  if (existsSync(db + '.lock')) {
    const pid = Number(readFileSync(db + '.lock', 'utf8').trim())
    assert(Number.isSafeInteger(pid) && pid > 0, 'Cannot identify the SDK writer')
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'Close the original SDK Host before recovery')
  }
  assert(!existsSync(db + '-wal') || statSync(db + '-wal').size === 0, 'The original SQLite database has an uncheckpointed WAL')
  return digest(readFileSync(db))
}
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
const closedDigest = prior && checkClosed(prior)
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
// The scripted adapter can replay the complete Session but cannot summarize it during compaction.
if (flags.delivery) env.EIDOLON_LIVE_CONTEXT = process.env.EIDOLON_LIVE_CONTEXT ?? '1000000'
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
  const { sessions, workspaceId, a, b, proposal } = saved ?? resume
  assert.equal(sessions.length, 3)
  for (const id of sessions) assert.match(id, /^session-[a-f0-9]{32}$/u)
  for (const id of [workspaceId, a, b]) assert.match(id, /^[a-f0-9-]{36}$/u)
  assert(isDeepStrictEqual(site, data(join(prior, 'infra/site.json'))), 'Wrong connected site')
  playground = { sessions, workspaceId, a, b, ...resumeReports && proposal ? { proposal } : {} }
  const copies = ['data/eidolon/projects.sqlite', 'sessions', 'storages', 'orders']
  if (!resumeReports) copies.push('holdout.json')
  for (const item of copies) {
    cpSync(join(prior, item), join(root, item), { recursive: true, filter: path => {
      assert.equal(path, realpathSync(path), 'Expected an isolated test directory without symlinks')
      return !basename(path).endsWith('.lock')
    } })
  }
  assert.equal(checkClosed(prior), closedDigest, 'Original project database changed during recovery')
  assert.equal(checkClosed(root), closedDigest, 'Copied project database differs from the source')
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
    step({ id, playground: { action, sessions: ids, reviews: Boolean(flags.llm), ...flags.isolation && { isolation: true }, ...playground } })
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
    if (flags.isolation) {
      assert.equal(playground.isolation, 'verified')
      console.log('Checked two independent owners, conflicting saves and moves, retries and revoked access on project C')
    }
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
  if (flags.isolation && current.history.length > 1) {
    const fork = await fixture('fork')
    assert(fork.inherited > 0 && fork.version === current.snapshot.project.version)
    console.log('Checked inherited history, read-only brief and a separate unlinked board after a native fork')
  }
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
      if (permission.tool === 'train_deliver') {
        assert(flags.delivery && flags.delivery === permission.args.run && typeof permission.approve === 'function')
        assert.equal(params.sessionId, playground.sessions[1])
        assert.equal(params.callId, permission.id)
        assert(reason.includes(playground.a + ' · r' + permission.args.projectRevision + '. '))
        permission.approve(reason)
        required = []
      } else if (student) {
        const { version } = permission.args
        const { teacher, method, minutes = 5 } = proposals[version - 1]
        required = permission.tool === 'train_review'
          ? ['Allow student use', teacher.model, 'v' + version, 'disagreements', 'Training needs separate approval']
          : ['Train version ' + version, (flags.llm ? reviews.rows : 12000) + ' rows of tickets.csv', '1 GPU',
            method.memory_gib + ' GiB', minutes + ' minutes', method.summary, account.workspace]
        if (flags.llm && permission.tool === 'train_review') required.push(teacher.inputSource, method.summary)
      }
      if (flags.projects) required.push(playground.a)
      assert(required.every(value => reason.includes(value)), 'The approval differs from the requested test')
      permission = undefined
      console.log('Approved once', params.toolName)
      return { outcome: 'allowed-once' }
    })
    const session = flags.projects ? await projectSession(harness) : harness.session()
    await test(async (tool, args = {}, approve = false) => {
      if (resumeReports) {
        assert(!approve && tool === 'train_report' && ['read', 'follow'].includes(args.action)
          && args.version === 1 && ['policy', 'handover'].includes(args.id), 'Recovery can only read or follow original report items')
      } else if (prior) assert(!approve && ['train_status', 'train_verify'].includes(tool), 'Recovery cannot submit work')
      const id = randomUUID()
      let prompt = id
      if (flags.projects && tool !== 'job_kill') {
        const { revision } = await inspect()
        args = { ...args, projectId: playground.a, projectRevision: revision }
        prompt += ` projectId=${playground.a} projectRevision=${revision}`
      }
      permission = approve ? { tool, args, id, approve } : undefined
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

const gpuProfile = flags.llm ? llm : gpu
const reviews = flags.llm ? llm.prepare({ root, project, plugin, eidolon, folder: flags.llm, recovering: Boolean(prior) }) : undefined
const proposals = reviews?.proposals ?? []
if (flags.gpu && !reviews) proposals.push(gpu.prepare({ root, project, plugin, eidolon }))
if (!student && !flags.reports) proposals.push(undefined)
if (!student && !resumeReports) {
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

for (const [index, proposal] of proposals.entries()) {
  const version = index + 1
  const runId = 'run-' + version
  let original
  if (prior && flags.llm) {
    if (index === 0) continue
    original = llm.resume({ root, plugin, eidolon, proposals, projectId: playground.a })
    console.log('Resuming second call only', digest(original).slice(0, 10))
  } else if (prior) {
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
      limits: [{ metric: 'wrong', max: student ? 5 : 15, chosen_by: 'agent' }], minutes: proposal?.minutes ?? 5,
    })
    assert.equal(brief.version, version)
    if (student) {
      assert.equal(brief.open.length, 1)
      assert.match(brief.open[0], /train_review/u)
      const review = await call('train_review', {
        version, decision: 'accept',
        reason: flags.llm ? 'Scripted disagreement sampling on public product reviews. No human decision.' : 'Scripted review of synthetic examples for an isolated GPU test.',
      }, true)
      assert.equal(review.trainingStarted, false)
      assert.equal(review.decision, 'accept')
      assert.equal((await inspect()).snapshot.runs.length, index)
      if (flags.llm) {
        const { compared, disagreements, sampledDisagreements } = review.coverage
        assert(compared > 0 && disagreements > 0 && sampledDisagreements > 0)
        console.log('Disagreement sample', review.coverage)
      }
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
    const { run } = await call('train_run', { version }, true)
    assert.equal(run, runId)
    await waitFor('submission', () => existsSync(orderFile(run, '.call')) || finalRun(run), student ? 1800 : 300)
    assert(existsSync(orderFile(run, '.call')), 'No remote receipt')
    original = readFileSync(orderFile(run, '.call'), 'utf8')
    console.log('Call received', digest(original).slice(0, 10))
  })
  if (original && flags['lose-receipt']) {
    assert(flags.projects ? !existsSync(orderFile(runId, '.result.json')) : !record().some(e => e.kind === 'end'), 'Run finished before disconnection')
    renameSync(orderFile(runId, '.call'), orderFile(runId, '.saved'))
  }
  if (original) await host(async call => {
    if (prior && flags.llm) {
      const { snapshot, history } = await inspect()
      assert.equal(snapshot.runs.length, 2)
      assert.equal(snapshot.runs.find(row => row.id === 'run-1')?.status, 'done')
      assert(history.some(row => row.kind === 'evaluation' && row.runId === 'run-1'), 'First run was not verified')
      assert.equal(snapshot.learning.callDigest, proposal.teacher.callDigest)
      assert.equal(snapshot.learning.sourceDigest, proposal.teacher.sourceDigest)
    }
    await waitFor('original call', async () => {
      const { detail } = await call('train_status', { run: runId })
      assert.equal(detail.run, runId)
      if (existsSync(orderFile(runId, '.call'))) return true
      await sleep(3500)
    })
    let rechecked = false
    let detached
    const end = await waitFor('training', async () => {
      if (!flags.llm) return finalRun(runId)
      const { selected } = (await inspect()).snapshot
      assert.equal(selected?.id, runId)
      if (terminal(selected)) return selected
      if (selected.stage !== undefined) { detached = undefined; return }
      detached ??= Date.now()
      if (Date.now() - detached < 5_000) return
      assert(!rechecked, 'Tracking stopped twice. Check the original call with train_status. Do not resubmit training.')
      rechecked = true
      detached = undefined
      const { detail } = await call('train_status', { run: runId })
      assert.equal(detail.run, runId)
      console.log('Rechecked original call', runId, detail.stage ?? detail.state)
    }, student ? 2400 : 300)
    assert.equal(end.status, 'done')
    assert(original === readFileSync(orderFile(runId, '.call'), 'utf8'))
    if (flags.projects) {
      const { snapshot, history } = await inspect()
      assert.equal(snapshot.runs.length, version)
      assert.equal(history.length, student ? version * 7 : 6, 'Expected project, brief, optional review, baseline, order, site acknowledgement and result')
    } else {
      assert.equal(record().filter(e => e.kind === 'run').length, 1)
      assert.equal(record().filter(e => e.kind === 'submitted').length, 1)
    }
    released(runId)
    const { detail } = await call('train_status', { run: runId })
    assert(detail.acceptance.main.of > 0)
    if (!student) assert.equal(detail.acceptance.main.errors, 0)
    assert.equal(detail.acceptance.main.of, detail.baseline_on_acceptance.main.of)
    console.log('Acceptance', detail.acceptance.main, detail.baseline_on_acceptance.main)
    if (!prior && !flags.llm) await call('train_errors')
  })
  if (student) {
    if (index > 0) {
      const first = data(orderFile('run-1', '.json'))
      const next = data(orderFile(runId, '.json'))
      for (const part of ['train', 'dev', 'test']) assert(isDeepStrictEqual(first[part], next[part]), 'Student partitions changed')
      assert.notEqual(first.args.method, next.args.method)
    }
    const scores = gpuProfile.verify({ root, order: orderFile(runId, '.json'), plugin, eidolon })
    await host(async call => {
      await call('train_verify', { run: runId })
      const { snapshot, history } = await inspect()
      assert.equal(history.length, 7 * version + 1)
      const { review, evaluation } = snapshot.learning
      assert.equal(review.decision, 'accept')
      assert.equal(evaluation.run, runId)
      assert.equal(evaluation.rows, scores.candidate.inputs)
      const metric = flags.llm ? 'false_positives' : 'unsupported_paid'
      for (const name of ['baseline', 'candidate']) {
        assert.equal(evaluation.whole[name], scores[name].whole_errors)
        assert.equal(evaluation.critical[name], scores[name][metric])
      }
      if (scores.candidate[metric] > snapshot.learning.gate.maxErrors) assert.equal(evaluation.verdict, 'blocked')
      console.log('Saved independent evaluation', evaluation.verdict, evaluation.critical)
    })
  }
  if (original && flags.reload) {
    const result = JSON.parse(eidolon(['python', join(import.meta.dirname, 'reload.py'), orderFile(runId, '.json'), join(plugin, 'train')]))
    assert.deepEqual(result.answers, ['hardware', 'account'])
    console.log('Independent inference', result)
  }
}

if (flags.delivery) {
  const run = flags.delivery
  const version = run === 'run-1' ? 1 : 2
  await checkDelivery({
    host, run, version, workspace: account.workspace, minutes: proposals[version - 1].minutes,
    weights: data(orderFile(run, '.result.json')).weights,
  })
  console.log('Verified one temporary trial and one private deployment, invocation and stop', run)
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
  const csv = [
    'ticket,policy,retrieved,expected,route', ...synthetic, synthetic[1], ',valid,valid,human,human',
    'a,valid,valid,human,human', 'a,valid,expired,human,human', 'b,valid,valid,human,human',
    'b,expired,valid,automatic,human', 'c,valid,,human,human', '',
  ].join('\n')
  const submitted = new Map()
  const receipts = new Map()
  if (resumeReports) {
    const file = join(project, 'refunds.csv')
    assert(realpathSync(file) === file && digest(readFileSync(file)) === digest(csv), 'Expected the original synthetic report input')
  } else writeFileSync(join(project, 'refunds.csv'), csv)
  if (!resumeReports) await host(async call => {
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
  if (resumeReports || submitted.size) await host(async call => {
    if (resumeReports) {
      const { history, snapshot } = await inspect()
      assert.equal(snapshot.state, 'empty')
      assert.equal(snapshot.plan?.revision, 1)
      assert.equal(snapshot.plan.items.length, 2)
      assert.equal(history.filter(row => row.kind === 'report').length, 2, 'Both reports must already be submitted')
      const identity = JSON.parse(eidolon(['python', join(plugin, 'train/identity.py')]))
      for (const { id, current, answer } of items) {
        const item = snapshot.plan.items.find(row => row.id === id)
        assert(item?.version === 1 && ['pending', 'done'].includes(item.status) && item.deliverable === 'baseline')
        const { run } = item
        assert.match(run, /^report-[a-f0-9-]{36}$/u)
        const order = data(orderFile(run, '.json'))
        assert(order.kind === 'report' && order.run === run && order.gpus === 0 && order.volume === 'eidolon-reports-' + playground.a)
        assert(isDeepStrictEqual(order.identity, identity), 'Reconnect to the workspace that submitted both reports')
        assert(order.current === current && order.answer === answer && isDeepStrictEqual(order.input, ['ticket']))
        assert(order.files.length === 1 && order.files[0].digest === digest(csv), 'Incorrect report input')
        const original = readFileSync(orderFile(run, '.call'), 'utf8')
        const app = readFileSync(orderFile(run, '.app'), 'utf8')
        assert(original.trim() && app.trim() && ![...receipts.values()].some(receipt => receipt.call === original || receipt.app === app)
          && existsSync(orderFile(run, '.submitting')), 'Expected two distinct accepted calls')
        receipts.set(run, { call: original, app })
        submitted.set(id, run)
      }
      console.log('Verified both accepted report calls. No new submissions or approvals.')
    }
    for (const [id, run] of submitted) {
      const { item } = await call('train_report', { id, version: 1, action: 'read' })
      assert.equal(item.run, run)
      if (item.status === 'pending') await call('train_report', { id, version: 1, action: 'follow' })
    }
    for (const [id, run] of submitted) {
      const end = await waitFor(id + ' report', async () => {
        if (flags.projects) return terminal((await inspect()).snapshot.plan.items.find(item => item.id === id && item.run === run))
        return record().find(e => e.kind === 'report-end' && e.run === run)?.outcome
      }, 180)
      released(run)
      if (resumeReports) {
        const proof = data(orderFile(run, '.release.json'))
        const expected = receipts.get(run)
        assert(proof.app === expected.app && proof.call === expected.call, 'Unexpected release receipt')
        receipts.delete(run)
      }
      assert.equal(end.status, 'done')
      const { item } = await call('train_report', { id, version: 1, action: 'read' })
      assert(item.run === run && item.report?.run === run)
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
      if (resumeReports) {
        assert.equal(receipts.size, 0)
        assert.equal(checkClosed(prior), closedDigest, 'The original database changed during recovery')
      }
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
