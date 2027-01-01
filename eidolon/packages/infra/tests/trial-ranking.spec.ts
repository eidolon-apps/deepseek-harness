/** What the agent and the page read about several trials: the best one, the limits, final tests and the goal they share. */

import { expect, it } from 'vitest'
import { host, write } from './support/host.ts'
import { goal, local, spread } from './support/results.ts'

const outputs = ['metrics.json', 'model.bin']

it('ranks every kept result within the limits wherever it was measured, and says when two came from different places', async () => {
  const { tried, refused, jobs, record } = await host()
  await tried({ action: 'record', results: [{ id: 'today', source: 'user', title: 'Current vendor', metrics: { gain: 0.9 } }], goal: 'Better answers' })
  expect(await tried({ action: 'read' })).toMatchObject({ trials: [{ id: 'today', origin: 'reported', status: 'done' }] })
  await tried({ action: 'save', objective: { metric: 'gain', direction: 'max' } })
  const listed = await tried({ action: 'read' })
  expect(listed).toMatchObject({ trials: [{ value: 0.9, best: true }], best: { id: 'today', origin: 'reported' } })
  expect(await refused({ action: 'start', id: 'today' })).toContain('"today" is a result that was measured elsewhere and has no program')
  await tried({ action: 'start', id: 'ours', title: 'Ours', hypothesis: 'Can we match it?', files: ['main.py'], outputs })
  await jobs.outcomes[0]
  expect(await tried({ action: 'read', id: 'ours' })).toMatchObject({
    trial: { id: 'ours', metrics: { gain: 0.25 } }, standing: { vsBest: { id: 'today', change: -0.65, better: false, origin: 'reported', caution: expect.stringContaining('another place') } },
  })
  await tried({ action: 'conclude', id: 'today', verdict: 'inconclusive', note: 'Nobody knows on which questions' })
  expect((await tried({ action: 'read' })).best).toMatchObject({ id: 'ours' })
  await tried({ action: 'save', objective: { metric: 'gain', direction: 'max', guards: [{ metric: 'latency', max: 100 }] } })
  expect(await tried({ action: 'read', id: 'ours' })).toMatchObject({
    standing: { limitsCrossed: [{ metric: 'latency', missing: true, max: 100 }] }, next: expect.stringContaining('latency'),
  })
  expect((await tried({ action: 'read' })).best).toBeUndefined()
  // Another measure starts without the baseline and target of the last one. The limits still have to hold.
  await tried({ action: 'save', objective: { metric: 'gain', direction: 'max', target: 0.3 } })
  await tried({ action: 'save', objective: { metric: 'recall', direction: 'max' } })
  expect(record().work.objective).toEqual({ metric: 'recall', direction: 'max', guards: [{ metric: 'latency', max: 100 }] })
  await tried({ action: 'save', objective: { metric: 'gain', direction: 'max', guards: [] } })
  expect((await tried({ action: 'read' })).best).toMatchObject({ id: 'ours' })
  await tried({ action: 'conclude', id: 'ours', verdict: 'discard', note: 'Too slow for the counter' })
  expect((await tried({ action: 'read' })).best).toBeUndefined()
  expect(record().work.objective).toEqual({ metric: 'gain', direction: 'max' })
})

it('records each run made on this computer with its conclusion in one call, ranks it and counts it', async () => {
  const { tried, commands, ask } = await host()
  const first = await tried({ action: 'record', goal, objective: spread, results: [local('slow', 4, 100, { change: 'Slower', verdict: 'keep', note: 'Better than today', next: 'Lower pressure' })] })
  expect(first).toMatchObject({
    trial: { id: 'slow', origin: 'local', status: 'done', metrics: { spread: 4, mean: 100 }, review: { verdict: 'keep', note: 'Better than today' } },
    standing: { best: true, origin: 'local' }, spent: { runs: 1, seconds: 0 }, next: 'Lower pressure',
  })
  // Beside a single result, its fields need no nesting.
  await tried({ action: 'record', verdict: 'discard', note: 'Too thin', results: [local('thin', 1, 60, { change: 'Less solution', basedOn: 'slow' })] })
  const last = await tried({ action: 'record', results: [local('low', 1.8, 101, { change: 'Lower pressure', basedOn: 'slow', verdict: 'keep', note: 'Within the limit' })] })
  expect(last).toMatchObject({ standing: { best: true, target: { reached: true } }, next: expect.stringMatching(/target is met.*not tested on, and stop/u) })
  expect(await tried({ action: 'read' })).toMatchObject({
    goal, best: { id: 'low' }, spent: { runs: 3, failed: 0 },
    trials: [{ number: 1, id: 'slow', verdict: 'keep' }, { number: 2, id: 'thin', breaches: ['mean'], verdict: 'discard', basedOn: 'slow' }, { number: 3, best: true }],
  })
  expect(commands).toEqual([])
  expect(ask).not.toHaveBeenCalled()
})

