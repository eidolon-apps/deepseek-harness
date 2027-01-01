/** One tool call proposes and runs a trial. Later calls follow, stop, repeat and read exactly that attempt. */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { LINK } from '../src/shared/links.ts'
import { done, host, inputs, partial, program, write } from './support/host.ts'
import { shutDown, world } from './support/lab.ts'
import { endless, saved, success } from './support/site.ts'

const start = { action: 'start', ...program }
const run = { action: 'start', id: 'policy' }
const outputs = ['metrics.json', 'model.bin']

it('proposes and runs a first trial from one call without asking the agent for versions', async () => {
  const { tried, jobs, commands, ask, logs, record, latest } = await host()
  const objective = { metric: 'gain', direction: 'max', label: 'Correct answers', baseline: 0.2, target: 0.25 }
  const first = await tried({
    action: 'start', id: 'Baseline 1', title: 'Current\n solution', hypothesis: 'How good is it today?', files: ['./main.py'],
    outputs: ['outputs/metrics.json', 'model.bin'], goal: 'Answer more customers', objective,
  })
  expect(first).toMatchObject({ job: 'training-1', trial: { id: 'baseline-1', number: 1, title: 'Current solution' } })
  expect(latest('baseline-1')?.trial.program).toEqual({ entry: 'main.py', outputs, seconds: 300, gpus: 0 })
  // The page opens the trial from its result. The model reads no link.
  expect(logs[0]).toMatchObject({ meta: { [LINK]: { trial: { id: 'baseline-1', version: 1 } } } })
  expect(JSON.stringify(first)).not.toContain(LINK)
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(record().work).toMatchObject({ goal: 'Answer more customers', objective })
  expect(await tried({ action: 'read' })).toMatchObject({
    goal: 'Answer more customers', objective,
    best: { id: 'baseline-1', value: 0.25, vsBaseline: { change: 0.05, better: true }, target: { reached: true } },
    trials: [{ number: 1, id: 'baseline-1', status: 'done', value: 0.25, best: true }],
  })
  expect(ask).toHaveBeenCalledOnce()
  expect(commands).toEqual(['start'])
})

it('finds a program named with the results folder and asks for a modest time when nobody estimated it', async () => {
  const { tried, refused, ask, latest } = await host({ maxSeconds: 14_400 })
  write('explore.py')
  write('b.jsonl', '{}')
  await tried({ action: 'start', id: 'look', title: 'Look', hypothesis: 'What is in it?', entry: 'outputs/explore.py', files: [join(world.folder, 'b.jsonl')], outputs: [join(world.folder, 'outputs/metrics.json')] })
  expect(latest('look')?.trial).toMatchObject({ files: ['b.jsonl', 'explore.py'], program: { entry: 'explore.py', outputs: ['metrics.json'], seconds: 1800 } })
  expect(ask.mock.calls[0]![0].reason).toContain('1800 s')
  write('outputs/check.py')
  await tried({ action: 'save', id: 'check', title: 'Check', hypothesis: 'Same?', files: ['outputs/check.py'] })
  expect(latest('check')?.trial).toMatchObject({ files: ['outputs/check.py'], program: { entry: 'outputs/check.py' } })
  expect(await refused({ action: 'save', id: 'long', title: 'Long', hypothesis: 'More?', files: ['explore.py'], seconds: 20_000 })).toContain('at most 14400 seconds')
})

it('counts every submitted run and its time, so an agreed number of runs or budget can be checked', async () => {
  const { tried, site, jobs } = await host()
  expect((await tried({ action: 'save', ...program, files: ['main.py'], goal: 'Better answers. At most 8 runs.' })).spent).toEqual({ runs: 0, failed: 0, seconds: 0, gpuSeconds: 0 })
  site.script = partial
  await tried({ ...run, files: ['main.py'] })
  await jobs.outcomes[0]
  site.script = done
  await tried({ action: 'retry', id: 'policy' })
  await jobs.outcomes[1]
  write('main.py', 'changed')
  await tried({ ...run, gpus: 0, change: 'Without a GPU', conclusions: [{ id: 'policy', verdict: 'keep', note: 'It works' }] })
  await jobs.outcomes[2]
  await tried({ action: 'record', results: [{ id: 'vendor', source: 'user', title: 'Vendor', metrics: { gain: 0.1 } }] })
  expect(await tried({ action: 'read' })).toMatchObject({ goal: 'Better answers. At most 8 runs.', spent: { runs: 3, failed: 1, seconds: 9, gpuSeconds: 6 } })
})

