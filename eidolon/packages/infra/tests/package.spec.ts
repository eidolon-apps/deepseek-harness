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
    'cordis.patch.yml', 'icon.svg', 'lib/index.js', 'lib/train/index.js', 'lib/client.js',
    'lib/types/client/index.d.ts', 'lib/shared/training.d.ts', 'lib/typert.host.js', 'lib/typert.host.d.ts',
    'lib/typert.remote-client.js', 'lib/typert.remote-client.d.ts', 'lib/typert.remote-client.d.ts.map',
    'locale/en.json', 'locale/zh.json', 'python/requirements.lock', 'skills/eidolon-infra/SKILL.md',
    'skills/eidolon-training/SKILL.md', 'train/launch.py', 'train/job.py',
  ]))
  expect(paths.filter(path => /^python\/dist\/eidolon_cli-.*\.whl$/u.test(path))).toHaveLength(1)
  expect(paths.filter(path => /^(tests|scripts|src|python\/eidolon_cli)\/|\.tsbuildinfo$/u.test(path))).toEqual([])
})

it('exposes the same cancellable snapshot on the Host and client, with no directory argument', () => {
  const method = trainingRemote.methods['eidolonTraining/snapshot']
  expect(TYPERT).toMatchObject({
    package: trainingRemote.package,
    face: 'host',
    invocations: [{ id: method.id, cancellation: { parameter: 'signal' }, parameters: [{ codec: { mode: 'strict' } }] }],
  })
  const input = method.input({ strict: true }).create()
  const session = { sessionId: 'demo', runId: 'run-2' }
  expect(input.parse({ input: session })).toEqual({ input: session })
  expect(() => input.parse({ input: { ...session, directory: '/another/project' } })).toThrow()
  expect(() => input.parse({ input: { runId: 'run-1' } })).toThrow()
})
