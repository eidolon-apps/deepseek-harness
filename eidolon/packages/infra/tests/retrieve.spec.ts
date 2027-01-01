/** Copies of saved results: which attempt they come from, and what remains after a failure. */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { laboratory } from './support/lab.ts'
import { saved, success } from './support/site.ts'

const files = [saved('metrics.json'), saved('model/weights.bin', 'b'), saved('报告 1.csv', 'c')]
const signal = () => new AbortController().signal

async function finished() {
  const lab = await laboratory()
  const { value } = await lab.run('first', success({ files }), { outputs: ['metrics.json', 'model/', '报告 1.csv'] })
  lab.site.fetch = async (request, folder) => {
    request.files.forEach(({ path }, index) => { writeFileSync(join(folder, String(index)), `copy of ${path}`) })
    return 'finished'
  }
  const left = () => readdirSync(lab.settings.home).filter(name => name.startsWith('fetch-'))
  const get = (paths: string[], more: { run?: string; signal?: AbortSignal } = {}) =>
    lab.results.retrieve(lab.record(), value, more.run ?? value.start!.run, paths, more.signal ?? signal())
  return { lab, value, left, get }
}

it('copies the named files into a private folder until they are disposed', async () => {
  const { lab, value, left, get } = await finished()
  const requests: object[] = []
  const answer = lab.site.fetch
  lab.site.fetch = async (request, folder, stop) => {
    requests.push(request)
    return answer(request, folder, stop)
  }
  const asked = lab.jobs.outcomes.length
  await using copies = await get(['报告 1.csv', 'metrics.json'])
  expect(copies.files.map(({ path, local }) => [path, readFileSync(local, 'utf8')])).toEqual([['报告 1.csv', 'copy of 报告 1.csv'], ['metrics.json', 'copy of metrics.json']])
  expect(requests).toEqual([{ run: value.start!.run, identity: lab.site.account, volume: lab.record().volume, files: [files[2], files[0]] }])
  expect(statSync(dirname(copies.files[0]!.local)).mode & 0o077).toBe(0)
  expect(lab.jobs.outcomes).toHaveLength(asked)
  await copies[Symbol.asyncDispose]()
  expect(left()).toEqual([])
})

it('reads what a failed and an earlier attempt saved', async () => {
  const lab = await laboratory()
  lab.site.held = { 'part.txt': 'half' }
  const part = { result: { seconds: 2, failure: { reason: 'timeout' }, result: { files: [saved('part.txt')], missing: ['metrics.json'], metrics: [], reloaded: true } } }
  const spec = { outputs: ['metrics.json', 'part.txt'] }
  const first = await lab.run('first', part, spec)
  await using early = await lab.results.retrieve(lab.record(), first.value, first.value.start!.run, ['part.txt'], signal())
  const second = await lab.run('first', { result: { failure: { reason: 'platform' } } }, undefined, true)
  await using late = await lab.results.retrieve(lab.record(), second.value, first.value.start!.run, ['part.txt'], signal())
  expect([early, late].map(copies => copies.files.length)).toEqual([1, 1])
  await expect(lab.results.retrieve(lab.record(), second.value, second.value.start!.run, ['part.txt'], signal())).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
})

it.each([
  ['a file the receipt does not name', ['metrics.json', 'secret.txt']],
  ['a folder', ['model/']],
  ['a path outside the results', ['../receipt.json']],
  ['nothing', []],
])('refuses %s without asking the site', async (_case, paths) => {
  const { get, left } = await finished()
  await expect(get(paths)).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
  expect(left()).toEqual([])
})

it('refuses another attempt, another workspace and more bytes than the limit', async () => {
  const { lab, get, left } = await finished()
  await expect(get(['metrics.json'], { run: 'trial-00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
  lab.site.account.workspace = 'elsewhere'
  await expect(get(['metrics.json'])).rejects.toMatchObject({ code: 'TRIAL_NOT_READY' })
  lab.site.account.workspace = 'lab'
  lab.settings.maxFetchBytes = 19
  await expect(get(['metrics.json', 'model/weights.bin'])).rejects.toThrow('at most 19 B')
  expect(left()).toEqual([])
})

it.each([
  ['missing', 'RUN_NOT_FOUND', /no longer holds these files/u],
  ['lost', 'INFRA_FAILED', /Nothing was saved/u],
  ['unreachable', 'INFRA_FAILED', /Nothing was saved/u],
])('keeps no partial copy when the site answers %s', async (stage, code, message) => {
  const { lab, get, left } = await finished()
  lab.site.fetch = async (_request, folder) => {
    writeFileSync(join(folder, '0'), 'half')
    return stage
  }
  await expect(get(['metrics.json'])).rejects.toMatchObject({ code, message: expect.stringMatching(message) })
  expect(left()).toEqual([])
})

it('keeps no partial copy after a cancellation', async () => {
  const { lab, get, left } = await finished()
  const stop = new AbortController()
  let folder = ''
  lab.site.fetch = async (_request, target) => {
    folder = target
    writeFileSync(join(target, '0'), 'half')
    stop.abort(new Error('cancelled'))
    return 'lost'
  }
  await expect(get(['metrics.json'], { signal: stop.signal })).rejects.toThrow('cancelled')
  expect(existsSync(folder)).toBe(false)
  expect(left()).toEqual([])
})
