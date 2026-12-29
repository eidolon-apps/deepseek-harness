import { memoryRecord, approved } from './support/record.ts'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { approvalText } from '../src/train/approval.ts'
import { amend, type Amendment } from '../src/train/brief.ts'
import { describe as describeBrief, describeRun } from '../src/train/context.ts'
import { errors, inspectTable, measureBaseline, status, TEMPLATES, writeBrief } from '../src/train/operations.ts'
import { namesFolder } from '../src/train/kept.ts'
import { TrainingRecord } from '../src/train/record.ts'
import { Runs } from '../src/train/runs.ts'
import { handOverBelow, judge, report, rowsNeeded, score } from '../src/train/score.ts'
import { divide } from '../src/train/split.ts'
import { readTable } from '../src/train/table.ts'
import { trialPage } from '../src/train/trial-page.ts'
import { Jobs } from './support/jobs.ts'
import { CUTOFF, deserved, INJECTED, PERFECT_RULES, repairsCsv } from './support/repairs.ts'
import { ScriptedInfra } from './support/scripted-infra.ts'

let local: TrainingRecord
let folder: string
let home: string
let infra: ScriptedInfra
let jobs: Jobs
let runs: Runs
const follower = {}
const first: Amendment = {
  goal: '挑出要停业的报修', data: 'repairs.csv', input: ['报修内容'], answer: '实际处理',
  filters: [{ column: '报修日期', op: 'from', value: CUTOFF }],
  main: { metric: 'miss', of: '停业' },
  limits: [{ metric: 'miss', of: '停业', max: 5, chosen_by: 'user' }, { metric: 'manual', max: 20, chosen_by: 'agent' }],
}
const method: Amendment = { method: { summary: 'small text classifier', code: 'method', gpus: 0, params: { strength: 10 } }, minutes: 5, chosen_by_agent: ['method', 'minutes'] }

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'eidolon-record-'))
  home = mkdtempSync(join(tmpdir(), 'eidolon-train-'))
  writeFileSync(join(folder, 'repairs.csv'), repairsCsv())
  mkdirSync(join(folder, 'method'))
  for (const name of ['train.py', 'predict.py']) writeFileSync(join(folder, 'method', name), '# code\n')
  writeFileSync(join(folder, 'method', 'requirements.txt'), 'scikit-learn==1.10.0  # the classifier\n\n')
  infra = new ScriptedInfra()
  jobs = new Jobs()
  local = memoryRecord(folder)
  runs = new Runs(infra, jobs, { home, maxViewBytes: 65536, cpuCores: 2, cpuMemoryMiB: 4096, gpuCores: 4, gpuMemoryMiB: 24576 })
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
  rmSync(home, { recursive: true, force: true })
})

describe('checking a table', () => {
  it('reports the classes, instructions and monthly shifts in the training rows of a matching brief', () => {
    writeBrief(local, { ...first, filters: [], split_by_time: '报修日期' })
    const found = inspectTable(folder, { file: 'repairs.csv', input: ['报修内容'], answer: '实际处理', rows: [37] }, local)
    expect(found).toMatchObject({ on: 'training', version: 1, rows: 168 })
    expect(found.columns.find(({ name }) => name === '实际处理')?.values).toMatchObject({ 停业: expect.any(Number), 当天: expect.any(Number), 普通: expect.any(Number) })
    expect(found.columns.find(({ name }) => name === '报修日期')?.dates).toEqual({ first: '2025-01-06', last: '2025-12-06' })
    expect(found.rows_with_instructions).toEqual([{ row: 37, text: INJECTED }])
    expect(found.shown).toEqual([{ row: 37, cells: expect.objectContaining({ 报修内容: INJECTED }) }])
    const months = found.labels?.by_month ?? {}
    expect(months['2025-03']?.percent['停业']).toBeGreaterThan(months['2025-09']?.percent['停业'] ?? 100)
    expect(Object.values(months).reduce((sum, { rows }) => sum + rows, 0)).toBe(found.rows)
  })

  it('counts inputs that have two answers', () => {
    writeFileSync(join(folder, 'twice.csv'), 'text,label\nsame words,a\nsame words,b\nother,a\nother,a\n')
    expect(inspectTable(folder, { file: 'twice.csv', input: ['text'], answer: 'label' }, local).labels).toMatchObject({ repeated_inputs: 2, conflicts: 1 })
  })

  it('reads a table that Excel saved in GB18030', () => {
    writeFileSync(join(folder, 'gbk.csv'), Buffer.from([0xc4, 0xda, 0xc8, 0xdd, 0x0a, 0xcd, 0xa3, 0xd2, 0xb5, 0x0a]))
    expect(readTable(join(folder, 'gbk.csv')).rows[0]?.cells).toEqual({ 内容: '停业' })
  })

  it('refuses a file that is no table', () => {
    writeFileSync(join(folder, 'notes.docx'), 'x')
    expect(() => inspectTable(folder, { file: 'notes.docx' }, local)).toThrow('convert the table to CSV')
  })
})

