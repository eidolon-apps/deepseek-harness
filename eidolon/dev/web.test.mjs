/** Run the launcher with an isolated home and a recording pnpm, without starting Web. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'eidolon dev-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, '.dsh/eidolon-dev')
  const plugin = join(home, 'profiles/web/node_modules/@eidolon-apps/dsh-infra')
  const overlay = join(home, 'infra.yml')
  const managed = join(home, 'eidolon-web.generated.yml')
  mkdirSync(dirname(plugin), { recursive: true })
  writeFileSync(overlay, '[]\n')
  utimesSync(overlay, 1, 1)
  // Probe an OS-assigned test port even when the developer has Web running on 3104.
  writeFileSync(join(root, 'node'), `#!/bin/sh
test "$4" = 3104 || exit 2
exec "$NODE" "$1" "$2" "$3" "$PORT"
`, { mode: 0o700 })
  writeFileSync(join(root, 'pnpm'), `#!/bin/sh
set -eu
echo "$DSH_HOME $*" >> "$HOME/calls"
if [ "$3" = pack ]; then touch "$5/infra.tgz"; fi
if [ "$2" != web ] && [ -n "\${TEST_TOKEN:-}" ]; then exit 4; fi
if [ "$2" = plugin ] && [ "$INSTALL" = fail ]; then exit 3; fi
`, { mode: 0o700 })
  const calls = join(root, 'calls')
  function run(mode, options = {}, ...args) {
    writeFileSync(calls, '')
    const result = spawnSync('sh', [join(import.meta.dirname, 'web.sh'), mode, ...args], {
      env: { PATH: `${root}:/usr/bin:/bin`, HOME: root, NODE: process.execPath, PORT: '0', INSTALL: 'ok', ...options },
      encoding: 'utf8',
    })
    return { ...result, calls: readFileSync(calls, 'utf8').split('\n').filter(Boolean) }
  }
  return { home, plugin, overlay, managed, run }
}

test('dev installs a packed plugin and start reuses it with the same Web profile and patches', t => {
  const { home, plugin, overlay, managed, run } = fixture(t)
  const first = run('dev', { TEST_TOKEN: 'fixture' })
  assert.equal(first.status, 0, first.stderr)
  assert.equal(first.calls.length, 4)
  assert.match(first.calls[2], /dsh plugin --profile web add .*\/infra\.tgz$/)
  assert.equal(first.calls[3], `${home} dsh web --patch apps/web/tests/pin-browse-picker.overlay.yml`
    + ` --patch ${overlay} --patch ${managed} --host 127.0.0.1 --port 3104`)
  mkdirSync(join(plugin, 'lib'), { recursive: true })
  writeFileSync(join(plugin, 'lib/index.js'), '')
  const restart = run('start')
  assert.equal(restart.status, 0, restart.stderr)
  assert.deepEqual(restart.calls, first.calls.slice(-1))
})

test('each successful install changes the watched patch text without changing site settings', t => {
  const { overlay, managed, run } = fixture(t)
  const template = readFileSync(join(import.meta.dirname, 'web.overlay.yml'), 'utf8')
  const read = () => readFileSync(managed, 'utf8')
  assert.equal(run('dev').status, 0)
  const initial = read()
  assert.equal(run('reload', { INSTALL: 'fail' }).status, 1)
  assert.equal(read(), initial)
  const patches = new Set([initial])
  for (let update = 0; update < 2; update++) {
    const result = run('reload')
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.calls.length, 3)
    assert.match(result.calls[2], /dsh plugin --profile web add /)
    const patch = read()
    assert.equal(patch.replace(/^#.*\n/, ''), template)
    patches.add(patch)
  }
  assert.equal(patches.size, 3)
  assert.equal(readFileSync(overlay, 'utf8'), '[]\n')
  assert.equal(statSync(overlay).mtimeMs, 1000)
})

test('an older launcher needs one fresh start before reloading, with no extra browser tab on request', t => {
  const { managed, plugin, run } = fixture(t)
  mkdirSync(join(plugin, 'lib'), { recursive: true })
  writeFileSync(join(plugin, 'lib/index.js'), '')
  const legacy = run('reload')
  assert.equal(legacy.status, 1)
  assert.match(legacy.stderr, /dev:web once/)
  assert.deepEqual(legacy.calls, [])
  for (const mode of ['start', 'dev']) {
    const result = run(mode, {}, '--no-open')
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.calls.at(-1).endsWith(`--patch ${managed} --host 127.0.0.1 --port 3104 --no-open`))
    assert.equal(run('reload').status, 0)
  }
})

test('rejects extra flags and preserves an existing unmanaged patch before installation', t => {
  const { managed, run } = fixture(t)
  for (const args of [['start', '--port', '9999'], ['dev', '--no-open', '--host'], ['reload', '--no-open']]) {
    const result = run(args[0], {}, ...args.slice(1))
    assert.equal(result.status, 2)
    assert.deepEqual(result.calls, [])
  }
  writeFileSync(managed, '[]\n')
  const result = run('dev')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /unmanaged/)
  assert.deepEqual(result.calls, [])
  assert.equal(readFileSync(managed, 'utf8'), '[]\n')
})

test('a busy port stops startup before building or installing', async t => {
  const { run } = fixture(t)
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  t.after(() => new Promise(resolve => listener.close(resolve)))
  const result = run('dev', { PORT: String(listener.address().port) })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /already in use/)
  assert.deepEqual(result.calls, [])
})

test('reload refuses to replace a linked plugin with a packed installation', t => {
  const { plugin, run } = fixture(t)
  assert.equal(run('dev').status, 0)
  symlinkSync('../linked', plugin)
  const result = run('reload')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /linked plugin/)
  assert.deepEqual(result.calls, [])
})

test('a fresh Web profile uses the bundled Infra site without a local patch', t => {
  const { home, run } = fixture(t)
  const fresh = join(home, 'fresh')
  const result = run('dev', { DSH_HOME: fresh }, '--no-open')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.calls[2], /dsh plugin --profile web add .*\/infra\.tgz$/)
  assert.equal(result.calls[3], `${fresh} dsh web --patch apps/web/tests/pin-browse-picker.overlay.yml`
    + ` --patch ${fresh}/eidolon-web.generated.yml --host 127.0.0.1 --port 3104 --no-open`)
})

test('an invalid site override or missing plugin blocks launch without opening the browser', t => {
  const { home, run } = fixture(t)
  const invalid = join(home, 'invalid')
  mkdirSync(join(invalid, 'infra.yml'), { recursive: true })
  const invalidPatch = run('dev', { DSH_HOME: invalid })
  assert.equal(invalidPatch.status, 1)
  assert.match(invalidPatch.stderr, /invalid\/infra\.yml/)
  assert.deepEqual(invalidPatch.calls, [])
  const missingPlugin = run('start')
  assert.equal(missingPlugin.status, 1)
  assert.match(missingPlugin.stderr, /dev:web/)
  assert.deepEqual(missingPlugin.calls, [])
})
