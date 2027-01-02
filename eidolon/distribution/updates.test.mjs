/** Offline tests for trust decisions, cross-launch state and recovery. */
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { createUpdates } from './updates/manager.mjs'
import { buildRelease, commandIdentity, portableFiles } from './updates/publish.mjs'
import { PLUGIN, allowedPath, decode, digest, hostFacts, policy, signedBytes, verifyManifest } from './updates/release.mjs'

const keys = generateKeyPairSync('ed25519')
const settings = { schema: 1, channel: 'preview', publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }),
  manifestUrl: 'https://updates.example.invalid/infra/preview/manifest.json' }
const product = { version: '0.1.0', channel: 'preview' }
const files = ['lib/index.js','lib/train/index.js','lib/train/playgrounds/index.js'].map(path => [path, 'export const name = "test"'])
files.push(['lib/client.js', 'window.load({ factory() {\n    return module.exports\n  },\n})'])
const guidance = ['eidolon-infra','eidolon-training'].map(name => 'skills/' + name + '/SKILL.md')
files.push(...guidance.map(path => [path, 'Updated guidance']))
const host = { channel: 'preview', platform: 'darwin', arch: 'arm64', studio: '0.1.0', engine: '0.4.0-alpha.1',
  python: '3.12.14', node: '24.22.3', bundled: '0.1.0', abi: 'a'.repeat(64) }
function publish(facts, sequence = 1, next = '0.1.' + sequence) {
  return buildRelease({ facts, next, sequence, files, expires: Date.now() + 60000, privateKey: keys.privateKey })
}
function envelope(metadata) {
  const body = JSON.stringify(metadata)
  return { body, signature: sign(null, signedBytes(body), keys.privateKey).toString('base64') }
}
function fixture(t, home) {
  const data = realpathSync(home)
  const resources = join(data, 'Resources')
  const modules = 'dsh/node_modules/'
  function put(path, data) {
    const file = join(resources, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
  }
  put('runtime/primary-runtime/runtime.json', host)
  put('studio-components.json', { engine: host.engine })
  put(modules + '@deepseek-ai/dsh/package.json', { dependencies: { [PLUGIN]: host.bundled } })
  put(modules + PLUGIN + '/package.json', { name: PLUGIN, version: host.bundled })
  put(modules + PLUGIN + '/lib/cli.js', 'export const installed = true')
  put(modules + PLUGIN + '/python/studio/installed', 'c'.repeat(64))
  put(modules + PLUGIN + '/cordis.patch.yml', '[]')
  for (const path of guidance) put(modules + PLUGIN + '/' + path, 'Bundled guidance')
  const facts = hostFacts(resources, product)
  let release = publish(facts)
  const requests = []
  const homeDir = join(data, 'infra-updates')
  const status = () => JSON.parse(readFileSync(join(homeDir,'status.json')))
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    requests.push(String(url))
    if (String(url) === settings.manifestUrl) return Response.json(release.envelope)
    assert.equal(String(url), new URL('./' + release.release.sha256 + '.json', settings.manifestUrl).href)
    return new Response(release.artifact)
  })
  return {
    homeDir, status, requests,
    offer(sequence, next) { release = publish(facts, sequence, next) },
    open(confirmClient = async () => {}) {
      const session = createUpdates({ resources, product, settings, data, confirmClient })
      session.begin()
      return session
    },
  }
}

test('production accepts only pinned HTTPS settings and never a private key or a loopback test policy', () => {
  const local = { ...settings, manifestUrl: 'http://127.0.0.1:3000/manifest.json' }
  assert.equal(policy(settings, product).publicKey, settings.publicKey)
  assert.throws(() => policy(local, product), /invalid-origin/)
  assert.equal(policy(local, product, true).channel, 'preview')
  assert.throws(() => policy({ ...settings, channel: 'stable' }, product), /wrong-channel/)
  assert.throws(() => policy({ ...settings, publicKey: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) }, product),
    /invalid-public-key/)
  assert.throws(() => policy({ ...settings, manifestUrl: 'https://user@test.invalid/manifest.json' }, product), /invalid-url/)
})

