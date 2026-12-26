import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it('packs everything the installed plugin reads', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const output = execFileSync('pnpm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8' })
  const { files } = JSON.parse(output) as { files: { path: string }[] }
  const paths = files.map(file => file.path)
  expect(paths).toEqual(expect.arrayContaining([
    'cordis.patch.yml', 'icon.svg', 'lib/index.js', 'locale/en.json', 'locale/zh.json',
    'python/requirements.lock', 'skills/eidolon-infra/SKILL.md',
  ]))
  expect(paths.filter(path => /^python\/dist\/eidolon_cli-.*\.whl$/u.test(path))).toHaveLength(1)
  expect(paths.filter(path => path.startsWith('tests/') || path.startsWith('python/eidolon_cli/'))).toEqual([])
})
