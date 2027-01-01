/** Copying saved results into the working directory: write permission, exact contents, limits and files already there. */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { chooseFiles, SMALL_BYTES, type Attempt, type HostFiles, type HostPolicy, type WritePolicy } from '../src/train/trial-files.ts'
import { host, partial } from './support/host.ts'
import { world } from './support/lab.ts'
import { endless, saved as listed, wrote } from './support/site.ts'

const table = ['id,answer', ...Array.from({ length: 40 }, (_, i) => `${String(i)},yes`)].join('\n')
const saved = { 'metrics.json': '{"gain":0.25}', 'predictions.csv': table, 'model/config.json': '{"layers":2}', 'model/weights.bin': 'a\0b' }
const outputs = ['metrics.json', 'predictions.csv', 'model/']
const at = (path: string) => join(world.folder, path)

/** A Host whose files service checks the Session's mode as DSH does, and a site that holds the saved files. */
async function lab(mode: WritePolicy['mode'] = 'workspace-write') {
  const state = { mode }
  const work = await host()
  const files: HostFiles = {
    sandboxMode: 'workspace-write',
    resolve: async (path, options) => ({ targetKey: join(options.cwd, path), displayPath: path }),
    stat: async ({ targetKey }) => existsSync(targetKey) ? { type: 'file' as const, size: statSync(targetKey).size } : undefined,
    readBytes: async ({ targetKey }) => readFileSync(targetKey),
    writeBytes: async ({ targetKey }, data, intent, _signal, policy) => {
      expect(intent).toEqual({ kind: 'createIfAbsent' })
      expect(policy?.mode).toBe(state.mode)
      expect(policy?.mode).not.toBe('read-only')
      mkdirSync(join(targetKey, '..'), { recursive: true })
      writeFileSync(targetKey, data, { flag: 'wx' })
      return { operation: 'create' }
    },
  }
  world.ctx.provide('fs', files)
  const policy: HostPolicy = { resolve: ({ session }) => {
    expect(session).toBe(work.session)
    return { mode: state.mode, workspaceRoot: world.folder }
  } }
  world.ctx.provide('sandboxPolicy', policy)
  const run = async (contents: Record<string, string> = saved) => {
    work.site.script = wrote(contents)
    work.site.held = contents
    const { trial } = await work.tried({ action: 'start', id: 'forecast', title: 'Forecast', hypothesis: 'How good?', files: ['main.py'], outputs })
    await work.jobs.outcomes.at(-1)
    return trial.run as string
  }
  /** Downloads so far, and private copies that were not deleted. */
  const downloads = () => ({
    count: work.commands.filter(action => action === 'fetch').length,
    left: readdirSync(work.settings.home).filter(name => name.startsWith('fetch-')).length,
  })
  return { ...work, state, downloads, run }
}

it('copies the results of a run into the working directory without a card or compute and shows the start of small text', async () => {
  const { tried, run, ask, commands, downloads, row } = await lab()
  const attempt = await run()
  const started = [...commands]
  ask.mockClear()
  const copied = await tried({ action: 'get', id: 'forecast' })
  expect(copied).toMatchObject({ id: 'forecast', run: attempt, status: 'done', folder: 'results/forecast' })
  expect(copied.files).toEqual([
    { path: 'results/forecast/metrics.json', bytes: 13, text: '{"gain":0.25}', complete: true },
    { path: 'results/forecast/predictions.csv', bytes: table.length, text: table.split('\n').slice(0, 20).join('\n'), complete: false },
    { path: 'results/forecast/model/config.json', bytes: 12, text: '{"layers":2}', complete: true },
    { path: 'results/forecast/model/weights.bin', bytes: 3 },
  ])
  for (const [path, text] of Object.entries(saved)) expect(readFileSync(at('results/forecast/' + path), 'utf8')).toBe(text)
  expect(ask).not.toHaveBeenCalled()
  expect(commands).toEqual([...started, 'fetch'])
  expect(downloads()).toEqual({ count: 1, left: 0 })
  // The same files again need no download.
  expect((await tried({ action: 'get', id: 'forecast', paths: ['outputs/predictions.csv'] })).files).toMatchObject([{ unchanged: true }])
  expect(downloads().count).toBe(1)
  expect(row('forecast')?.status).toBe('done')
})

it.each([['model'], ['model/'], ['outputs/model/']])('copies the folder named %s with everything in it', async (name) => {
  const { tried, run } = await lab()
  await run()
  const { files } = await tried({ action: 'get', id: 'forecast', paths: [name] })
  expect(files.map((row: { path: string }) => row.path)).toEqual(['results/forecast/model/config.json', 'results/forecast/model/weights.bin'])
  expect(existsSync(at('results/forecast/predictions.csv'))).toBe(false)
})