describe('the brief', () => {
  it('needs goal, data, and limits for the first version, and names what is still open', () => {
    expect(() => writeBrief(local, { goal: '挑出要停业的报修' })).toThrow('also needs data, input, answer, main, limits')
    const written = writeBrief(local, first)
    expect(written).toMatchObject({ version: 1, open: ['no method yet: write the training code and set method', 'no time limit yet: set minutes'] })
    expect(written.brief.join('\n')).toContain('Chosen by you, not by the user: standard.manual.')
    expect(local.brief?.facts).toMatchObject({ filtered: 88, classes: { 停业: expect.any(Number) } })
  })

  it('changes one field and leaves the rest, and gives a moved limit a new standard version', () => {
    writeBrief(local, first)
    const second = writeBrief(local, { limits: [{ metric: 'miss', of: '停业', max: 3, chosen_by: 'user' }] })
    expect(second.changed).toEqual([{ field: 'standard.miss.停业', from: 5, to: 3 }])
    const third = writeBrief(local, method)
    expect(third.open).toEqual([])
    expect(local.briefs.map(brief => brief.standardVersion)).toEqual([1, 2, 2])
    expect(() => writeBrief(local, { minutes: 5 })).toThrow('nothing differs from version 3')
  })

  it('starts from an older version on request', () => {
    writeBrief(local, { ...first, split_by_time: '报修日期' })
    writeBrief(local, { limits: [{ metric: 'miss', of: '停业', max: 3, chosen_by: 'user' }] })
    writeBrief(local, { input: ['报修内容', '负责部门'], limits: [{ metric: 'miss', of: '停业', max: 8, chosen_by: 'user' }] })
    const fourth = writeBrief(local, { based_on: 2, limits: [{ metric: 'manual', max: 30, chosen_by: 'user' }] })
    expect(fourth).toMatchObject({ version: 4, based_on: 2, changed: [{ field: 'standard.manual', from: 20, to: 30 }] })
    const { draft } = local.brief!
    expect(draft.data.input).toEqual(['报修内容'])
    expect(draft.suggested).toEqual([])
  })

  it('refuses what cannot be judged', () => {
    expect(() => amend(undefined, { ...first, limits: [{ metric: 'miss', max: 5, chosen_by: 'user' }] })).toThrow('miss and false_alarm need `of`')
    expect(() => amend(undefined, { ...first, input: ['报修内容', '实际处理'] })).toThrow('the answer column cannot be an input')
    expect(() => amend(undefined, { ...first, filters: [{ column: '报修日期', op: 'from', value: '去年七月' }] })).toThrow('full date')
    expect(() => writeBrief(local, { ...first, answer: '结果' })).toThrow('the table has no column "结果"')
    expect(writeBrief(local, { ...first, main: { metric: 'miss', of: '漏水' }, limits: [{ metric: 'miss', of: '漏水', max: 5, chosen_by: 'user' }] }).open[0])
      .toContain('no training row has the class "漏水"')
  })

  it('keeps the bundled recipe outside the user directory and fixes a single training cap', () => {
    const before = readdirSync(folder)
    const recipe = { template: 'text-route', summary: '报修分流', minutes: 5 } as const
    expect(() => writeBrief(local, { ...first, method: recipe, minutes: 8 })).toThrow('time limit once')
    expect(writeBrief(local, { ...first, method: recipe }).open).toEqual([])
    expect(local.brief?.draft.minutes).toBe(5)
    expect(readdirSync(folder)).toEqual(before)
    expect(() => writeBrief(local, { method: { params: { miss_cost: 2 } } })).toThrow('priority_label')
    expect(() => writeBrief(local, { method: { params: { label_names: '{}' } } })).toThrow('label_names')
    expect(() => writeBrief(local, { method: { gpus: 1 } })).toThrow('no GPU')
  })

  it('copies a template once and never over edited code', () => {
    const written = writeBrief(local, { ...first, method: { template: 'text-classify-small', summary: 'small text classifier' }, minutes: 5 })
    expect(written.open).toEqual([])
    expect(local.brief?.draft.method).toMatchObject({ code: 'text-classify-small', gpus: 0 })
    writeFileSync(join(folder, 'text-classify-small', 'train.py'), '# mine\n')
    writeBrief(local, { method: { template: 'text-classify-small', params: { strength: 3 } } })
    expect(readFileSync(join(folder, 'text-classify-small', 'train.py'), 'utf8')).toBe('# mine\n')
  })

  it('lists every template folder', () => {
    expect(readdirSync(new URL('../skills/eidolon-training/templates', import.meta.url)).toSorted()).toEqual([...TEMPLATES].toSorted())
  })

  it('removes only named method parameters and preserves older versions and their user choices', () => {
    writeBrief(local, { ...first, ...method })
    writeBrief(local, { method: { params: { mode: 'adapter', rank: 8, freeze: false, offset: 0 } }, chosen_by_agent: ['method'] })
    const removed = writeBrief(local, { method: { params: { mode: 'last', rank: null } } })
    expect(removed.changed).toContainEqual({ field: 'method.params.rank', from: 8 })
    expect(() => writeBrief(local, { method: { params: { rank: null } } })).toThrow('nothing differs')
    writeBrief(local, { method: { params: { mode: 'adapter', rank: 4 } } })
    writeBrief(local, { based_on: 2, method: { params: { strength: null } } })
    const drafts = local.briefs.map(value => value.draft)
    const untouched = { strength: 10, freeze: false, offset: 0 }
    expect(drafts[1]?.method?.params).toEqual({ ...untouched, mode: 'adapter', rank: 8 })
    expect(drafts[2]?.method?.params).toEqual({ ...untouched, mode: 'last' })
    expect(drafts[2]?.suggested).toContain('method.params.strength')
    expect(drafts[2]?.suggested).not.toContain('method.params.rank')
    expect(drafts[3]?.method?.params).toEqual({ ...untouched, mode: 'adapter', rank: 4 })
    expect(drafts[3]?.suggested).not.toContain('method.params.rank')
    expect(drafts[4]?.method?.params).toEqual({ mode: 'adapter', rank: 8, freeze: false, offset: 0 })
    expect(drafts[4]?.suggested).toContain('method.params.rank')
    for (const draft of drafts) expect(Object.values(draft.method!.params)).not.toContain(null)
  })

  it('says which limits the acceptance rows are too few to confirm', () => {
    const [limit] = writeBrief(local, first).too_few_rows_to_confirm ?? []
    expect(limit).toMatchObject({ limit: 'miss.停业', max: 5, needed: 52 })
    expect(limit?.rows).toBeLessThan(20)
  })

  it('marks limits as the choice of the agent, one by one or all of a call', () => {
    expect(amend(undefined, first).suggested).toEqual(['standard.manual'])
    expect(amend(undefined, { ...first, chosen_by_agent: ['limits', 'answer'] }).suggested).toEqual(['data.answer', 'standard.miss.停业', 'standard.manual'])
  })

  it('is described for the next request with its last run', () => {
    writeBrief(local, first)
    expect(describeBrief(local.brief!).join('\n')).toContain('"停业" missed at most 5%; handed to a person at most 20%')
  })
})

