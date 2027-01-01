/** What the agent is asked for between two trials: a conclusion, a change, a comparison, or nothing at all. */

import { expect, it } from 'vitest'
import { done, host, partial, program, write } from './support/host.ts'
import { shutDown } from './support/lab.ts'
import { goal, local, spread } from './support/results.ts'
import { saved, success } from './support/site.ts'

const outputs = ['metrics.json', 'model.bin']

it('keeps a check of the program and a final test out of the ranking and shows the final result on the trial it checked', async () => {
  const { tried, refused, jobs, trials } = await host()
  const program = { hypothesis: 'Does it help?', files: ['main.py'], outputs }
  await tried({ action: 'start', id: 'smoke', title: 'Two seeds', purpose: 'check', ...program, goal: 'Better answers', objective: { metric: 'gain', direction: 'max', guards: [{ metric: 'gain', min: 0.9 }] } })
  await jobs.outcomes[0]
  const checked = await tried({ action: 'read', id: 'smoke' })
  expect(checked).toMatchObject({ trial: { purpose: 'check', metrics: { gain: 0.25 } }, next: expect.stringContaining('show nothing about the goal') })
  expect(checked).not.toHaveProperty('standing')
  // A check is no trial to compare with. It says what it showed and may become the real trial.
  const real = { action: 'start', id: 'smoke', purpose: 'compare', title: 'Twenty seeds', objective: { metric: 'gain', direction: 'max', guards: [] } }
  expect(await refused(real)).toMatch(/conclusions on finished trials.*smoke.*what it showed/u)
  await tried({ ...real, conclusions: [{ id: 'smoke', verdict: 'keep', note: 'Runs in a second' }] })
  await jobs.outcomes[1]
  expect((await tried({ action: 'read' })).best).toMatchObject({ id: 'smoke' })
  const final = { action: 'start', id: 'final', title: 'Test data', purpose: 'final', basedOn: 'smoke', ...program }
  expect(await refused(final)).toMatch(/conclusions on finished trials.*smoke/u)
  await tried({ ...final, conclusions: [{ id: 'smoke', verdict: 'keep', note: 'Better on every seed' }] })
  await jobs.outcomes[2]
  // This program always reports 0.25. A run that was not concluded yet is told what to do about the same value.
  expect((await tried({ action: 'read', id: 'final' })).next).toMatch(/^These numbers are exactly those of "smoke": "gain"\..*data kept apart under the same names, conclude this run as inconclusive/u)
  const rows = trials()
  expect(rows).toMatchObject([
    { purpose: 'check', review: { note: 'Runs in a second' } }, { version: 2, value: 0.25, best: true, final: { id: 'final', version: 1, value: 0.25, unchanged: true }, review: { verdict: 'keep' } }, { purpose: 'final' },
  ])
  for (const row of [rows[0], rows[2]]) for (const field of ['value', 'best', 'breaches', 'final']) expect(row).not.toHaveProperty(field)
  expect((await tried({ action: 'read' })).trials[1]).toMatchObject({ best: true, finalTest: 0.25 })
})

it('lets the user try a result outside the research: no score, no verdict to wait for, and no run of the agreed number', async () => {
  const { tried, refused, site, jobs, trials, latest, ask } = await host()
  write('ask.py')
  write('mine.jsonl', '{"text":"Can I return it?"}')
  const objective = { metric: 'gain', direction: 'max', guards: [{ metric: 'wrong', max: 1 }] }
  await tried({ action: 'start', id: 'model', title: 'Small model', hypothesis: 'Does it help?', files: ['main.py'], outputs, goal: 'Better answers', objective })
  await jobs.outcomes[0]
  const mine = { action: 'start', id: 'mine', title: 'Own questions', hypothesis: 'What does it answer?', files: ['ask.py', 'mine.jsonl'], purpose: 'try' }
  expect(await refused(mine)).toContain('name the trial that made it in basedOn')
  // The model has no conclusion yet, and the user need not wait for one.
  site.script = success({ files: [saved('samples.jsonl')], metrics: [] })
  site.held = { 'samples.jsonl': '{}', 'metrics.json': '{"gain": 0.25}' }
  await tried({ ...mine, basedOn: 'model', uses: [{ id: 'model', path: 'model.bin' }] })
  expect(latest('mine')?.trial).toMatchObject({ purpose: 'try', program: { outputs: ['samples.jsonl'], uses: [{ id: 'model', as: 'model.bin' }] } })
  const told = JSON.parse((await jobs.outcomes[1])!.result!)
  expect(told.next).toMatch(/every answer.*Ask which answers are wrong.*give no score/u)
  expect(told).not.toHaveProperty('runsWithoutProgress')
  const shown = await tried({ action: 'read', id: 'mine' })
  expect(shown).toMatchObject({ trial: { purpose: 'try', basedOn: 'model' }, spent: { runs: 1, failed: 0, seconds: 6 } })
  expect(shown).not.toHaveProperty('standing')
  expect(trials()[1]).not.toHaveProperty('breaches')
  // More inputs need no other words. The next trial waits for a conclusion on the model only.
  write('mine.jsonl', '{"text":"And a broken one?"}')
  await tried({ action: 'start', id: 'mine' })
  await jobs.outcomes[2]
  write('main.py', 'better')
  const next = { action: 'start', id: 'next', title: 'More examples', hypothesis: 'Does it understand more?', change: 'Adds what the user corrected', files: ['main.py'], basedOn: 'model' }
  site.held = {}
  expect(await refused(next)).toMatch(/conclusions on finished trials: \[\{[^\]]*model[^\]]*\}\]/u)
  expect(await refused(next)).not.toContain('"mine')
  await tried({ action: 'conclude', id: 'mine', verdict: 'discard', note: 'A broken one should be exchanged, not refunded' })
  expect((await tried({ action: 'read' })).trials).toMatchObject([{ id: 'model', value: 0.25, breaches: ['wrong'] }, { purpose: 'try' }, { purpose: 'try', verdict: 'discard' }])
  expect(await refused({ action: 'record', results: [{ id: 'hand', source: 'user', title: 'By hand', purpose: 'try', metrics: { gain: 1 } }] })).toContain('purpose')
  expect(ask).toHaveBeenCalledTimes(2)
})

