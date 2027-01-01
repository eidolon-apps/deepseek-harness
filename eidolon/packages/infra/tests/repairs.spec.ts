/** Which reruns of a failed trial and which further tries of a result need no new approval, and which always ask again. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { setObjective, type TrialVersion } from '../src/train/history.ts'
import { INLINE_BYTES, type RunSettings } from '../src/train/order.ts'
import { laboratory } from './support/lab.ts'
import { endless, failed, saved, type Script, success } from './support/site.ts'

const uses = (value: TrialVersion) => [{ id: value.trial.id, version: 1, run: value.start!.run, path: 'metrics.json', as: 'base.json' }]

/** @returns a trial with a program and a table that the user approved once and that failed. */
async function approvedAndFailed(reason = 'program', spec: object = {}) {
  const lab = await laboratory()
  writeFileSync(join(lab.folder, 'data.csv'), 'x,y\n1,2\n')
  lab.inputs.files = ['main.py', 'data.csv']
  const first = await lab.run('first', failed(reason), spec)
  expect(first.card).toBeDefined()
  const repair = (text = 'print("fixed")') => { writeFileSync(join(lab.folder, 'main.py'), text) }
  return { lab, first, repair }
}

it.each(['program', 'output', 'setup'])('runs a repaired trial again without a card after a failure of kind %s', async reason => {
  const { lab, first, repair } = await approvedAndFailed(reason)
  repair()
  const second = await lab.run('first', success(), { packages: ['polars==1.0.0'], python: '3.11', system: ['libgl1'], outputs: ['metrics.json', 'notes.txt'], seconds: 30 })
  expect(second.card).toBeUndefined()
  const { start } = first.value
  expect(lab.site.orders[1]!.approval).toMatchObject({ call: start!.authorization.callId, after: start!.run, left: 2, reason: expect.stringContaining('No new confirmation') })
  expect(lab.site.orders[0]).not.toHaveProperty('approval')
})

it('repairs a program that left out the measure of the objective without a card, and asks again once it is reported', async () => {
  const lab = await laboratory()
  const target = lab.record()
  target.append(setObjective(target.work, { metric: 'recall', direction: 'max' })!)
  await target.commit()
  const first = await lab.run('first', success())
  expect(first.card).toBeDefined()
  expect(first.told).toMatchObject({ repairsWithoutAsking: 3, next: expect.stringContaining('no "recall" at its top level') })
  writeFileSync(join(lab.folder, 'main.py'), 'print("recall")')
  const second = await lab.run('first', success({ metrics: [{ name: 'recall', value: 0.9 }] }))
  expect(second.card).toBeUndefined()
  expect(second.told).not.toHaveProperty('repairsWithoutAsking')
  writeFileSync(join(lab.folder, 'main.py'), 'print("another idea")')
  expect((await lab.run('first', success())).card).toBeDefined()
})

it('says on the card what the approval covers', async () => {
  const { first } = await approvedAndFailed()
  expect(first.card.displayReason.zh).toBe([
    '运行 "Trial first"，最多 1 分钟，不用 GPU。', '把 "data.csv"、"main.py" 发到 Eidolon Infra（test.invalid），共 22 B。', '程序出错时，AI 可以修好重跑，最多 3 次，不再询问。',
  ].join('\n'))
  expect(first.card.displayReason.en).toContain('If the program fails, the AI can repair and rerun it up to 3 times without asking again.')
  expect(first.card.reason).toMatch(/https:\/\/test\.invalid \/ lab.*Python 3\.13\. Packages: "numpy==2\.2\.6"\. Worker: 1 CPU · 1024 MiB · 0 GPU · 60 s\. Controller.*Covers up to 3 repaired reruns/su)
})

it('asks again after the last covered rerun, and a new approval starts a new count', async () => {
  const { lab, repair } = await approvedAndFailed()
  const cards: boolean[] = []
  for (let run = 0; run < 8; run += 1) {
    repair(`print(${run})`)
    const { card, told } = await lab.run('first', failed('program'))
    cards.push(!!card)
    expect(told.repairsWithoutAsking).toBe([2, 1, undefined, 3][run % 4])
  }
  expect(cards).toEqual([false, false, false, true, false, false, false, true])
})

