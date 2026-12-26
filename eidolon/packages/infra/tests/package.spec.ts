/** Check the browser and CLI artifacts that ship together in the plugin. */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import trainingRemote from '@eidolon-apps/dsh-infra/remote'
import { TYPERT } from '@eidolon-apps/dsh-infra/typert'

it('packs everything the installed plugin reads', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const output = execFileSync('pnpm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8' })
  const { files } = JSON.parse(output) as { files: { path: string }[] }
  const paths = files.map(file => file.path)
  expect(paths).toEqual(expect.arrayContaining([
    'cordis.patch.yml', 'icon.svg', 'lib/index.js', 'lib/train/index.js', 'lib/train/work-tools.js', 'lib/client.js',
    'lib/types/client/index.d.ts', 'lib/shared/training.d.ts', 'lib/typert.host.js', 'lib/typert.host.d.ts',
    'lib/typert.remote-client.js', 'lib/typert.remote-client.d.ts', 'lib/typert.remote-client.d.ts.map',
    'locale/en.json', 'locale/zh.json', 'python/requirements.lock', 'skills/eidolon-infra/SKILL.md',
    'skills/eidolon-training/SKILL.md', 'train/launch.py', 'train/job.py', 'train/identity.py', 'train/report.py',
    ...['label.py', 'llm.py', 'verification.py'].map(file => `skills/eidolon-training/teacher/${file}`),
    ...['train.py', 'predict.py', 'learner.py', 'requirements.txt', 'stage.py'].map(file => `skills/eidolon-training/student/${file}`),
  ]))
  expect(paths.filter(path => /^python\/dist\/eidolon_cli-.*\.whl$/u.test(path))).toHaveLength(1)
  expect(paths.filter(path => path.endsWith('.pyc'))).toEqual([])
  expect(paths.filter(path => /^(tests|scripts|src|python\/eidolon_cli)\/|\.tsbuildinfo$/u.test(path))).toEqual([])
})

it('publishes strict, cancellable project and training methods without client directory or acceptance arguments', () => {
  const methods = [trainingRemote.methods['eidolonTraining/selfTestErrors'], trainingRemote.methods['eidolonTraining/snapshot']]
  const names = ['followProjects', 'history', 'legacyProject', 'manageProject', 'projects', 'reviewExamples', 'selfTestErrors', 'snapshot']
  expect(Object.keys(trainingRemote.methods).sort()).toEqual(names.map(name => `eidolonTraining/${name}`))
  expect(TYPERT).toMatchObject({
    package: trainingRemote.package,
    face: 'host',
    invocations: names.map(name => ({ id: `${trainingRemote.package}#eidolonTraining/${name}`, cancellation: { parameter: 'signal' }, parameters: [{ codec: { mode: 'strict' } }] })),
  })
  const session = { sessionId: 'demo' }
  const review = trainingRemote.methods['eidolonTraining/reviewExamples'].input({ strict: true }).create()
  const sample = { ...session, projectId: 'project', version: 2, revision: 4 }
  expect(review.parse({ input: sample })).toEqual({ input: sample })
  for (const key of ['file', 'rows', 'offset', 'runId', 'commitId']) {
    expect(() => review.parse({ input: { ...sample, [key]: 'x' } })).toThrow()
  }
  const target = { projectId: 'a'.repeat(64), runId: 'run-2', version: 1 }
  for (const method of methods) {
    const input = method.input({ strict: true }).create()
    const page = method === trainingRemote.methods['eidolonTraining/selfTestErrors']
    const request = { ...session, ...target, ...page ? { offset: 0 } : {} }
    expect(input.parse({ input: request })).toEqual({ input: request })
    for (const key of ['cwd', 'directory', 'file', 'acceptance', 'limit']) {
      expect(() => input.parse({ input: { ...request, [key]: 'x' } })).toThrow()
    }
    expect(() => input.parse({ input: target })).toThrow()
    if (!page) expect(input.parse({ input: session })).toEqual({ input: session })
    else for (const key of Object.keys(request)) {
      expect(() => input.parse({ input: { ...request, [key]: undefined } })).toThrow()
    }
  }
})

it('rejects missing or mixed management inputs at the Remote boundary', () => {
  const input = trainingRemote.methods['eidolonTraining/manageProject'].input({ strict: true }).create()
  const common = { sessionId: 'acting', workspaceId: 'expected' }
  const create = { ...common, action: 'create', title: 'A', operationId: 'operation' }
  const link = { ...common, action: 'link', projectId: 'project', revision: 1 }
  const legacy = { ...common, action: 'import', title: 'A', mode: 'decisions', source: { sourceId: 'a'.repeat(64), digest: 'b'.repeat(64) } }
  const reference = { ...link, action: 'reference', sourceRevision: 2, reference: { sourceId: 'A', sourceCommit: 'published', purpose: 'review' } }
  for (const request of [create, link, { ...link, action: 'unlink' }, legacy, reference]) {
    expect(input.parse({ input: request })).toEqual({ input: request })
    for (const key of Object.keys(request)) expect(() => input.parse({ input: { ...request, [key]: undefined } })).toThrow()
    for (const key of ['cwd', 'directory', 'file', 'targetSessionId', 'linkedSessionIds']) {
      expect(() => input.parse({ input: { ...request, [key]: 'x' } })).toThrow()
    }
  }
  expect(() => input.parse({ input: { ...create, ...link } })).toThrow()
  expect(() => input.parse({ input: { ...link, action: 'delete' } })).toThrow()
  expect(() => input.parse({ input: { ...legacy, mode: 'orders' } })).toThrow()
  expect(() => input.parse({ input: { ...reference, reference: { ...reference.reference, purpose: 'train' } } })).toThrow()
  const preflight = trainingRemote.methods['eidolonTraining/legacyProject'].input({ strict: true }).create()
  expect(preflight.parse({ input: common })).toEqual({ input: common })
  expect(() => preflight.parse({ input: { ...common, directory: 'elsewhere' } })).toThrow()
})