describe('dividing and scoring', () => {
  it('keeps every input in one part, also after the filters change', () => {
    const table = readTable(join(folder, 'repairs.csv'))
    const data = amend(undefined, first).data
    const wide = divide(table, { ...data, filters: [] }).parts
    const narrow = divide(table, data).parts
    const inputs = (rows: readonly { input: string }[]) => new Set(rows.map(({ input }) => input))
    expect([...inputs(narrow.test)].filter(input => inputs(wide.train).has(input) || inputs(wide.dev).has(input))).toEqual([])
    expect(narrow.train.length + narrow.dev.length + narrow.test.length).toBe(152)
    expect(divide(structuredClone(table), data).parts.test).toEqual(narrow.test)
  })

  it('puts the newest rows into acceptance when divided by time', () => {
    const table = readTable(join(folder, 'repairs.csv'))
    const { parts } = divide(table, { ...amend(undefined, first).data, splitByTime: '报修日期' })
    expect(Math.min(...parts.test.map(({ id }) => id))).toBeGreaterThan(Math.max(...parts.dev.map(({ id }) => id)))
    expect(Math.min(...parts.dev.map(({ id }) => id))).toBeGreaterThan(Math.max(...parts.train.map(({ id }) => id)))
  })

  it('counts a row that a person checks as neither missed nor wrong', () => {
    const examples = [1, 2, 3, 4].map(id => ({ id, input: String(id), answer: id <= 2 ? 'urgent' : 'normal' }))
    const rows = judge(examples, [
      { id: 1, output: 'normal', confidence: 0.5 }, { id: 2, output: 'urgent', confidence: 0.9 },
      { id: 3, output: 'urgent', confidence: 0.8 }, { id: 4, output: 'normal', confidence: 0.9 },
    ], 0.6)
    expect(score({ metric: 'miss', of: 'urgent' }, rows)).toMatchObject({ value: 0, of: 2 })
    expect(score({ metric: 'false_alarm', of: 'urgent' }, rows)).toMatchObject({ value: 50, errors: 1 })
    expect(score({ metric: 'manual' }, rows)).toMatchObject({ value: 25 })
    expect(score({ metric: 'wrong' }, rows)).toMatchObject({ errors: 1, of: 3 })
  })

  it('uses the allowance for a person when the rows are too few to confirm a limit', () => {
    const standard = { main: { metric: 'miss' as const, of: 'urgent' }, limits: [{ metric: 'miss' as const, of: 'urgent', max: 5 }, { metric: 'manual' as const, max: 20 }] }
    const asked = (count: number) => Array.from({ length: count }, (_, id) => ({ id, input: String(id), answer: 'urgent' }))
    const right = (count: number) => asked(count).map(({ id }) => ({ id, output: 'urgent', confidence: (id + 1) / count }))
    // 3 of 40 rows stay within 20% for new rows as well; 4 of 40 do not.
    expect(handOverBelow(standard, asked(40), right(40))).toBe(4 / 40)
    expect(handOverBelow(standard, asked(60), right(60))).toBeUndefined()
    expect(handOverBelow({ ...standard, limits: standard.limits.slice(0, 1) }, asked(40), right(40))).toBeUndefined()
    expect(handOverBelow(standard, asked(3), right(3))).toBeUndefined()
  })

  it('does not call a limit met on too few rows', () => {
    const standard = { main: { metric: 'wrong' as const }, limits: [{ metric: 'wrong' as const, max: 5 }] }
    const rows = (count: number) => judge(Array.from({ length: count }, (_, id) => ({ id, input: '', answer: 'a' })), Array.from({ length: count }, (_, id) => ({ id, output: 'a' })), undefined)
    expect(report(standard, rows(20))).toMatchObject({ verdict: 'unclear', limits: [{ needed: 52 }] })
    expect(report(standard, rows(52)).verdict).toBe('met')
    expect(rowsNeeded(5, 0.02)).toBeGreaterThan(52)
    expect(rowsNeeded(0)).toBeUndefined()
    expect(rowsNeeded(5, 0.05)).toBeUndefined()
    expect(report(standard, rows(200)).verdict).toBe('met')
    expect(report(standard, judge([{ id: 1, input: '', answer: 'a' }], [{ id: 1, output: 'b' }], undefined)).verdict).toBe('missed')
  })
})