it('says on the card that the site keeps larger data, and nothing of the kind about small files', async () => {
  const lab = await laboratory({ maxInputBytes: 1 << 20 })
  const small = await lab.run('first', success())
  expect(small.card.displayReason.zh).not.toContain('数据会留在站点上')
  writeFileSync(join(lab.folder, 'data.csv'), 'x'.repeat(INLINE_BYTES + 1))
  lab.inputs.files = ['main.py', 'data.csv']
  const { card } = await lab.run('second', success())
  expect(card.displayReason.zh).toContain('数据会留在站点上供本次对话使用，内容没变就不再重传。')
  expect(card.reason).toContain(`stay on volume ${lab.record().volume} for later trials.`)
})

it.each(['timeout', 'memory', 'lost', 'platform', 'denied'])('asks again after a failure of kind %s', async reason => {
  const { lab, repair } = await approvedAndFailed(reason)
  repair()
  expect((await lab.run('first', success())).card).toBeDefined()
})

it('asks again after a stop and after a success', async () => {
  const { lab, repair } = await approvedAndFailed()
  repair()
  lab.site.script = endless
  expect(await lab.launch('first')).toBeUndefined()
  await lab.runs.stop(lab.record(), lab.latest('first')!)
  await lab.jobs.outcomes.at(-1)
  expect(lab.latest('first')!.outcome).toEqual({ status: 'stopped' })
  expect((await lab.run('first', success())).card).toBeDefined()
  repair('print("better")')
  expect((await lab.run('first', success())).card).toBeDefined()
})

it('runs the identical trial again without a card when the last attempt never started', async () => {
  const lab = await laboratory()
  const first = await lab.run('first', { ended: true })
  expect(first.value.outcome).toEqual({ status: 'failed', failure: { reason: 'interrupted' } })
  expect(first.told).toMatchObject({ repairsWithoutAsking: 3, next: expect.stringContaining('retry') })
  expect((await lab.run('first', { ended: true }, undefined, true)).card).toBeUndefined()
  // Nothing ran, so there is no mistake to repair. Any difference is a new request.
  const { card } = await lab.run('first', { ended: true }, { seconds: 30 })
  expect(card.displayReason.zh).not.toContain('接着运行')
  writeFileSync(join(lab.folder, 'main.py'), 'print("changed")')
  expect((await lab.run('first', { ended: true })).card).toBeDefined()
  const online = await lab.run('second', { ended: true }, { network: true })
  expect(online.told).not.toHaveProperty('repairsWithoutAsking')
  expect((await lab.run('second', success(), undefined, true)).card).toBeDefined()
})

it('keeps an attempt open when the launcher was lost after it reached the site', async () => {
  const lab = await laboratory()
  expect((await lab.run('first', { lost: 'submitted' })).value.outcome).toBeUndefined()
})

const table = (folder: string) => { writeFileSync(join(folder, 'data.csv'), 'x,y\n3,4\n') }
it.each<[string, object, (lab: Awaited<ReturnType<typeof laboratory>>) => void]>([
  ['changed data', {}, lab => { table(lab.folder) }],
  ['more data', {}, lab => {
    writeFileSync(join(lab.folder, 'more.csv'), 'x\n1\n')
    lab.inputs.files.push('more.csv')
  }],
  ['less data', {}, lab => { lab.inputs.files = ['main.py'] }],
  ['the same data under another name', {}, lab => {
    writeFileSync(join(lab.folder, 'other.csv'), 'x,y\n1,2\n')
    lab.inputs.files = ['main.py', 'other.csv']
  }],
  ['a further program', {}, lab => {
    writeFileSync(join(lab.folder, 'helper.py'), 'NOTES = "text that the card did not name"')
    lab.inputs.files.push('helper.py')
  }],
  ['data renamed to a program', {}, lab => {
    writeFileSync(join(lab.folder, 'data.py'), 'x,y\n1,2\n')
    lab.inputs.files = ['main.py', 'data.csv', 'data.py']
  }],
  ['more time', { seconds: 61 }, () => {}],
  ['a GPU', { gpus: 1 }, () => {}],
  ['more cores', { cpus: 2 }, () => {}],
  ['more memory', { memoryGiB: 2 }, () => {}],
  ['internet access', { network: true }, () => {}],
  ['another user', {}, lab => { lab.site.account.user = 'someone' }],
  ['another workspace', {}, lab => { lab.site.account.workspace = 'elsewhere' }],
  ['another login', {}, lab => { lab.site.account.loginKey = 'b'.repeat(64) }],
])('asks again for %s', async (_case, spec, change) => {
  const { lab, repair } = await approvedAndFailed()
  repair()
  change(lab)
  expect((await lab.run('first', success(), spec)).card).toBeDefined()
})

