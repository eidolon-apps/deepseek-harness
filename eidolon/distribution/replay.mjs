/** Compare two existing recorded sessions with Studio-specific ARIA snapshots in the build copy. */
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { once } from './overlay.mjs'
import { readProduct } from './product.mjs'

const work = realpathSync(process.argv[2])
const root = realpathSync(join(work, 'source'))
assert.equal(root, join(work, 'source'))
assert.ok(!existsSync(join(root, '.git')) && existsSync(join(work, 'overlay.json')))
const product = readProduct(root)
const record = JSON.parse(readFileSync(join(root, '.dsh-build/client-build-environment.json'), 'utf8'))
assert.equal(record.environment.DSH_CLIENT_TITLE, product.name)
const files = new Map()
function substitute(path, ...changes) {
  const file = realpathSync(join(root, path))
  assert.ok(file.startsWith(root + sep))
  const input = readFileSync(file, 'utf8')
  const expected = changes.reduce((text, [before, after]) => once(text, before, after), input)
  files.set(file, { input, expected })
}
const expectCopy = (name, ...changes) => substitute('snapshots/web/' + name + '.expected.md', ...changes)
const hint = ['"Describe what you want to build, / commands, @ files or sessions"',
  '"For example, why does my model miss refund requests?"']
substitute('apps/web/tests/support.ts', hint)
expectCopy('voice-input/ui', ['- text: Into the Unknown Preview', '- text: What should your model learn? Preview'], hint)
expectCopy('voice-input/recording', hint)
for (const name of ['ui', 'collapsed', 'layout', 'editing', 'sending']) {
  expectCopy('queue-actions/' + name, ['- status: Deep diving', '- status: Working'],
    ['- text: Deep diving for {{duration}} ···', '- text: Working · {{duration}}'])
}
try {
  for (const [file, { expected }] of files) writeFileSync(file, expected)
  execFileSync('pnpm', ['run', 'test:web:built', 'apps/web/tests/voice-input.e2e.ts', 'apps/web/tests/queue-actions.e2e.ts'], {
    cwd: root, stdio: 'inherit', env: { ...process.env, ...record.environment, DSH_SNAPSHOT: 'replay' },
  })
} finally {
  for (const [file, { input }] of files) writeFileSync(file, input)
}
