/** What a program may ask for: installed and added packages, its own Python and worker, and where its files lie. */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it } from 'vitest'
import { addedPackages, CPU_PACKAGES, exactPackage, GPU_PACKAGES, inputIssue, programSpec, repositoryOf } from '../src/train/program.ts'
import * as training from '../src/train/index.ts'
import { laboratory } from './support/lab.ts'
import { success } from './support/site.ts'

const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })

it('installs a shared environment and only the packages it lacks', async () => {
  expect(addedPackages(CPU_PACKAGES, ['scikit_learn==1.7.2', 'NumPy==2.2.6'])).toEqual([])
  expect(addedPackages(CPU_PACKAGES, ['scikit-learn==1.6.0', 'polars==1.0.0'])).toEqual(['scikit-learn==1.6.0', 'polars==1.0.0'])
  expect(addedPackages([], undefined)).toEqual([])
  expect([...CPU_PACKAGES, ...GPU_PACKAGES].every(exactPackage)).toBe(true)
  const lab = await laboratory()
  await lab.run('cpu', success(), { packages: ['numpy==2.2.6'] })
  await lab.run('gpu', success(), { gpus: 1, packages: ['trl==0.24.0'] })
  expect(lab.site.orders.map(({ environment, added, packageIndex, buildSeconds }) => ({ environment, added, packageIndex, buildSeconds }))).toEqual([
    { environment: ['numpy==2.2.6'], added: [], packageIndex: 'https://packages.invalid/cpu', buildSeconds: 120 },
    { environment: ['numpy==2.2.6', 'torch==2.9.1'], added: ['trl==0.24.0'], packageIndex: undefined, buildSeconds: 120 },
  ])
})

const COMMIT = '8d0db74916a4f833d1d9b95d6a1d7f4d13b9d5ec'
const repository = `sim-rl @ git+https://github.com/lab/sim_rl.git@${COMMIT}`

it('gives a program its own Python, system packages, repository and worker size, and names them on the card', async () => {
  const lab = await laboratory()
  const { card } = await lab.run('sim', success(), { python: '3.12', system: ['ffmpeg', 'libosmesa6'], packages: [repository], cpus: 8, memoryGiB: 16 })
  // Trusted steps keep their Python, so their stored environment stays valid.
  expect(lab.site.orders[0]).toMatchObject({ python: '3.13', cpu: 8, memory: 16384, added: [repository], spec: { python: '3.12', system: ['ffmpeg', 'libosmesa6'] } })
  expect(card.displayReason.zh.split('\n').slice(1, 3)).toEqual([
    '使用 8 核 CPU、16 GB 内存。',
    '运行前先安装 "Python 3.12"、"ffmpeg"、"libosmesa6"，以及 "github.com/lab/sim_rl" 的代码，第一次会比较久。',
  ])
  expect(card.displayReason.en).toContain('It uses 8 CPU cores and 16 GB of memory.')
  expect(card.displayReason.en).toContain('First it installs "Python 3.12", "ffmpeg", "libosmesa6" and code from "github.com/lab/sim_rl". This takes longer the first time.')
  expect(card.reason).toMatch(/Python 3\.12\. Packages: .*System packages: "ffmpeg", "libosmesa6"\. Worker: 8 CPU · 16384 MiB/su)
  await lab.run('gpu', success(), { gpus: 1, memoryGiB: 8 })
  expect(lab.site.orders[1]).toMatchObject({ cpu: 2, memory: 8192 })
  await expect(lab.launch('large', { cpus: 9 })).rejects.toThrow('8 CPU cores and 16 GiB')
  await expect(lab.launch('large', { memoryGiB: 17 })).rejects.toThrow('8 CPU cores and 16 GiB')
})

it('accepts a repository only at a full commit and without a login', () => {
  const spec = (more: object) => programSpec.safeParse({ entry: 'main.py', outputs: ['metrics.json'], seconds: 60, gpus: 0, ...more }).success
  expect(repositoryOf(repository)).toBe('github.com/lab/sim_rl')
  expect(repositoryOf('numpy==2.2.6')).toBeUndefined()
  expect(spec({ packages: [repository, `${repository.replace('sim-rl', 'part')}#subdirectory=python/part`] })).toBe(true)
  for (const wrong of [
    repository.replace(COMMIT, 'main'), repository.replace(COMMIT, COMMIT.slice(0, 7)), repository.replace('https', 'http'), repository.replace('github.com', 'me:token@github.com'),
    repository.replace('git+https', 'git+ssh'), repository.replace('sim-rl @ ', ''), `${repository} --index-url=x`, repository + '#egg=x', repository.replace('sim_rl', '$(id)'),
  ]) expect(spec({ packages: [wrong] }), wrong).toBe(false)
  for (const wrong of ['-y', 'ffmpeg=7', 'FFmpeg', 'a b', 'x;id', '']) expect(spec({ system: [wrong] }), wrong).toBe(false)
  expect([spec({ python: '3.13' }), spec({ python: '3.9' }), spec({ cpus: 0 }), spec({ memoryGiB: 1.5 })]).toEqual([false, false, false, false])
})

it.each([
  [{ cpuPackages: ['torch'] }, 'torch'], [{ gpuPackages: ['torch>=2'] }, 'torch>=2'], [{ cpuPackages: ['--index-url==1'] }, 'index-url'],
  [{ cpuPackageIndex: 'packages.invalid' }, 'cpuPackageIndex'], [{ cpuPackageIndex: 'https://name:secret@packages.invalid/' }, 'without credentials'],
])('refuses a configuration that would fail every trial: %j', (config, message) => {
  const ctx = new Context()
  contexts.push(ctx)
  const load = () => { training.apply(ctx, training.Config(config)) }
  expect(load).toThrow(message)
  expect(load).not.toThrow('secret')
})

it('accepts programs below outputs/ that take no place of a result', () => {
  const declared = ['metrics.json', 'model/']
  expect(inputIssue('outputs/tools/run.py', ['outputs/tools/run.py', 'data.csv'], declared)).toBeUndefined()
  for (const file of ['outputs/model/run.py', 'outputs/model', 'outputs', 'outputs/metrics.jsonl', 'outputs/samples.jsonl/run.py']) {
    expect(inputIssue('main.py', ['main.py', file], declared)).toContain('files[1]')
    expect(inputIssue(file, [file], declared)).toContain('entry')
  }
  expect(inputIssue('main.py', ['main.py', 'outputs/tools/run.py'])).toContain('files[1]')
})