it('adds trials while another one runs and never rejects them for a stale revision', async () => {
  const { tried, site, jobs, record, commands } = await host()
  site.script = endless
  await tried({ action: 'start', id: 'one', title: 'One', hypothesis: 'First', files: ['main.py'], outputs })
  for (const id of ['two', 'three']) {
    await tried({ action: 'start', id, title: id, hypothesis: 'Next', change: id, files: ['main.py'], outputs, basedOn: 'one' })
  }
  expect((await tried({ action: 'read' })).trials).toMatchObject([
    { number: 1, id: 'one', status: 'running' }, { number: 2, id: 'two', status: 'running', basedOn: 'one' }, { number: 3, id: 'three', status: 'running' },
  ])
  expect(record().work.open.size).toBe(3)
  await tried({ action: 'stop', id: 'two' })
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'killed' })
  expect((await tried({ action: 'read' })).trials).toMatchObject([{ status: 'running' }, { status: 'stopped' }, { status: 'running' }])
  expect(commands).toEqual(['start', 'start', 'start', 'stop'])
})

it('appends again when a receipt was published between reading and writing', async () => {
  const { tried, store, site, jobs, latest } = await host()
  const gate = Promise.withResolvers<void>()
  site.script = { ...done, hold: gate.promise }
  await tried({ action: 'start', id: 'one', title: 'One', hypothesis: 'First', files: ['main.py'], outputs })
  const publish = store.publish.bind(store)
  vi.spyOn(store, 'publish').mockImplementationOnce(async request => {
    gate.resolve()
    await jobs.outcomes[0]
    return publish(request)
  })
  await tried({ action: 'save', id: 'two', title: 'Two', hypothesis: 'Second', files: ['main.py'] })
  expect(latest('two')?.trial.title).toBe('Two')
  expect(latest('one')?.outcome?.status).toBe('done')
})

it('shows a refused trial as refused until it is requested again or edited', async () => {
  const { tried, trial, ask, trials, commands } = await host()
  const request = { action: 'start', id: 'one', title: 'One', hypothesis: 'First', files: ['main.py'], outputs }
  const shown = () => trials()[0]!
  ask.mockResolvedValueOnce('rejected')
  expect((await trial(request)).error?.info).toMatchObject({ code: 'APPROVAL_REJECTED' })
  expect(shown()).toMatchObject({ status: 'ready', declined: expect.any(String) })
  expect((await tried({ action: 'read' })).trials).toMatchObject([{ declinedByUser: true }])
  // Asking again clears it, also when the second card is only closed.
  ask.mockImplementationOnce(async () => {
    expect(shown()).not.toHaveProperty('declined')
    return 'cancelled'
  })
  expect((await trial(request)).isError).toBe(true)
  expect(shown()).not.toHaveProperty('declined')
  ask.mockResolvedValueOnce('rejected')
  await trial(request)
  await tried({ action: 'save', id: 'one', title: 'One again' })
  expect(shown()).toMatchObject({ title: 'One again', status: 'ready' })
  expect(shown()).not.toHaveProperty('declined')
  expect(commands).toEqual([])
})

it('mounts a saved result of the newest finished trial and names what exists when the path is wrong', async () => {
  const { tried, refused, jobs, latest } = await host()
  inputs()
  await tried(start)
  await jobs.outcomes[0]
  const next = { action: 'save', id: 'next', title: 'Continue', hypothesis: 'Does it transfer?', files: ['main.py'], basedOn: 'policy' }
  expect(await refused({ ...next, uses: [{ id: 'policy', path: 'weights.bin' }] })).toContain('It has metrics.json, model.bin.')
  await tried({ ...next, uses: [{ id: 'policy', path: 'outputs/model.bin' }] })
  const source = { id: 'policy', version: 1, run: latest('policy')!.start!.run }
  expect(latest('next')?.trial).toMatchObject({
    basedOn: source, program: { uses: [{ ...source, path: 'model.bin', as: 'model.bin' }] },
  })
})

