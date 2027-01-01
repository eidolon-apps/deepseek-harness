/** How runs end, what is kept of them, and what a later attempt can reuse. */
import { createHash } from 'node:crypto'
import { rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { laboratory, sessionId } from './support/lab.ts'
import { failed, saved, success } from './support/site.ts'

it('records why a program failed, keeps what it saved, and passes the end of its output to the conversation only', async () => {
  const lab = await laboratory()
  const log = 'x'.repeat(5000) + '\nKeyError: private-column'
  const { outcome, told, value } = await lab.run('first', {
    log, result: {
      seconds: 2, failure: { reason: 'program', exitCode: 1 },
      result: { files: [saved('part.txt')], missing: ['metrics.json'], metrics: [], reloaded: true },
    },
  }, { outputs: ['metrics.json', 'part.txt'] })
  expect(outcome).toMatchObject({ status: 'failed', detail: 'first v1 failed: program' })
  expect(told).toMatchObject({ failure: { reason: 'program', exitCode: 1 }, files: [{ path: 'part.txt', bytes: 10 }], missing: ['metrics.json'], next: expect.any(String) })
  expect(told.output).toHaveLength(4000)
  expect(told.output).toMatch(/KeyError: private-column$/u)
  expect(value.outcome).toMatchObject({ status: 'failed', seconds: 2, failure: { reason: 'program', exitCode: 1 } })
  expect(JSON.stringify(lab.store.get(sessionId))).not.toContain('private-column')
  expect(await lab.results.evidence(lab.record(), value, value.start!.run, { offset: 0, limit: 5 })).toEqual({ log })
})

it.each(['setup', 'denied', 'platform', 'interrupted'] as const)('closes an order that the site refused (%s) and allows a retry', async reason => {
  const lab = await laboratory()
  const refused = await lab.run('first', { refused: true, log: 'No matching distribution', result: { failure: { reason } } })
  expect(refused.outcome).toMatchObject({ status: 'failed', detail: `first v1 failed: ${reason}` })
  expect(refused.told.output).toBe('No matching distribution')
  expect(refused.value.outcome).toEqual({ status: 'failed', failure: { reason } })
  const again = await lab.run('first', success(), undefined, true)
  expect(again.outcome.status).toBe('completed')
  expect(lab.site.commands).toEqual(['start', 'start'])
})

it.each([
  ['a result without its files', { seconds: 1, result: { files: [], missing: [], metrics: [], reloaded: true } }],
  ['a file nobody declared', { seconds: 1, result: { files: [saved('metrics.json'), saved('secret')], missing: [], metrics: [], reloaded: true } }],
  ['results above the workspace limit', { seconds: 1, result: { files: [{ ...saved('metrics.json'), bytes: 1001 }], missing: [], metrics: [], reloaded: true } }],
  ['a reason the protocol does not know', { failure: { reason: 'unknown' } }],
  ['no outcome at all', {}],
])('leaves the order open after %s, until a stop closes it', async (_case, result) => {
  const lab = await laboratory()
  const { outcome, value } = await lab.run('first', { result })
  expect(outcome).toMatchObject({ status: 'failed', detail: expect.stringContaining('Do not start it again') })
  expect(value.outcome).toBeUndefined()
  await lab.runs.stop(lab.record(), value)
  expect(lab.latest('first')!.outcome).toEqual({ status: 'stopped' })
})

it('accepts measurements that were not declared, and any visible file name below a declared folder', async () => {
  const lab = await laboratory()
  const files = [saved('model/epoch=1 (best).ckpt'), saved('model/模型＿最终.bin'), saved('metrics.json')]
  const { outcome } = await lab.run('first', success({ files }), { outputs: ['model/'] })
  expect(outcome.status).toBe('completed')
  const hidden = await lab.run('second', success({ files: [saved('model/\u202Egpj.exe')] }), { outputs: ['model/'] })
  expect(hidden.value.outcome).toBeUndefined()
})

it('reads samples and output by exact attempt', async () => {
  const lab = await laboratory()
  const rows = [1, 2, 3].map(n => ({ input: `q${n}`, reference: `r${n}`, outputs: [{ name: 'model', text: `a${n}` }] }))
  const first = await lab.run('first', { log: 'first attempt', result: { seconds: 1, failure: { reason: 'timeout' } } })
  const { value } = await lab.run('first', {
    ...success({ samples: 3 }), log: 'second attempt', samples: rows.map(row => JSON.stringify(row) + '\n').join(''),
  }, undefined, true)
  const read = (run: string, offset = 0) => lab.results.evidence(lab.record(), value, run, { offset, limit: 2 })
  expect(await read(value.start!.run)).toEqual({ log: 'second attempt', samples: { total: 3, offset: 0, rows: rows.slice(0, 2) } })
  expect(await read(value.start!.run, 2)).toMatchObject({ samples: { total: 3, offset: 2, rows: [rows[2]] } })
  expect(await read(first.value.start!.run)).toEqual({ log: 'first attempt' })
  expect(await read('trial-00000000-0000-4000-8000-000000000000')).toBeUndefined()
  const stored = join(lab.settings.home, lab.record().key, value.start!.run)
  rmSync(stored + '.log')
  symlinkSync(join(lab.folder, 'main.py'), stored + '.log')
  writeFileSync(stored + '.samples.jsonl', '{"input":1}\n')
  expect(await read(value.start!.run)).toBeUndefined()
})

it('shows the files of a sample from the receipt, and returns a copy only while it matches', async () => {
  const lab = await laboratory()
  const digest = (text: string) => createHash('sha256').update(text).digest('hex')
  const kept = (path: string, text: string) => ({ path, bytes: text.length, digest: digest(text) })
  const row = { input: 'walk', outputs: [{ name: 'old', text: 'old.mp4', file: 'old.mp4' }, { name: 'new', text: 'new.mp4', file: 'new.mp4' }, { name: 'lost', text: 'gone.png', file: 'gone.png' }] }
  const { value } = await lab.run('walk', {
    ...success({ files: [kept('old.mp4', 'fell'), kept('new.mp4', 'walked far'), kept('notes.txt', 'text')], metrics: [], samples: 1 }),
    samples: JSON.stringify(row) + '\n', media: { [digest('fell')]: 'fell', [digest('text')]: 'text' },
  }, { outputs: ['old.mp4', 'new.mp4', 'notes.txt'] })
  const run = value.start!.run
  expect(lab.site.orders[0]).toMatchObject({ mediaLimit: lab.settings.maxMediaBytes })
  expect((await lab.results.evidence(lab.record(), value, run, { offset: 0, limit: 5 }))?.samples?.rows).toEqual([{ input: 'walk', outputs: [
    { name: 'old', text: 'old.mp4', media: { path: 'old.mp4', type: 'video/mp4', stored: true } },
    { name: 'new', text: 'new.mp4', media: { path: 'new.mp4', type: 'video/mp4', stored: false } },
    { name: 'lost', text: 'gone.png' },
  ] }])
  const media = (path: string, attempt = run) => lab.results.media(lab.record(), value, attempt, path)
  expect(media('old.mp4')).toMatchObject({ type: 'video/mp4', data: Buffer.from('fell') })
  for (const path of ['new.mp4', 'notes.txt', 'gone.png', '../old.mp4']) expect(media(path), path).toBeUndefined()
  expect(media('old.mp4', 'trial-00000000-0000-4000-8000-000000000000')).toBeUndefined()
  writeFileSync(join(lab.settings.home, lab.record().key, `${run}.media`, digest('fell')), 'fake')
  expect(media('old.mp4')).toBeUndefined()
})

it('pins reused results to their receipt and names them on the card', async () => {
  const lab = await laboratory()
  const files = [saved('metrics.json'), saved('model/weights.bin', 'b'), saved('model/config.json', 'c')]
  const { value } = await lab.run('train', success({ files }), { outputs: ['metrics.json', 'model/'] })
  const uses = [{ id: value.trial.id, version: 1, run: value.start!.run, path: 'model/', as: 'base' }]
  const { card, outcome } = await lab.run('infer', success(), { uses })
  expect(outcome.status).toBe('completed')
  expect(lab.site.orders[1]!.uses).toEqual([{ run: value.start!.run, path: 'model/', as: 'base', files: files.slice(1) }])
  expect(card.displayReason.zh).toContain('接着已保存的 "Trial train · model/" 运行。')
  expect(card.reason).toContain('reads results saved on Infra: "model/ (train v1)"')
  await expect(lab.launch('missing', { uses: [{ ...uses[0]!, path: 'data/' }] })).rejects.toMatchObject({ code: 'TRIAL_INVALID' })
  lab.site.account.workspace = 'elsewhere'
  await expect(lab.launch('infer', { uses })).rejects.toMatchObject({ code: 'TRIAL_NOT_READY' })
  expect(lab.site.commands).toEqual(['start', 'start'])
})

it('refuses a file and an earlier result in the same place', async () => {
  const lab = await laboratory()
  const { value } = await lab.run('main', success())
  const uses = [{ id: value.trial.id, version: 1, run: value.start!.run, path: 'metrics.json', as: 'a.json' }, { id: value.trial.id, version: 1, run: value.start!.run, path: 'metrics.json', as: 'b.json' }]
  expect((await lab.run('both', success(), { uses })).outcome.status).toBe('completed')
  expect(lab.site.orders[1]!.uses).toHaveLength(2)
})

it('continues from the checkpoints of the same program only', async () => {
  const lab = await laboratory()
  const first = await lab.run('long', failed('timeout'))
  const second = await lab.run('long', failed('timeout'), undefined, true)
  expect(first.card.reason).not.toContain('checkpoints')
  expect(second.card.reason).toContain('continues from the checkpoints')
  const more = await lab.run('long', failed('timeout'), { seconds: 3600 })
  expect(more.card.displayReason.zh).toMatch(/最多 1 小时.*就接着运行/su)
  writeFileSync(join(lab.folder, 'main.py'), 'print("changed")')
  await lab.run('long', success(), { seconds: 3600 })
  await lab.run('long', success(), { seconds: 3600 })
  const [one, two] = [first, second].map(row => row.value.start!.run)
  expect(lab.site.orders.map(order => order.checkpointsOf)).toEqual([[], [one], [two, one], [], []])
})

it('states internet access on the card and passes the model hub to such programs only', async () => {
  const lab = await laboratory()
  const offline = await lab.run('offline', success())
  const online = await lab.run('online', success(), { network: true, seconds: 7200 })
  expect(offline.card.displayReason.zh).not.toContain('联网')
  expect(offline.card.reason).toContain('offline')
  expect(online.card.displayReason.zh).toMatch(/最多 2 小时.*联网下载模型或数据.*能把读到的内容发出去/su)
  expect(online.card.reason).toMatch(/internet access.*can send out anything it reads/su)
  expect(lab.site.orders.map(order => order.modelHub)).toEqual([undefined, 'https://models.invalid'])
  await expect(lab.launch('longer', { seconds: 7201 })).rejects.toThrow('at most 7200 seconds')
})

it('tells the agent how long a run has been queued and for how many GPUs', async () => {
  const lab = await laboratory()
  const progress = [{ stage: 'queued', minutes: 0 }, { stage: 'queued', minutes: 6 }]
  await lab.run('gpu', { ...success(), progress }, { gpus: 1 })
  await lab.run('cpu', { ...success(), progress })
  expect(lab.jobs.progress.filter(line => line.startsWith('queued'))).toEqual(['queued for 1 GPU', 'queued for 1 GPU · 6 min', 'queued', 'queued · 6 min'])
})

it('shows the stage, the curve and the last line while a program runs', async () => {
  const lab = await laboratory()
  const end = Promise.withResolvers<void>()
  const series = [{ name: 'loss', points: [{ step: 1, value: 2 }] }]
  lab.site.script = {
    ...success(), hold: end.promise, progress: [
      { stage: 'executing', seconds: 4, line: 'epoch 1\u0007', series }, { stage: 'executing', seconds: 7, line: 'epoch 2', series: 'damaged' }, { stage: 'queued' },
    ],
  }
  await lab.launch('live')
  const shown = () => lab.trials()[0]
  await expect.poll(shown).toMatchObject({ status: 'running', stage: 'executing', seconds: 7, line: 'epoch 2', series })
  end.resolve()
  await lab.jobs.outcomes[0]
  expect(shown()).toMatchObject({ status: 'done', metrics: [{ name: 'score', value: 0.5 }] })
  expect(shown()).not.toHaveProperty('line')
})