it.each<[string, object, object | undefined, string | undefined]>([
  ['keeps its limit', { min: 0.1 }, undefined, undefined],
  ['crosses its limit', { min: 0.9 }, undefined, undefined],
  ['was discarded', { min: 0.1 }, { verdict: 'discard', note: 'Too slow' }, 'discard'],
])('tries a finished trial that %s, with several inputs under one approval', async (_case, limit, conclusion, verdict) => {
  const { tried, site, jobs, row, ask } = await host()
  for (const name of ['main.py', 'ask.py', 'first.jsonl', 'second.jsonl']) write(name, name)
  await tried({ action: 'start', id: 'model', title: 'Small model', hypothesis: 'Does it help?', files: ['main.py'], outputs, goal: 'Better answers', objective: { metric: 'gain', direction: 'max', guards: [{ metric: 'gain', ...limit }] } })
  await jobs.outcomes[0]
  if (conclusion) await tried({ action: 'conclude', id: 'model', ...conclusion })
  expect([row('model')?.status, row('model')?.review?.verdict]).toEqual(['done', verdict])
  ask.mockClear()
  site.script = success({ files: [saved('samples.jsonl')], metrics: [] })
  await tried({ action: 'start', id: 'mine', title: 'Own questions', hypothesis: 'What does it answer?', files: ['ask.py', 'first.jsonl', 'second.jsonl'], purpose: 'try', basedOn: 'model', uses: [{ id: 'model', path: 'model.bin' }] })
  await jobs.outcomes[1]
  expect(ask).toHaveBeenCalledOnce()
  for (const name of ['first.jsonl', 'second.jsonl']) expect(ask.mock.calls[0]![0].displayReason.en).toContain(name)
  // The same approval covers the next inputs.
  write('second.jsonl', 'another question')
  await tried({ action: 'start', id: 'mine' })
  expect(await jobs.outcomes[2]).toMatchObject({ status: 'completed' })
  expect(ask).toHaveBeenCalledOnce()
})

const silent = success({ files: [saved('metrics.json'), saved('model.bin')], metrics: [{ name: 'loss', value: 0.25 }] })
it.each<[string, string[], number | undefined]>([
  ['two checks', ['check', 'check'], 2],
  ['three checks', ['check', 'check', 'check'], 3],
  ['two versions of one check', ['check', 'again'], 2],
  ['a trial to compare between them', ['check', 'compare', 'check'], undefined],
  ['two checks that reported another measure', ['silent', 'silent'], 2],
  ['one check', ['check'], undefined],
  ['a failed check', ['check', 'failed'], undefined],
  ['a failed check and two that ran', ['failed', 'check', 'check'], 2],
  ['something the user tried between two checks', ['check', 'try', 'check'], 2],
])('reminds the agent of a trial to compare after checks in a row and still starts the next one: %s', async (_name, runs, inRow) => {
  const { tried, site, jobs, ask } = await host()
  await tried({ action: 'save', goal: 'Better answers', objective: { metric: 'gain', direction: 'max' } })
  let told = ''
  for (const [index, kind] of runs.entries()) {
    write('main.py', String(index))
    site.script = kind === 'failed' ? partial : kind === 'silent' ? silent : done
    const purpose = kind === 'compare' || kind === 'try' ? kind : 'check'
    const id = kind === 'again' ? 'run-0' : `run-${String(index)}`
    await tried({ action: 'start', id, title: id, hypothesis: 'Does it run?', files: ['main.py'], outputs, purpose, ...kind === 'try' && { basedOn: 'run-0' } })
    const { result } = (await jobs.outcomes[index])!
    if (kind === 'failed') continue
    told = JSON.parse(result!).next
    await tried({ action: 'conclude', id, verdict: 'keep', note: 'It helps' })
  }
  const reminder = `The last ${String(inRow)} runs were checks, so the user sees no result yet. Run the next one with purpose compare, and let it report "gain".`
  if (inRow) expect(told).toContain(reminder)
  else expect(told).not.toContain('runs were checks')
  ask.mockClear()
  write('main.py', 'next')
  site.script = done
  expect(await tried({ action: 'start', id: 'next', title: 'Next', hypothesis: 'Does it run?', files: ['main.py'], outputs, purpose: 'check' })).toMatchObject({ trial: { id: 'next', purpose: 'check' } })
  expect(ask).toHaveBeenCalledOnce()
})