describe('training', () => {
  const ready = () => { writeBrief(local, first); return writeBrief(local, method).version }

  it('measures what is used today on the self-test rows', () => {
    writeBrief(local, first)
    expect(measureBaseline(local, { kind: 'keywords', rules: PERFECT_RULES, otherwise: '普通' })).toMatchObject({ on: 'self-test', limits: [{ name: 'miss.停业', value: 0 }, { name: 'manual', value: 0 }] })
    expect(measureBaseline(local, { kind: 'constant', answer: '普通' }).limits[0]).toMatchObject({ value: 100, verdict: 'missed' })
    expect(() => measureBaseline(local, { kind: 'column', column: '无' })).toThrow('no column')
  })

  it('writes the card from the brief', () => {
    ready()
    expect(approvalText(local.brief!, infra.identity).zh).toBe('训练目标为 small text classifier。只用 CPU，训练加验收最多 5 分钟。会把 repairs.csv 里的 152 条数据和训练代码传到 Eidolon Infra（https://test.invalid / team / test-user / dev）。')
  })

  it('recognizes a call that names the folder with the acceptance rows', () => {
    const kept = join(homedir(), '.dsh', 'eidolon-train')
    expect(namesFolder({ command: `cat ${kept}/p/run-1.json` }, kept)).toBe(true)
    expect(namesFolder({ options: [{ path: '~/.dsh/eidolon-train/p' }] }, kept)).toBe(true)
    expect(namesFolder({ command: 'cat .eidolon/record.jsonl', path: join(homedir(), '.dsh') }, kept)).toBe(false)
    expect(namesFolder(undefined, kept)).toBe(false)
  })

  it('gives a run the memory of its version and names it on the card', async () => {
    writeBrief(local, { ...first, ...method })
    const { version } = writeBrief(local, { method: { memory_gib: 16 }, chosen_by_agent: ['method'] }) as { version: number }
    expect(approvalText(local.brief!, infra.identity).zh).toContain('只用 CPU、16 GB 内存，')
    const { run } = await approved(runs, local, version, follower)
    expect(JSON.parse(readFileSync(join(home, local.id, `${run}.json`), 'utf8'))).toMatchObject({ memory: 16384 })
    expect(status(local, runs, undefined, follower)).toMatchObject({ runs: [{ memory_gib: 16 }] })
  })

  it('submits once, judges the result on the acceptance rows, and records it', async () => {
    const version = ready()
    measureBaseline(local, { kind: 'constant', answer: '普通' })
    const { run } = await approved(runs, local, version, follower)
    const order = JSON.parse(readFileSync(join(home, local.id, `${run}.json`), 'utf8')) as { train: object[]; test: object[]; requirements: string[]; cpu: number }
    expect(order).toMatchObject({ requirements: ['scikit-learn==1.10.0'], cpu: 2, gpus: 0, seconds: 300, args: { strength: 10, classes: expect.arrayContaining(['停业', '当天', '普通']) } })
    expect(order.test[0]).not.toHaveProperty('answer')
    expect(await jobs.outcomes[0]).toMatchObject({ status: 'completed' })
    const found = status(local, runs, undefined, follower) as { detail: Record<string, unknown>; runs: object[] }
    expect(found.detail).toMatchObject({
      run: 'run-1', state: 'done', seconds: 40, acceptance_use: 1,
      acceptance: { verdict: expect.any(String) }, baseline_on_acceptance: { verdict: 'missed' }, model: { path: 'run-1/model' },
    })
    expect(infra.commands).toEqual(['start run-1.json'])
    expect(errors(local, runs, {})).toMatchObject({ run: 'run-1', on: 'self-test' })
    expect(describeRun(local.reopen().run())).toContain('run-1 (version 2) done; acceptance')
  })

  it('says when a method is only described differently', () => {
    const version = ready()
    const described = writeBrief(local, { method: { summary: 'ignores the shop names' } })
    expect(described).toMatchObject({ version: version + 1, changed: [{ field: 'method.summary' }], warning: expect.stringContaining('trained as before') })
    writeFileSync(join(folder, 'method', 'train.py'), '# ignores the shop names\n')
    const done = writeBrief(local, { method: { summary: 'ignores the names of the shops' } })
    expect(done.changed?.map(({ field }) => field)).toEqual(['method.summary', 'content of the training code'])
    expect(done.warning).toBeUndefined()
  })

  it('refuses an older version, a changed table, changed code, and a second run at the same time', async () => {
    const version = ready()
    expect(() => runs.prepare(local, version - 1)).toThrow('is not the newest')
    writeFileSync(join(folder, 'method', 'train.py'), '# changed\n')
    expect(() => runs.prepare(local, version)).toThrow('the training code changed after version 2')
    const { changed, version: next } = writeBrief(local, {})
    expect(changed).toEqual([{ field: 'content of the training code' }])
    infra.hold = true
    await approved(runs, local, next, follower)
    expect(() => runs.prepare(local, next)).toThrow('run-1 has not ended')
    writeFileSync(join(folder, 'repairs.csv'), `${repairsCsv()}"R9999","2026-05-01","新的一行","普通","设备"\n`)
    infra.release?.()
  })

  it('shows that the mistakes sit in the months whose answers are wrong', async () => {
    writeBrief(local, { ...first, ...method, filters: [], chosen_by_agent: [] })
    infra.oracle = deserved
    await approved(runs, local, 1, follower)
    await jobs.outcomes[0]
    const found = errors(local, runs, {}) as { wrong: number; wrong_of_all_by_month: Record<string, string>; examples: { right: string }[] }
    expect(found.wrong).toBeGreaterThan(0)
    expect(found.examples.every(({ right }) => right === '停业')).toBe(true)
    expect(Object.entries(found.wrong_of_all_by_month).filter(([, share]) => !share.startsWith('0 of ')).every(([month]) => month < '2025-07')).toBe(true)
  })

  it('reports a failed run with its error and keeps the brief', async () => {
    const version = ready()
    infra.faults = ['CUDA out of memory']
    await approved(runs, local, version, follower)
    expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed', result: 'code\nCUDA out of memory' })
    expect((status(local, runs, undefined, follower) as { detail: object }).detail).toMatchObject({ state: 'failed', error: 'code\nCUDA out of memory' })
    expect(local.active).toBeUndefined()
  })

  it('tells where a run is, and stops it on request', async () => {
    const version = ready()
    infra.hold = true
    await approved(runs, local, version, follower)
    await expect.poll(() => (status(local, runs, undefined, follower) as { detail: { stage?: string } }).detail.stage).toBe('training')
    expect((status(local, runs, 'run-1', follower) as { detail: object }).detail).toMatchObject({ state: 'active', seconds: 12, line: 'epoch 1 of 3' })
    const record = local
    await runs.stop(record, record.run('run-1'))
    expect(await jobs.outcomes[0]).toMatchObject({ status: 'killed', detail: 'run-1 was stopped' })
    expect(local.run('run-1').end).toMatchObject({ status: 'stopped', seconds: 12 })
    expect(infra.commands).toEqual(['start run-1.json', 'stop run-1.json'])
  })

  it('follows a run again after a restart without submitting it twice', async () => {
    const version = ready()
    infra.hold = true
    await approved(runs, local, version, follower)
    await expect.poll(() => local.run('run-1').submitted).toBe(true)
    jobs.cancels[0]?.('jobs service disposed')
    expect(await jobs.outcomes[0]).toMatchObject({ status: 'killed', detail: 'no longer following run-1, which continues on Eidolon Infra' })
    infra.hold = false
    const again = new Runs(infra, jobs, { home, maxViewBytes: 65536, cpuCores: 2, cpuMemoryMiB: 4096, gpuCores: 4, gpuMemoryMiB: 24576 })
    again.resume(local, follower)
    expect(await jobs.outcomes[1]).toMatchObject({ status: 'completed' })
    expect(infra.commands).toEqual(['start run-1.json', 'follow run-1.json'])
    expect(local.runs).toHaveLength(1)
  })

  it('ends a run that could not be submitted, so that the next one can start', async () => {
    const version = ready()
    const python = infra.python.bind(infra)
    infra.python = (argv, options) => argv[0].endsWith('identity.py') ? python(argv, options)
      : Promise.resolve({ exitCode: 3, stderr: 'not signed in' })
    await approved(runs, local, version, follower)
    expect(await jobs.outcomes[0]).toMatchObject({ status: 'failed', result: 'the user has to sign in on the Eidolon Infra plugin page' })
    expect(local.run('run-1').end).toMatchObject({ status: 'failed' })
  })
})

it('keeps the private trial form, limited visitor link and stopped record distinct', () => {
  const page = trialPage('nonce', false, 2, true)
  expect(page).toContain('<h1>试用模型</h1>')
  expect(page).toContain('aria-describedby="help"')
  expect(page).toContain('id="submit" type="submit" disabled')
  expect(page).toContain('id="invite"')
  const guest = trialPage('nonce', true, undefined, false)
  expect(guest).toContain('id="trial"')
  expect(guest).not.toContain('id="invite"')
  const inactive = trialPage('nonce', false, undefined, true)
  expect(inactive).toContain('请回到原对话查看发布记录')
  expect(inactive).not.toContain('<form')
  expect(inactive).not.toContain('<script')
})