it('names the trial that ended the work as the best among equal results, and otherwise the first', async () => {
  const { tried } = await host()
  const best = async () => (await tried({ action: 'read' })).best.id
  await tried({ action: 'record', goal, objective: spread, results: [
    local('first', 2, 100, { verdict: 'keep', note: 'Within the limit' }), local('simpler', 2, 100, { change: 'Fewer parts', basedOn: 'first', verdict: 'keep', note: 'Just as good' }),
  ] })
  expect(await best()).toBe('first')
  await tried({ action: 'conclude', id: 'simpler', verdict: 'keep', note: 'Just as good and simpler', done: true })
  expect(await best()).toBe('simpler')
  await tried({ action: 'record', results: [local('better', 1.5, 100, { change: 'Slower', verdict: 'keep', note: 'Less spread' })] })
  expect(await best()).toBe('better')
})

it('records several results at once in one publication and keeps those of the user apart', async () => {
  const { tried, record } = await host()
  await tried({ action: 'save', goal, objective: spread })
  const before = record().revision
  const listed = await tried({ action: 'record', results: [
    { id: 'today', source: 'user', title: 'Current recipe', metrics: { spread: 0.5, mean: 100 } },
    local('one', 4, 100, { basedOn: 'today', verdict: 'inconclusive', note: 'Same as today' }), local('two', 0.3, 100, { change: 'Thinner', basedOn: 'one', verdict: 'keep', note: 'Better' }),
  ] })
  expect(record().revision).toBe(before + 1)
  expect(listed).toMatchObject({ best: { id: 'two', vsBest: { id: 'today', origin: 'reported' } }, spent: { runs: 2 }, trials: [
    { id: 'today', origin: 'reported' }, { id: 'one', origin: 'local', verdict: 'inconclusive', basedOn: 'today' }, { id: 'two', origin: 'local', verdict: 'keep', best: true },
  ] })
})

it('shows a correction in place, keeps the earlier numbers and drops the conclusion they had', async () => {
  const { tried, trials, record } = await host()
  await tried({ action: 'record', goal, objective: spread, results: [
    local('one', 40, 100, { verdict: 'discard', note: 'Worse' }), local('two', 3, 100, { change: 'Thinner', basedOn: 'one', verdict: 'keep', note: 'Better' }),
  ] })
  await tried({ action: 'record', results: [{ id: 'one', source: 'local', title: 'First recipe' }] })
  expect(trials()).toMatchObject([{ number: 1, title: 'First recipe', version: 2, review: { verdict: 'discard' } }, { number: 2, basedOn: { id: 'one', version: 2 } }])
  expect(trials()[0]).not.toHaveProperty('replaced')
  const corrected = await tried({ action: 'record', results: [local('one', 4, 100)] })
  expect(corrected).toMatchObject({ trial: { number: 1, metrics: { spread: 4 }, replaced: [{ version: 2, review: { verdict: 'discard', note: 'Worse' } }] }, spent: { runs: 2 } })
  expect(corrected.trial).not.toHaveProperty('review')
  expect(corrected).not.toHaveProperty('otherVersions')
  expect(corrected.next).toContain('Conclude')
  await tried({ action: 'conclude', id: 'one', verdict: 'inconclusive', note: 'Close to the second' })
  expect(trials()).toMatchObject([{ value: 4, review: { verdict: 'inconclusive' } }, { value: 3, best: true, basedOn: { version: 3 } }])
  expect(trials()).toHaveLength(2)
  expect(record().work.versions.filter(row => row.trial.id === 'one').map(row => row.trial.reported![0]!.value)).toEqual([40, 40, 4])
})