it('reminds the agent to name a measure too when checks ran before any was set', async () => {
  const { tried, jobs, ask } = await host()
  const answers: string[] = []
  for (const index of [0, 1, 2]) {
    const id = `look-${String(index)}`
    write('main.py', String(index))
    await tried({ action: 'start', id, title: 'Look', hypothesis: 'What is in the data?', files: ['main.py'], outputs, purpose: 'check' })
    answers.push(JSON.parse((await jobs.outcomes[index])!.result!).next)
    await tried({ action: 'conclude', id, verdict: 'keep', note: 'Weekends differ' })
  }
  expect(answers[0]).not.toContain('runs were checks')
  for (const [index, count] of [[1, 2], [2, 3]] as const) {
    expect(answers[index]).toContain(`The last ${String(count)} runs were checks, so the user sees no result yet. Run the next one with purpose compare and name the measure in objective.`)
  }
  expect(ask).toHaveBeenCalledTimes(3)
})

it('asks once for a missing change and conclusion, takes both with the next start and lets a repair go first', async () => {
  const { tried, refused, jobs, site, latest, ask, commands } = await host()
  const program = { hypothesis: 'Does it help?', files: ['main.py'], outputs }
  const finish = Promise.withResolvers<void>()
  site.script = { ...done, hold: finish.promise }
  await tried({ action: 'start', id: 'one', title: 'One', ...program })
  // Nothing has finished yet, so a second one only says what it changes.
  await tried({ action: 'start', id: 'two', title: 'Two', change: 'Twice the data', ...program })
  finish.resolve()
  await Promise.all(jobs.outcomes)
  ask.mockClear()
  const next = { action: 'start', id: 'three', title: 'Three', ...program }
  expect(await refused(next)).toMatch(/change, which says.*, and conclusions on finished trials: .*"one".*"two"/u)
  expect([latest('three'), ask.mock.calls.length]).toEqual([undefined, 0])
  site.script = partial
  const conclusions = [{ id: 'one', verdict: 'keep', note: 'A fair start' }, { id: 'two', verdict: 'inconclusive', note: 'Within the noise' }]
  await tried({ ...next, change: 'Another seed', conclusions })
  await jobs.outcomes[2]
  expect((await tried({ action: 'read' })).trials).toMatchObject([{ verdict: 'keep' }, { verdict: 'inconclusive' }, { status: 'failed' }])
  site.script = done
  write('main.py', 'fixed')
  await tried({ action: 'start', id: 'three' })
  expect(await jobs.outcomes[3]).toMatchObject({ status: 'completed' })
  expect(commands).toHaveLength(4)
})

it('ends the work with a conclusion that names no next step', async () => {
  const { tried, trials } = await host()
  await tried({ action: 'record', goal, objective: spread, results: [local('low', 1.8, 100, { verdict: 'keep', note: 'Even enough', next: 'Report and stop', done: true })] })
  const [row] = trials()
  expect(row!.review).toEqual({ verdict: 'keep', note: 'Even enough', done: true, at: expect.any(String) })
  expect((await tried({ action: 'read', id: 'low' })).next).toBe('The work ends here. Tell the user the result and stop.')
  await tried({ action: 'conclude', id: 'low', verdict: 'keep', note: 'Even enough', next: 'Try a thinner film' })
  expect(trials()[0]!.review).toMatchObject({ next: 'Try a thinner film' })
})

it('keeps every conclusion and lets a later one correct it, across an edited program and a reopened record', async () => {
  const first = await host()
  await first.tried({ action: 'start', ...program, files: ['main.py'], packages: undefined })
  expect((await first.trial({ action: 'conclude', id: 'policy', verdict: 'keep' })).isError).toBe(true)
  await first.jobs.outcomes[0]
  await first.tried({ action: 'conclude', id: 'policy', verdict: 'keep', note: 'Clearly better', next: 'Try more data' })
  const { revision } = first.record()
  await first.tried({ action: 'conclude', id: 'policy', verdict: 'keep', note: 'Clearly better', next: 'Try more data' })
  expect(first.record().revision).toBe(revision)
  write('main.py', 'changed')
  await first.tried({ action: 'save', id: 'policy', title: 'Compare again' })
  await first.tried({ action: 'conclude', id: 'policy', verdict: 'inconclusive', note: 'The test had only ten rows' })
  await shutDown()
  const { trials } = await host()
  expect(trials()).toMatchObject([
    { number: 1, version: 1, review: { verdict: 'inconclusive' }, corrected: [{ verdict: 'keep', note: 'Clearly better', next: 'Try more data' }] },
    { number: 2, version: 2, title: 'Compare again', status: 'ready' },
  ])
})