it.each([
  ['an unknown id', { action: 'read', id: 'missing' }, /no trial "missing".*Known trials: policy/u],
  ['a new trial without files', { action: 'start', id: 'other', title: 'Other' }, /"other" is a new trial.*files/u],
  ['two possible entries', { action: 'save', id: 'other', title: 'Other', hypothesis: 'Which?', files: ['a.py', 'b.py'] }, /entry.*a\.py, b\.py/u],
  ['no program', { action: 'save', id: 'other', title: 'Other', hypothesis: 'Which?', files: ['a.csv'] }, /Python program/u],
  ['too many GPUs', { action: 'start', id: 'other', title: 'Other', hypothesis: 'Which?', files: ['main.py'], gpus: 8 }, /at most 1 GPUs/u],
  ['too much time', { action: 'start', id: 'other', title: 'Other', hypothesis: 'Which?', files: ['main.py'], seconds: 9000 }, /at most 300 seconds/u],
  ['a file that does not exist', { action: 'start', id: 'other', title: 'Other', hypothesis: 'Which?', change: 'More rows', files: ['main.py', 'gone.csv'] }, /Cannot read "gone\.csv"/u],
  ['results on a program', { action: 'save', id: 'policy', results: [{ id: 'policy', source: 'user', metrics: { gain: 1 } }] }, /Use record/u],
  ['a record without results', { action: 'record', id: 'loose', title: 'Loose', metrics: { gain: 1 } }, /in results, for example/u],
  ['a new result without numbers', { action: 'record', results: [{ id: 'empty', source: 'local', title: 'Empty' }] }, /"empty" is a new result.*metrics/u],
  ['a verdict without a reason', { action: 'record', results: [{ id: 'one', source: 'local', title: 'One', metrics: { gain: 1 }, verdict: 'keep' }] }, /both verdict and note/u],
  ['one wrong result among several', { action: 'record', results: [
    { id: 'good', source: 'user', title: 'Good', metrics: { gain: 1 } }, { id: 'bad', source: 'user', title: 'Bad', metrics: { gain: 'much' } },
  ] }, /Result "bad": metrics\.gain must be a number/u],
  ['the same id twice', { action: 'record', results: ['a', 'a'].map(id => ({ id, source: 'local', title: 'Twice', metrics: { gain: 1 } })) }, /its own id/u],
  ['a conclusion beside several results', { action: 'record', verdict: 'keep', results: ['a', 'b'].map(id => ({ id, source: 'local', title: id, metrics: { gain: 1 } })) }, /Put verdict inside/u],
  ['a run on this computer without its change and conclusion', { action: 'record', results: [{ id: 'mine', source: 'local', title: 'Mine', metrics: { gain: 1 } }] }, /Add to "mine" change .*, and verdict and note/u],
  ['a final test of nothing', { action: 'start', id: 'last', purpose: 'final', title: 'Last', hypothesis: 'Does it hold?', files: ['main.py'] }, /needs basedOn/u],
  ['numbers for a program', { action: 'record', results: [{ id: 'policy', source: 'local', metrics: { gain: 1 } }] }, /already has a program/u],
  ['a path outside the folder', { action: 'save', id: 'other', title: 'Other', hypothesis: 'Which?', files: ['main.py', '../secret'] }, /files/u],
  ['a verdict before a run', { action: 'conclude', id: 'policy', verdict: 'keep', note: 'Good' }, /no finished run/u],
])('explains %s without saving anything or asking', async (_case, args, message) => {
  const { refused, tried, record, ask, commands } = await host()
  inputs()
  await tried({ ...start, action: 'save' })
  const { revision } = record()
  expect(await refused(args)).toMatch(message)
  expect(record().revision).toBe(revision)
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

it('starts changed files again under the same id and refuses to repeat unchanged ones', async () => {
  const { refused, tried, jobs, site, commands } = await host()
  inputs()
  site.script = partial
  await tried(start)
  await jobs.outcomes[0]
  expect(await refused(run)).toContain('already failed with these files')
  write('main.py', 'fixed')
  expect(await refused({ action: 'retry', id: 'policy' })).toContain('Use start')
  site.script = done
  await tried(run)
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(await refused(run)).toContain('already ran with these files')
  expect((await tried({ action: 'read' })).trials).toMatchObject([{ number: 1, status: 'failed' }, { number: 2, id: 'policy', status: 'done' }])
  expect(commands).toEqual(['start', 'start'])
})

it('reads the output and samples of the exact attempt and shortens long answers', async () => {
  const evidence = vi.fn(async (_record: unknown, _value: unknown, _run: string, page: { offset: number; limit: number }) => ({
    log: 'x'.repeat(9000) + 'last line',
    samples: { total: 12, offset: page.offset, rows: [
      { input: 'Where is my order?', outputs: [{ name: 'trained', text: 'y'.repeat(1000) }, { name: 'drawn', text: 'a.png', media: { path: 'a.png', type: 'image/png' as const, stored: true } }] },
    ] },
  }))
  const { tried, jobs, latest } = await host({}, { evidence })
  inputs()
  await tried(start)
  await jobs.outcomes[0]
  expect(evidence).not.toHaveBeenCalled()
  const read = await tried({ action: 'read', id: 'policy', offset: 5 })
  expect(evidence).toHaveBeenCalledWith(expect.anything(), expect.anything(), latest('policy')!.start!.run, { offset: 5, limit: 5 })
  expect(read.output).toMatch(/last line$/u)
  expect(read.output.length).toBeLessThan(5000)
  expect(read.samples).toMatchObject({ total: 12, offset: 5, rows: [{ input: 'Where is my order?' }] })
  expect(read.samples.rows[0].outputs.trained.length).toBeLessThan(500)
  expect(read.samples.rows[0].outputs.drawn).toEqual({ file: 'a.png' })
})

it('keeps the GPU of the same trial until the agent gives 0, and says so when it starts', async () => {
  const { tried, jobs } = await host()
  inputs()
  const first = await tried({ ...start, gpus: 1 })
  await jobs.outcomes[0]
  const second = await tried({ ...run, change: 'Larger batch', conclusions: [{ id: 'policy', verdict: 'keep', note: 'It works' }] })
  await jobs.outcomes[1]
  const third = await tried({ ...run, change: 'On the CPU', gpus: 0, conclusions: [{ id: 'policy', verdict: 'keep', note: 'It works' }] })
  expect([first, second, third].map(answer => answer.trial.gpus)).toEqual([1, 1, 0])
  expect([first, second, third].map(answer => answer.next.includes('asks for 1 GPU'))).toEqual([true, true, false])
})

it('plans before code exists and binds one approval to the actual files and compute', async () => {
  const { trial, tried, refused, row, latest, commands, ask, logs } = await host()
  await tried({ ...start, action: 'save' })
  const { entry, packages, seconds, gpus } = program
  expect(row('policy')).toMatchObject({ status: 'ready', gpus, limit: seconds })
  expect(latest('policy')?.trial.program).toEqual({ entry, outputs, packages, seconds, gpus })
  expect(await refused(run)).toContain('Cannot read "src/model.py"')
  expect(ask).not.toHaveBeenCalled()
  inputs()
  ask.mockResolvedValueOnce('rejected')
  expect((await trial(run)).error?.info?.code).toBe('APPROVAL_REJECTED')
  const card = ask.mock.calls[0]![0].reason
  for (const name of ['main.py', 'src/model.py', 'example==1.2', 'model.bin', '1 GPU', '45 s', 'Cost unknown']) expect(card).toContain(name)
  ask.mockImplementationOnce(async () => {
    write('main.py', 'changed')
    return 'allowed-once'
  })
  expect((await trial(run)).error?.info?.code).toBe('TRIAL_OUTDATED')
  expect(latest('policy')?.start).toBeUndefined()
  expect(commands).toEqual([])
  expect(JSON.stringify(logs)).not.toContain('private-do-not-run')
})

it('reattaches after a restart, rejects a second dispatch and records the verified result', async () => {
  const first = await host()
  inputs()
  first.site.script = { lost: 'submitting' }
  await first.tried(start)
  expect(await first.jobs.outcomes[0]).toMatchObject({ detail: expect.stringContaining('No call is confirmed') })
  const { run: attempt } = first.row('policy')!
  expect(first.row('policy')).toMatchObject({ status: 'pending', stage: 'deployed' })
  await shutDown()
  const { trial, tried, jobs, row, ask, commands } = await host()
  expect(row('policy')).toMatchObject({ run: attempt, status: 'pending', stage: 'deployed' })
  for (const action of ['start', 'retry']) expect((await trial({ action, id: 'policy' })).error?.info?.code).toBe('RUN_ACTIVE')
  await tried({ action: 'follow', id: 'policy' })
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
  expect(row('policy')).toMatchObject({ run: attempt, status: 'done', metrics: [{ name: 'gain', value: 0.25 }], files: [{ path: 'metrics.json' }, { path: 'model.bin' }] })
  expect(row('policy')).not.toHaveProperty('stage')
  expect(ask).not.toHaveBeenCalled()
  expect([...first.commands, ...commands]).toEqual(['start', 'follow'])
})

it.each(['failed', 'stopped'])('repeats a %s attempt only unchanged and after a new approval, and keeps both', async status => {
  const { trial, tried, row, latest, jobs, site, ask } = await host()
  inputs()
  site.script = status === 'failed' ? partial : endless
  await tried(start)
  if (status === 'stopped') await tried({ action: 'stop', id: 'policy' })
  await jobs.outcomes[0]
  const before = row('policy')!
  expect(before).toMatchObject({ status, missing: status === 'failed' ? ['model.bin'] : [] })
  site.script = done
  const path = join(world.folder, 'main.py')
  const prior = readFileSync(path)
  write('main.py', 'changed')
  expect((await trial({ action: 'retry', id: 'policy' })).error?.info?.code).toBe('TRIAL_OUTDATED')
  writeFileSync(path, prior)
  expect(ask).toHaveBeenCalledOnce()
  await tried({ action: 'retry', id: 'policy' })
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
  expect(row('policy')).toMatchObject({ version: 1, status: 'done', earlier: [{ run: before.run, status }] })
  expect(row('policy')?.run).not.toBe(before.run)
  expect(latest('policy')).toMatchObject({ start: { retryOf: before.run }, previous: [{ outcome: { status } }] })
  expect(await tried({ action: 'read', id: 'policy', run: before.run })).toMatchObject({ trial: { run: before.run, status } })
  expect((await trial({ action: 'read', id: 'policy', run: 'unavailable' })).error?.info?.code).toBe('RUN_NOT_FOUND')
  expect(ask).toHaveBeenCalledTimes(2)
})

it('does not let a delayed stop for the first attempt cancel a later one', async () => {
  const { trial, tried, row, jobs, site, commands } = await host()
  inputs()
  site.script = partial
  await tried(start)
  await jobs.outcomes[0]
  const earlier = row('policy')!.run
  site.script = endless
  await tried({ action: 'retry', id: 'policy' })
  expect((await trial({ action: 'stop', id: 'policy', run: earlier })).error?.info?.code).toBe('TRIAL_OUTDATED')
  await tried({ action: 'follow', id: 'policy', run: row('policy')!.run })
  expect(commands).toEqual(['start', 'start'])
  await tried({ action: 'stop', id: 'policy' })
  expect(await jobs.outcomes[1]).toMatchObject({ status: 'killed' })
  expect(commands).toEqual(['start', 'start', 'stop'])
})

it.each([
  ['names a file nobody declared', success({ files: [saved('metrics.json'), saved('model.bin'), saved('secret')] })],
  ['was not read back', success({ files: [saved('metrics.json'), saved('model.bin')], reloaded: false })],
  ['belongs to another call', { ...done, release: { call: 'fc-unrelated' } }],
  ['belongs to another order', { result: { ...done.result, local: 'stale' } }],
])('accepts no result when the receipt %s', async (_case, script) => {
  const { tried, row, jobs, site } = await host()
  inputs()
  site.script = script
  await tried(start)
  expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed', detail: expect.stringContaining('unconfirmed') })
  expect(row('policy')).toMatchObject({ status: 'pending', metrics: [], files: [] })
})

it.each([
  ['an input in the place of a result', { files: ['main.py', 'outputs/metrics.json'] }],
  ['an input inside a result folder', { files: ['main.py', 'outputs/model/weights.bin'], outputs: ['metrics.json', 'model/'] }],
  ['a path outside the folder', { outputs: ['../secret'] }],
  ['overlapping outputs', { outputs: ['a', 'a/b'] }],
  ['a package option', { packages: ['--extra-index-url'] }],
  ['an unpinned package', { packages: ['torch'] }],
])('rejects %s before saving or asking', async (_case, edit) => {
  const { trial, record, ask, commands } = await host()
  inputs()
  const result = await trial({ ...start, ...edit })
  expect(result.error?.info).toEqual({ name: 'TrainingError', code: 'TRIAL_INVALID' })
  expect(result.content).toEqual([{ type: 'text', text: expect.stringContaining('Nothing was saved.') }])
  expect(record().revision).toBe(0)
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([])
})

it('says what is unknown after a follow without an answer and keeps the same attempt for a later check', async () => {
  const { site, jobs, tried, row, commands } = await host()
  inputs()
  // Lines that arrive late or that the protocol does not know never change what is recorded.
  site.script = { lost: 'submitted', progress: [{ stage: 'preparing' }, { stage: 'private-diagnostic' }] }
  await tried(start)
  await jobs.outcomes[0]
  const { run: attempt } = row('policy')!
  await tried({ action: 'follow', id: 'policy' })
  const checked = await jobs.outcomes[1]
  expect(checked?.detail).toMatch(/It was submitted\. The outcome is unknown\..*Check again only with new evidence.*Do not start it again/u)
  expect(JSON.stringify(checked)).not.toContain('private')
  expect(row('policy')).toMatchObject({ status: 'pending', stage: 'submitted', run: attempt })
  site.script = done
  await tried({ action: 'follow', id: 'policy' })
  expect(await jobs.outcomes[2]).toMatchObject({ status: 'completed' })
  expect(row('policy')).toMatchObject({ status: 'done', run: attempt })
  expect(commands).toEqual(['start', 'follow', 'follow'])
})