test('an unenrolled Studio build starts directly from Resources and never fetches', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected feed request'))
  const session = createUpdates({ settings: null })
  session.begin()
  assert.equal(session.runtime, '')
  assert.equal(session.trial, false)
  assert.equal(await session.wait(Promise.resolve('host')), 'host')
  await session.ready()
  assert.equal(network.mock.callCount(), 0)
  session.close()
})

test('a trusted signature cannot override a mismatched channel, ABI, host, version or expiry', () => {
  const { release, envelope: original } = publish(host)
  assert.deepEqual(verifyManifest(original, settings, host), release)
  assert.throws(() => verifyManifest({ ...original, body: original.body + ' ' }, settings, host), /bad-signature/)
  const signed = update => envelope({ ...release, ...update })
  for (const key of Object.keys(release.compatibility)) {
    const draft = signed({ compatibility: { ...release.compatibility, [key]: '99.0.0' } })
    assert.throws(() => verifyManifest(draft, settings, host), { code: 'incompatible-' + key })
  }
  assert.throws(() => verifyManifest(signed({ channel: 'stable' }), settings, host), /wrong-channel/)
  assert.throws(() => verifyManifest(signed({ version: host.bundled }), settings, host), /not-newer/)
  const expired = signed({ expires: 10 })
  assert.throws(() => verifyManifest(expired, settings, host), /expired/)
  assert.equal(verifyManifest(expired, settings, host, true).version, '0.1.1')
})

test('the archive disallows traversal, native files, duplicate names, CLI replacements and incomplete bundles', () => {
  for (const file of ['/lib/a.js','lib/../a.js','lib/CLI.js','lib/node_modules/a.js','lib/addon.node',
    'lib/.private.js','train/run.sh','package.json','python/studio/run.py','lib/a\\b.js',
    'skills/SKILL.md','skills/eidolon-training/run.py','skills/../lib/SKILL.md']) assert.equal(allowedPath(file), false)
  const { release, artifact } = publish(host)
  const archive = JSON.parse(artifact)
  const unpack = files => {
    const bytes = Buffer.from(JSON.stringify({ ...archive, files }))
    decode(bytes, { ...release, sha256: digest(bytes), size: bytes.length })
  }
  assert.throws(() => unpack([...archive.files, ['lib/INDEX.js','js']]), /invalid-file/)
  assert.throws(() => unpack(archive.files.slice(1)), /missing-entry/)
  for (const path of guidance) assert.throws(() => unpack(archive.files.filter(([file]) => file !== path)), /missing-entry/)
  assert.throws(() => unpack([...archive.files, ['../file.js','js']]), /invalid-file/)
  artifact[3] ^= 1
  assert.throws(() => decode(artifact, release), /corrupt-artifact/)
})

test('an interrupted first trial keeps the bundled version and rejects replays, even with a higher sequence', async t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'infra-crash-'))
  const f = fixture(t, dir.path)
  const bundled = f.open()
  await Promise.all([bundled.ready(),bundled.ready()])
  assert.equal(f.requests.length, 2)
  assert.equal(bundled.version, host.bundled)
  bundled.close()
  const trial = f.open()
  assert.equal(trial.trial, true)
  assert.equal(trial.version, '0.1.1')
  trial.close()
  const recovery = f.open()
  assert.equal(recovery.version, host.bundled)
  assert.equal(f.status().lastFailure, 'interrupted')
  f.offer(2, '0.1.1')
  await recovery.ready()
  assert.equal(f.status().event, 'unchanged')
  assert.equal(f.requests.length, 3)
  recovery.close()
})

test('an update delivers its own guidance and a rollback returns to the guidance of the bundled code', async t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'infra-guidance-'))
  const f = fixture(t, dir.path)
  const first = f.open()
  await first.ready()
  first.close()
  const trial = f.open()
  // The plugin reads its skills beside its own code, so the resolved package must hold both versions' files together.
  const read = path => readFileSync(join(trial.runtime, 'node_modules', PLUGIN, path), 'utf8')
  assert.equal(trial.version, '0.1.1')
  for (const path of guidance) assert.equal(read(path), 'Updated guidance')
  assert.equal(JSON.parse(read('package.json')).version, trial.version)
  trial.rollback()
  assert.equal(trial.version, host.bundled)
  assert.equal(trial.runtime, '')
  trial.close()
})