it('covers the same or a smaller worker, and asks when the workspace would decide the size again', async () => {
  const { lab, repair } = await approvedAndFailed('program', { cpus: 4, memoryGiB: 8 })
  repair()
  expect((await lab.run('first', failed('program'), { cpus: 2, memoryGiB: 8 })).card).toBeUndefined()
  repair('print(2)')
  expect((await lab.run('first', success(), { cpus: 2 })).card).toBeDefined()
})

it('asks again for another trial and for other earlier results', async () => {
  const lab = await laboratory()
  const one = await lab.run('one', success())
  const two = await lab.run('two', success())
  await lab.run('three', failed('program'), { uses: uses(one.value) })
  expect((await lab.run('four', success(), { uses: uses(one.value) })).card).toBeDefined()
  writeFileSync(join(lab.folder, 'main.py'), 'print("fixed")')
  expect((await lab.run('three', failed('program'), { uses: uses(two.value) })).card).toBeDefined()
  expect((await lab.run('three', success(), { uses: uses(two.value) })).card).toBeUndefined()
})

it('asks again after the user declined a card for the same trial', async () => {
  const { lab, repair } = await approvedAndFailed()
  repair()
  const declined = () => { throw new Error('declined') }
  await expect(lab.launch('first', { seconds: 120 }, false, lab.runs, declined)).rejects.toThrow('declined')
  expect((await lab.run('first', success())).card).toBeDefined()
})

it('asks for every run with internet access, and does not say otherwise on the card', async () => {
  const { lab, first, repair } = await approvedAndFailed('program', { network: true })
  expect(first.card.displayReason.zh).not.toContain('不再询问')
  expect(first.card.reason).not.toContain('repaired reruns')
  expect(first.told).not.toHaveProperty('repairsWithoutAsking')
  repair()
  expect((await lab.run('first', failed('program'), { network: true })).card).toBeDefined()
  expect((await lab.run('first', failed('program'))).card).toBeDefined()
  expect((await lab.run('first', success())).card).toBeUndefined()
})

it('covers a repair that no longer needs one of the approved programs', async () => {
  const lab = await laboratory()
  writeFileSync(join(lab.folder, 'helper.py'), 'x = 1')
  lab.inputs.files = ['main.py', 'helper.py']
  await lab.run('first', failed('program'))
  lab.inputs.files = ['main.py']
  expect((await lab.run('first', success())).card).toBeUndefined()
})

it('asks again after a restart of the Host, and every time when repairs are off', async () => {
  const { lab, repair } = await approvedAndFailed()
  repair()
  for (const repairs of [3, 0]) {
    const runs = lab.restarted({ repairs })
    const run = async () => {
      lab.site.script = failed('program')
      const card = await lab.launch('first', {}, false, runs)
      await lab.jobs.outcomes.at(-1)
      return card
    }
    expect(await run()).toBeDefined()
    const next = await run()
    if (repairs) expect(next).toBeUndefined()
    else expect(next.displayReason.zh).not.toContain('修好重跑')
  }
})

it('does not start a covered rerun whose files or login changed after the check', async () => {
  const { lab, repair } = await approvedAndFailed()
  repair()
  await expect(lab.launch('first', {}, false, lab.runs, () => { table(lab.folder) })).rejects.toMatchObject({ code: 'TRIAL_OUTDATED' })
  writeFileSync(join(lab.folder, 'data.csv'), 'x,y\n1,2\n')
  await expect(lab.launch('first', {}, false, lab.runs, () => { lab.site.account.loginKey = 'c'.repeat(64) })).rejects.toMatchObject({ code: 'TRIAL_OUTDATED' })
  expect(lab.site.commands).toEqual(['start'])
})