it('points out a final test with exactly the value of the trial it checks, and nothing when they differ or cannot be compared', async () => {
  const { tried, trials } = await host()
  const result = (id: string, metrics: object, more: object = {}) => ({ id, source: 'local', title: id, hypothesis: 'Does it hold?', metrics, verdict: 'keep', note: 'Measured', ...more })
  const tested = (basedOn: string, metrics: object, more: object = {}) => tried({ action: 'record', results: [result('final', metrics, { purpose: 'final', basedOn, ...more })] })
  const finalOn = (id: string) => trials().find(row => row.id === id)!.final
  await tried({ action: 'record', goal: 'Fewer gaps', objective: { metric: 'error_val', direction: 'min', target: 1 }, results: [
    result('chosen', { error_val: 0.8377 }), result('older', { practice: 0.9 }, { change: 'Another measure' }),
  ] })
  await tested('chosen', { error_val: 0.8377, error_test: 0.8111 }, { change: 'Other data' })
  expect(finalOn('chosen')).toEqual({ id: 'final', version: 1, value: 0.8377, unchanged: true })
  expect((await tried({ action: 'read' })).trials.find((row: { id: string }) => row.id === 'chosen')).toMatchObject({ finalTest: 0.8377, finalTestUnchanged: true })
  expect(await tried({ action: 'read', id: 'chosen' })).toMatchObject({ trial: { finalTest: { value: 0.8377, caution: expect.stringContaining('probably not measured on new data') } } })
  // The conclusion may explain a tie, so a concluded test is still accepted and the hint asks for that reason.
  expect((await tried({ action: 'read', id: 'final' })).next).toMatch(/^These numbers are exactly those of "chosen": "error_val"\..*Unless your conclusion says why/u)
  await tested('chosen', { error_val: 0.8111 })
  expect(finalOn('chosen')).toEqual({ id: 'final', version: 2, value: 0.8111 })
  expect((await tried({ action: 'read', id: 'final' })).next).toContain('the final result of "chosen"')
  expect((await tried({ action: 'read', id: 'chosen' })).trial.finalTest).toEqual({ id: 'final', value: 0.8111 })
  await tested('older', { error_val: 0.8377 })
  expect(finalOn('older')).toEqual({ id: 'final', version: 3, value: 0.8377 })
  expect((await tried({ action: 'read', id: 'final' })).next).not.toContain('exactly those of')
})

it.each<[string, object, object, object[], RegExp?]>([
  ['whole numbers alone', { right: 1, seconds: 2.5 }, { right: 1, seconds: 2.5 }, []],
  ['whole numbers and an equal limit', { right: 1, harm: 0.0312 }, { right: 1, harm: 0.0312 }, [{ metric: 'harm', max: 0.1 }], /exactly those of "chosen": "right", "harm"\./u],
  ['an equal result and another limit', { right: 0.93, harm: 0.0312 }, { right: 0.93, harm: 0.04 }, [{ metric: 'harm', max: 0.1 }]],
  ['another result and an equal limit', { right: 0.93, harm: 0.0312 }, { right: 0.9, harm: 0.0312 }, [{ metric: 'harm', max: 0.1 }]],
  ['an equal result and a limit only one reports', { right: 0.93 }, { right: 0.93, harm: 0.04 }, [{ metric: 'harm', max: 0.1 }], /exactly those of "chosen": "right"\./u],
])('compares a final test with its trial by the objective and the limits: %s', async (_name, chosen, final, guards, hint) => {
  const { tried, trials } = await host()
  const result = { source: 'local', hypothesis: 'Does it hold?', verdict: 'keep', note: 'Measured' }
  await tried({ action: 'record', goal: 'Right answers', objective: { metric: 'right', direction: 'max', guards }, results: [
    { ...result, id: 'chosen', title: 'Chosen', metrics: chosen }, { ...result, id: 'final', title: 'Test', change: 'Other data', purpose: 'final', basedOn: 'chosen', metrics: final },
  ] })
  expect(trials()[0]!.final!.unchanged).toBe(hint && true)
  expect((await tried({ action: 'read', id: 'final' })).next).toMatch(hint ?? /the final result of "chosen"/u)
})