test('a release collects every skill document and stops at a skill file it cannot deliver', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'infra-package-'))
  const put = (path, data) => {
    mkdirSync(dirname(join(dir.path, path)), { recursive: true })
    writeFileSync(join(dir.path, path), data)
  }
  for (const [path, data] of files) put(path, data)
  for (const path of ['skills/eidolon-training/programs.md','locale/en.json','train/job.py','lib/native.node']) put(path, '{}')
  const collected = portableFiles(dir.path).map(([path]) => path)
  for (const path of [...guidance, 'skills/eidolon-training/programs.md', 'train/job.py']) assert.ok(collected.includes(path), path)
  assert.ok(!collected.includes('lib/native.node'))
  put('skills/eidolon-training/example.py', '')
  assert.throws(() => portableFiles(dir.path), { code: 'unsupported-skill-file' })
})

test('a changed command or changed requirements give the package another command identity', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'infra-command-'))
  mkdirSync(join(dir.path, 'python/dist'), { recursive: true })
  const write = (path, data) => { writeFileSync(join(dir.path, 'python', path), data) }
  write('dist/cli.whl', 'wheel')
  write('requirements.lock', 'locked')
  const original = commandIdentity(dir.path)
  assert.equal(original, digest('wheellocked'))
  write('dist/cli.whl', 'other wheel')
  assert.notEqual(commandIdentity(dir.path), original)
  write('dist/second.whl', 'wheel')
  assert.throws(() => commandIdentity(dir.path), { code: 'invalid-command' })
})

test('a failed client acknowledgement never advances active, and a lower sequence cannot re-stage an update', async t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'infra-client-'))
  const f = fixture(t, dir.path)
  const first = f.open()
  await first.ready()
  first.close()
  f.offer(3)
  const good = f.open()
  await good.ready()
  good.close()
  const client = f.open(async () => { throw new Error('renderer failed') })
  assert.equal(client.version, '0.1.3')
  await client.ready()
  assert.equal(f.status().event, 'restart-required')
  client.close()
  const recovered = f.open()
  assert.equal(recovered.version, '0.1.1')
  f.offer(2, '0.1.4')
  await recovered.ready()
  assert.equal(f.status().event, 'unchanged')
  recovered.close()
})

test('read-only application bytes remain the final fallback after cache damage or an unreadable pointer', async t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'infra-cache-'))
  const f = fixture(t, dir.path)
  const first = f.open()
  await first.ready()
  first.close()
  const good = f.open()
  await good.ready()
  good.close()
  const path = join(f.homeDir, 'state.json')
  const { active } = JSON.parse(readFileSync(path))
  writeFileSync(join(f.homeDir, JSON.parse(active.body).sha256 + '.json'), 'corrupt')
  const recovered = f.open()
  assert.equal(recovered.version, host.bundled)
  assert.equal(f.status().lastFailure, 'corrupt-artifact')
  recovered.close()
  writeFileSync(path, '{')
  const count = f.requests.length
  const disabled = f.open()
  await disabled.ready()
  assert.equal(disabled.version, host.bundled)
  assert.equal(f.requests.length, count)
  assert.equal(readFileSync(path, 'utf8'), '{')
  disabled.close()
})

test('cached packages are checked again before trial and a damaged candidate is never imported', async t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'infra-pending-'))
  const f = fixture(t, dir.path)
  const first = f.open()
  await first.ready()
  first.close()
  const state = JSON.parse(readFileSync(join(f.homeDir, 'state.json')))
  const target = join(f.homeDir, JSON.parse(state.pending.body).sha256 + '.json')
  writeFileSync(target, 'modified after download')
  const second = f.open()
  assert.equal(second.trial, false)
  assert.equal(second.runtime, '')
  assert.equal(f.status().lastFailure, 'corrupt-artifact')
  await second.ready()
  assert.equal(f.status().event, 'unchanged')
  assert.equal(f.requests.length, 3)
  second.close()
})
