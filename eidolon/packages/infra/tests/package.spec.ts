/** Check the browser and CLI artifacts that ship together in the plugin. */
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import trainingRemote from '@eidolon-apps/dsh-infra/remote'
import { TYPERT } from '@eidolon-apps/dsh-infra/typert'

const root = fileURLToPath(new URL('..', import.meta.url))

it('packs everything the installed plugin reads, and only what has a source', () => {
  const output = execFileSync('pnpm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8' })
  const { files } = JSON.parse(output) as { files: { path: string }[] }
  const paths = files.map(file => file.path)
  expect(paths).toEqual(expect.arrayContaining([
    'cordis.patch.yml', 'icon.svg', 'lib/index.js', 'lib/client.js', 'lib/settings.js', 'lib/types/client/index.d.ts',
    'lib/typert.host.js', 'lib/typert.host.d.ts', 'lib/typert.remote-client.js', 'lib/typert.remote-client.d.ts', 'lib/typert.remote-client.d.ts.map',
    'locale/en.json', 'locale/zh.json', 'locale/playgrounds/zh.json', 'locale/train/zh.json', 'python/requirements.lock',
    'skills/eidolon-infra/SKILL.md', 'skills/eidolon-training/SKILL.md', 'train/identity.py', 'train/launch.py', 'train/worker.py',
  ]))
  for (const folder of ['train', 'shared']) {
    const sources = readdirSync(`${root}/src/${folder}`, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
    const built = (ending: string) => paths.filter(path => path.startsWith(`lib/${folder}/`) && path.endsWith(ending)).toSorted()
    for (const ending of ['.d.ts', '.js']) expect(built(ending)).toEqual(sources.map(file => `lib/${folder}/${file.replace(/\.ts$/u, ending)}`).toSorted())
  }
  expect(paths.filter(path => /^python\/dist\/eidolon_cli-.*\.whl$/u.test(path))).toHaveLength(1)
  expect(paths.filter(path => path.endsWith('.pyc'))).toEqual([])
  expect(paths.filter(path => /^(tests|scripts|src|python\/eidolon_cli)\/|\.tsbuildinfo$/u.test(path))).toEqual([])
})

it('publishes strict, cancellable methods that take a conversation and an exact attempt, never a path or a limit', () => {
  const paths = [
    ...['probe', 'setAutoCompute', 'switchSite', 'watch'].map(name => `eidolonSettings/${name}`),
    ...['followTraining', 'snapshot', 'trialEvidence', 'trialMedia'].map(name => `eidolonTraining/${name}`),
  ]
  expect(Object.keys(trainingRemote.methods).sort()).toEqual(paths)
  expect(TYPERT).toMatchObject({
    package: trainingRemote.package,
    face: 'host',
    invocations: paths.map(path => ({ id: `${trainingRemote.package}#${path}`, cancellation: { parameter: 'signal' }, parameters: path === 'eidolonSettings/watch' ? [] : [{ codec: { mode: 'strict' } }] })),
  })
  const session = { sessionId: 'demo' }
  const attempt = { ...session, id: 'policy', version: 1, run: 'trial-1' }
  for (const [name, input, foreign] of [
    ['followTraining', session, ['workspaceId', 'revision', 'directory']], ['snapshot', session, ['workspaceId', 'revision', 'directory']],
    ['trialEvidence', { ...attempt, offset: 5 }, ['file', 'path', 'directory', 'limit']], ['trialMedia', { ...attempt, path: 'walk.mp4' }, ['file', 'directory', 'limit', 'offset']],
  ] as const) {
    const schema = trainingRemote.methods[`eidolonTraining/${name}`].input({ strict: true }).create()
    expect(schema.parse({ input })).toEqual({ input })
    for (const key of foreign) expect(() => schema.parse({ input: { ...input, [key]: 'x' } }), `${name} ${key}`).toThrow()
    for (const key of Object.keys(input).filter(key => key !== 'offset')) expect(() => schema.parse({ input: { ...input, [key]: undefined } }), `${name} without ${key}`).toThrow()
  }
})