it('keeps a file the user changed and puts the whole set in a new folder', async () => {
  const { tried, run } = await lab()
  await run()
  await tried({ action: 'get', id: 'forecast', paths: ['model'] })
  writeFileSync(at('results/forecast/model/config.json'), 'edited by hand')
  const again = await tried({ action: 'get', id: 'forecast', paths: ['model'] })
  expect(again).toMatchObject({ folder: 'results/forecast.2', note: expect.stringContaining('They were kept') })
  expect(readFileSync(at('results/forecast/model/config.json'), 'utf8')).toBe('edited by hand')
  expect(readFileSync(at('results/forecast.2/model/config.json'), 'utf8')).toBe('{"layers":2}')
  expect(readFileSync(at('results/forecast.2/model/weights.bin'), 'utf8')).toBe('a\0b')
  expect(await tried({ action: 'get', id: 'forecast', paths: ['model'] })).toMatchObject({ folder: 'results/forecast.2', files: [{ unchanged: true }, { unchanged: true }] })
})

it('refuses before any download in a read-only Session', async () => {
  const { refused, run, downloads, state } = await lab()
  await run()
  state.mode = 'read-only'
  expect(await refused({ action: 'get', id: 'forecast' })).toContain('read-only')
  expect(downloads()).toEqual({ count: 0, left: 0 })
  expect(existsSync(at('results'))).toBe(false)
})

it('writes nothing when the site returns other bytes or no longer holds a file, and keeps no private copy', async () => {
  const { refused, run, site, downloads } = await lab()
  await run()
  site.held = { 'metrics.json': saved['metrics.json'] }
  expect(await refused({ action: 'get', id: 'forecast' })).toContain('no longer holds these files')
  expect(existsSync(at('results'))).toBe(false)
  site.held = { ...saved, 'predictions.csv': table.replace('yes', 'nay') }
  expect(await refused({ action: 'get', id: 'forecast', paths: ['predictions.csv'] })).toContain('differs from the recorded result')
  expect(existsSync(at('results/forecast/predictions.csv'))).toBe(false)
  expect(downloads()).toEqual({ count: 2, left: 0 })
})

it('prefers the latest successful run, reaches a failed one by name and names what is available', async () => {
  const { tried, refused, run, site } = await lab()
  expect(await refused({ action: 'get', id: 'forecast' })).toContain('There is no trial')
  const good = await run()
  writeFileSync(at('main.py'), 'print(2)')
  site.script = partial
  await tried({ action: 'start', id: 'forecast', change: 'Other rows', outputs: ['metrics.json', 'model.bin'], conclusions: [{ id: 'forecast', verdict: 'keep', note: 'Good' }] })
  await vi.waitFor(async () => expect((await tried({ action: 'read', id: 'forecast' })).trial.status).toBe('failed'))
  const failed = (await tried({ action: 'read', id: 'forecast' })).trial.run
  expect(await tried({ action: 'get', id: 'forecast', paths: ['predictions.csv'] })).toMatchObject({ run: good, status: 'done', newerRun: failed })
  expect(await refused({ action: 'get', id: 'forecast', run: failed, paths: ['predictions.csv'] })).toMatch(/has not saved predictions\.csv.*metrics\.json/u)
  site.script = endless
  writeFileSync(at('main.py'), 'print(3)')
  const open = (await tried({ action: 'start', id: 'forecast' })).trial.run
  expect(await refused({ action: 'get', id: 'forecast', run: open })).toContain('has not finished')
  await tried({ action: 'record', results: [{ id: 'vendor', source: 'user', title: 'Vendor', metrics: { gain: 0.1 } }] })
  expect(await refused({ action: 'get', id: 'vendor' })).toContain('no saved results')
})

it('leaves large files on the site unless they are named, and says what exceeds the limit', () => {
  const file = (path: string, bytes: number) => ({ ...listed(path), bytes })
  const attempt = (...files: ReturnType<typeof file>[]): Pick<Attempt, 'outcome'>[] =>
    [{ outcome: { status: 'done', seconds: 1, result: { files, missing: [], metrics: [], reloaded: true } } }]
  const [small, large] = [file('audit.json', 100), file('model/weights.bin', SMALL_BYTES + 1)]
  expect(chooseFiles('a', attempt(small, large), undefined, SMALL_BYTES * 3)).toMatchObject({ chosen: [small], left: [large] })
  expect(chooseFiles('a', attempt(small, large), ['model', 'model/weights.bin'], SMALL_BYTES * 3)).toMatchObject({ chosen: [large], left: [small] })
  expect(() => chooseFiles('a', attempt(small, large), ['model'], SMALL_BYTES)).toThrow(/at most 10\.0 MiB.*model\/weights\.bin \(10\.0 MiB\)/u)
  expect(() => chooseFiles('a', attempt(large), undefined, SMALL_BYTES * 3)).toThrow(/Name the ones to copy/u)
})