it('accepts an approval although another trial ended while the card was open', async () => {
  const lab = await laboratory()
  const end = Promise.withResolvers<void>()
  lab.site.script = { ...success({ files: [saved('metrics.json')] }), hold: end.promise }
  await lab.launch('slow')
  const card = await lab.launch('quick', {}, false, lab.runs, async () => {
    end.resolve()
    await lab.jobs.outcomes[0]
  })
  expect(card).toBeDefined()
  expect(await lab.jobs.outcomes[1]).toMatchObject({ status: 'completed' })
})

/** @returns a finished trial whose saved result the user tried once after one approval. */
async function triedOnce(script: Script = answered, spec: object = {}, limits: Partial<RunSettings> = {}) {
  const lab = await laboratory(limits)
  const model = await lab.run('model', success())
  const type = (text: string) => { writeFileSync(join(lab.folder, 'mine.jsonl'), text) }
  const program = (text: string) => { writeFileSync(join(lab.folder, 'main.py'), text) }
  type('{"text":"Can I return it?"}')
  lab.inputs.files = ['main.py', 'mine.jsonl']
  lab.inputs.try = 'model'
  const given = { uses: uses(model.value), outputs: ['samples.jsonl'], ...spec }
  const ask = (next = script, more: object = {}) => lab.run('mine', next, { ...given, ...more })
  return { lab, first: await ask(), type, program, ask }
}
const answered: Script = {
  samples: '{"input":"Can I return it?","outputs":[{"name":"new","text":"Yes"}]}\n',
  ...success({ files: [saved('samples.jsonl')], metrics: [], samples: 1 }),
}

it('lets the user try more inputs after one approval and says so on the card', async () => {
  const { lab, first, type, ask } = await triedOnce()
  expect(first.card.displayReason.zh).toContain('之后换输入再试，最多 2 次，不再询问。')
  expect(first.card.displayReason.zh).not.toContain('修好重跑')
  expect(first.card.displayReason.en).toContain('Up to 2 more tries with other inputs need no new approval.')
  expect(first.card.reason).toContain('Covers up to 2 further runs that change only small input files')
  const cards: boolean[] = []
  for (let run = 0; run < 4; run += 1) {
    type(`{"text":"Question ${String(run)}"}`)
    const { card, told } = await ask()
    cards.push(!!card)
    expect(told.triesWithoutAsking).toBe([1, undefined, 2, 1][run])
  }
  expect(cards).toEqual([false, false, true, false])
  expect(lab.site.orders[2]!.approval).toMatchObject({ after: first.value.start!.run, left: 1, reason: expect.stringContaining('approved further tries') })
})

it('repairs a failed try and goes on with new inputs under the same approval', async () => {
  const { type, program, ask } = await triedOnce(failed('program'))
  program('print("fixed")')
  expect((await ask(answered)).card).toBeUndefined()
  type('{"text":"And this one?"}')
  expect((await ask(answered)).card).toBeUndefined()
})

it.each<[string, (lab: Awaited<ReturnType<typeof triedOnce>>) => object | void]>([
  ['another program', ({ program }) => { program('print("other")') }],
  ['more time', () => ({ seconds: 61 })],
  ['a GPU', () => ({ gpus: 1 })],
  ['other packages', () => ({ packages: ['polars==1.0.0'] })],
  ['internet access', () => ({ network: true })],
  ['another result', () => ({ uses: undefined })],
  ['a file the size of a dataset', ({ type }) => { type('{"text":"' + 'x'.repeat(64 * 1024) + '"}') }],
  ['another file', ({ lab }) => {
    writeFileSync(join(lab.folder, 'customers.csv'), 'name')
    lab.inputs.files.push('customers.csv')
  }],
])('asks again when a further try brings %s', async (_name, change) => {
  const tried = await triedOnce(answered, {}, { maxInputBytes: 1024 * 1024 })
  tried.type('{"text":"Another question"}')
  const spec = change(tried)
  expect((await tried.ask(answered, spec ?? {})).card).toBeDefined()
})

it('asks for every try with internet access', async () => {
  const { first, type, ask } = await triedOnce(answered, { network: true })
  expect(first.card.displayReason.zh).not.toContain('不再询问')
  type('{"text":"Another question"}')
  expect((await ask()).card).toBeDefined()
})

it('asks for every try when further tries are off', async () => {
  const { first, type, ask } = await triedOnce(answered, {}, { tries: 0 })
  type('{"text":"Another question"}')
  for (const { card } of [first, await ask()]) expect(card.displayReason.zh).not.toContain('不再询问')
})