it.each([
  ['places a solution that was chosen by another measure by its final test', {}, { id: 'chosen', value: 0.25, measuredBy: 'final', target: { reached: true } }],
  ['keeps the present solution ahead when that final test crosses a limit', { guards: [{ metric: 'gain', max: 0.2 }] }, { id: 'now', value: 0.1, target: { reached: false } }],
])('%s', async (_name, limits, best) => {
  const { tried, jobs } = await host()
  await tried({ action: 'record', goal: 'Better answers', objective: { metric: 'gain', direction: 'max', target: 0.2, ...limits }, results: [
    { id: 'now', source: 'local', title: 'Present way', hypothesis: 'Where do we stand?', metrics: { gain: 0.1 }, verdict: 'keep', note: 'The figure to beat' },
    { id: 'chosen', source: 'local', title: 'Small model', hypothesis: 'Does it understand more?', change: 'Trained', metrics: { practice: 0.9 }, verdict: 'keep', note: 'Best in practice' },
  ] })
  expect((await tried({ action: 'read' })).best).toMatchObject({ id: 'now' })
  await tried({ action: 'start', id: 'final', title: 'Unseen questions', purpose: 'final', basedOn: 'chosen', hypothesis: 'Does it hold?', files: ['main.py'], outputs })
  await jobs.outcomes[0]
  expect((await tried({ action: 'read' })).best).toMatchObject(best)
  // A final test that was rejected cannot carry the solution either.
  await tried({ action: 'conclude', id: 'final', verdict: 'discard', note: 'Too few questions' })
  expect((await tried({ action: 'read' })).best).toMatchObject({ id: 'now', value: 0.1 })
})

it('keeps the goal and the measure when a trial is added to ranked results, and changes them in a save of their own', async () => {
  const { tried, refused, record, latest, ask, jobs } = await host()
  const objective = { metric: 'gain', direction: 'max', target: 0.2 }
  await tried({ action: 'start', id: 'one', title: 'One', hypothesis: 'Does it help?', files: ['main.py'], outputs, goal: 'Answer more customers', objective })
  await jobs.outcomes[0]
  await tried({ action: 'conclude', id: 'one', verdict: 'keep', note: 'It helps' })
  ask.mockClear()
  const sealed = { metric: 'gain_sealed', direction: 'max', target: 0.2 }
  const final = { action: 'start', id: 'final', title: 'Unused examples', hypothesis: 'Does it hold?', basedOn: 'one', purpose: 'final', files: ['main.py'], outputs }
  for (const [extra, reply] of [
    [{ objective: sealed }, /Leave out objective\. "gain" ranks .*purpose final with basedOn.* as "gain"\. Only when .* save the new objective without a trial/u],
    [{ goal: 'Check unused examples' }, /Nothing was saved\. Leave out goal\. The work keeps "Answer more customers"\. Only when .* save the new goal without a trial/u],
    [{ goal: 'Check unused examples', objective: sealed }, /Leave out objective.*Leave out goal.*save the new goal and objective without a trial/u],
  ] as const) {
    expect(await refused({ ...final, ...extra })).toMatch(reply)
  }
  expect([latest('final'), ask.mock.calls.length, record().work.goal]).toEqual([undefined, 0, 'Answer more customers'])
  // The same goal and measure may be repeated, and limits may be added under it.
  await tried({ ...final, goal: 'Answer more customers', objective: { ...objective, target: 0.25 } })
  await jobs.outcomes[1]
  await tried({ action: 'save', goal: 'Answer spoken questions', objective: sealed })
  expect(record().work).toMatchObject({ goal: 'Answer spoken questions', objective: sealed })
  write('main.py', 'other questions')
  await tried({ action: 'start', id: 'two', title: 'Two', hypothesis: 'And spoken?', change: 'Spoken questions', files: ['main.py'], outputs, objective: { ...sealed, target: 0.3 }, conclusions: [{ id: 'final', verdict: 'keep', note: 'It holds' }] })
})

it('keeps the goal and the measure when a result is recorded, also when only a final test ranks the trials', async () => {
  const { tried, refused, record } = await host()
  const result = (id: string, metrics: object, more: object = {}) => ({ id, source: 'user', title: id, metrics, ...more })
  await tried({ action: 'record', objective: { metric: 'practice', direction: 'max' }, results: [result('chosen', { practice: 0.9 })] })
  expect(record().work.goal).toBeUndefined()
  await tried({ action: 'record', goal: 'Answer more customers', results: [result('second', { practice: 0.8 })] })
  await tried({ action: 'save', objective: { metric: 'gain', direction: 'max' } })
  await tried({ action: 'record', results: [result('final', { gain: 0.3 }, { purpose: 'final', basedOn: 'chosen' })] })
  const other = { action: 'record', goal: 'Test again', objective: { metric: 'gain_sealed', direction: 'max' }, results: [result('again', { gain_sealed: 0.2 })] }
  expect(await refused(other)).toMatch(/Leave out objective\. "gain" ranks.*Leave out goal\. The work keeps "Answer more customers"/u)
  expect(record().work).toMatchObject({ goal: 'Answer more customers', objective: { metric: 'gain' } })
  expect(record().work.latest.has('again')).toBe(false)
})

it('asks about a percentage that arrives as a share of one, also when it seems to keep a limit', async () => {
  const { tried } = await host()
  const objective = { metric: 'right', direction: 'max', unit: '%', target: 95, guards: [{ metric: 'missed', unit: '%', max: 5 }, { metric: 'wait', max: 5 }] }
  const cautionOf = async (id: string, metrics: object) => {
    await tried({ action: 'record', objective, results: [{ id, source: 'user', title: id, metrics }] })
    return (await tried({ action: 'read', id })).standing.caution as string | undefined
  }
  expect(await cautionOf('shares', { right: 0.94, missed: 0.09, wait: 0.5 })).toContain('right, missed should be in %')
  expect(await cautionOf('percent', { right: 94, missed: 9, wait: 0.5 })).toBeUndefined()
  // Nothing missed is nothing in either form.
  expect(await cautionOf('none', { right: 94, missed: 0, wait: 0.5 })).toBeUndefined()
  await tried({ action: 'save', objective: { ...objective, metric: 'sold_out', direction: 'min', target: 0.5, guards: [] } })
  await tried({ action: 'record', results: [{ id: 'small', source: 'user', title: 'small', metrics: { sold_out: 0.16 } }] })
  expect((await tried({ action: 'read', id: 'small' })).standing).not.toHaveProperty('caution')
})

it('blames a trial from before the measure changed only for limits it reported', async () => {
  const { tried } = await host()
  await tried({ action: 'record', objective: { metric: 'gain', direction: 'max' }, results: [
    { id: 'silent', source: 'user', title: 'Silent', metrics: { gain: 0.1 } }, { id: 'slow', source: 'user', title: 'Slow', metrics: { gain: 0.2, wait: 9 } },
  ] })
  await tried({ action: 'save', objective: { metric: 'gain_spoken', direction: 'max', guards: [{ metric: 'wait', max: 5 }] } })
  await tried({ action: 'record', results: [{ id: 'new', source: 'user', title: 'New', metrics: { gain_spoken: 0.3 } }] })
  const { trials } = await tried({ action: 'read' }) as { trials: { id: string; breaches?: string[] }[] }
  expect(trials.map(({ id, breaches }) => [id, breaches])).toEqual([['silent', undefined], ['slow', ['wait']], ['new', ['wait']]])
})

it('starts a new ranking when the test questions change and keeps the old results in the list', async () => {
  const { tried, trials } = await host()
  const scored = (id: string, metrics: object, note: string, done = false) =>
    ({ id, source: 'local', title: id, hypothesis: 'Does it understand?', change: id, metrics, verdict: 'keep', note, done })
  await tried({ action: 'record', goal, objective: { metric: 'right', direction: 'max', baseline: 60, target: 90, guards: [{ metric: 'wrong', max: 2 }] }, results: [
    scored('model', { right: 80, wrong: 1 }, 'Better'), scored('rules', { right: 100, wrong: 0 }, 'All right', true),
  ] })
  expect((await tried({ action: 'read' })).best).toMatchObject({ id: 'rules', target: { reached: true } })
  const changed = await tried({ action: 'save', objective: { metric: 'right_spoken', direction: 'max', target: 85 } })
  expect(changed).toMatchObject({ objective: { metric: 'right_spoken', guards: [{ metric: 'wrong' }] }, trials: [{ id: 'model' }, { id: 'rules' }] })
  for (const field of ['best', 'runsWithoutProgress']) expect(changed).not.toHaveProperty(field)
  expect(changed.objective).not.toHaveProperty('baseline')
  for (const row of trials()) for (const field of ['value', 'best', 'breaches']) expect(row).not.toHaveProperty(field)
  expect(await tried({ action: 'read', id: 'rules' })).toMatchObject({ next: expect.stringContaining('does not count for the target') })
  const measured = await tried({ action: 'record', results: [scored('spoken', { right_spoken: 30, wrong: 2 }, 'A fair start')] })
  expect(measured.standing).toMatchObject({ value: 30, best: true, target: { reached: false } })
  for (const field of ['vsBest', 'vsBaseline']) expect(measured.standing).not.toHaveProperty(field)
})
