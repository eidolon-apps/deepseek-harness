/** Rehearse the current source overlays and the installed component checks without running Electron. */
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { Context } from '@deepseek-ai/cordis'
import { createLiveSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { boot, initProfile, loadProfileDirectory, readProfileManifest, readProfilePatches } from '@deepseek-ai/dsh-app-boot'
import DeepSeekLlmApiExtensionRegistry from '@deepseek-ai/dsh-deepseek-llm-api-extensions'
import * as SessionLogDeepSeek from '@deepseek-ai/dsh-session-log-deepseek'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { DEFAULT_SCHEMA, load, Type } from 'js-yaml'
import { SlotCore } from '../../packages/client/ui-slots/src/client/index.ts'
import { applyPatches } from '../../vendor/include/src/patch.ts'
import { desktop, once, overlay } from './overlay.mjs'
import { compareInputs, verifyOverlay } from './compatibility.mjs'
import { fixedEntries, product, readProduct } from './product.mjs'
import { receipt, verifyReceipt } from './receipt.mjs'

const root = join(import.meta.dirname, '../..')
const read = path => readFileSync(join(root, path), 'utf8')
const input = JSON.parse(read('eidolon/brand/product.json'))
const preview = product({ ...input, channel: 'preview' })
const plugins = ['@eidolon-apps/dsh-infra', '@eidolon-apps/dsh-brand']
const schema = DEFAULT_SCHEMA.extend([new Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: x => x })])
const yaml = path => load(read(path), { schema })

test('renaming the product preserves each channel’s existing profile', () => {
  const stable = product({ ...input, channel: 'stable', name: 'Another Studio' })
  assert.equal(stable.home, '.eidolon-studio')
  assert.equal(stable.appId, 'live.eidolon.studio')
  assert.equal(preview.home, stable.home + '-preview')
  assert.equal(preview.appId, stable.appId + '.preview')
  assert.equal(product({ ...input, name: 'New Studio' }).appId, readProduct(root).appId)
  for (const change of [{ channel: 'beta' }, { version: '1' }, { updates: 'automatic' }, { feed: 'url' },
    { name: '../Studio' }, { schema: 2 }, { slogan: { en: 'Only English' } }]) {
    assert.throws(() => product({ ...input, ...change }))
  }
})

test('the reviewed source list rejects additions, removals and changed inputs', () => {
  const expected = { source: 'original' }
  compareInputs(expected, { ...expected })
  for (const found of [{}, {source:'new'}, {...expected, extra:'original'}]) {
    assert.throws(() => compareInputs(expected,found), /upstream review required/)
  }
})

test('only the first upstream digest counts for each reviewed overlay and providers stay untouched', () => {
  const reviewed = JSON.parse(read('eidolon/distribution/upstream.json'))
  const records = Object.entries(reviewed.overlay).map(([path,before]) => ({ path,before }))
  const report = verifyOverlay([...records, {path:records[0].path,before:'second edit'}, {path:'eidolon/brand/client.js'}])
  assert.equal(report.overlay, records.length)
  assert.equal(report.modelAdapters,0)
  assert.throws(() => verifyOverlay(records.slice(1)), /upstream review required/)
  assert.throws(() => verifyOverlay([...records, {path:'packages/llm/x',before:'new'}]), /upstream review required/)
})

test('the overlay refuses a checkout, a stale anchor or an ambiguous change', async () => {
  using work = mkdtempDisposableSync(join(tmpdir(), 'studio-source-'))
  writeFileSync(join(work.path, 'revision'), 'test')
  mkdirSync(join(work.path, 'source/.git'), { recursive: true })
  await assert.rejects(overlay(work.path), { code: 'ERR_ASSERTION' })
  assert.throws(() => once('abc', 'old', 'new'), /one match/)
  assert.throws(() => once('abc abc', 'abc', 'new'), /one match/)
  assert.equal(once('abc', 'abc', '$&'), '$&')
})

function shellEdits() {
  const result = new Map()
  desktop((path, ...changes) => {
    let text = read(path)
    for (const [before, after] of changes) text = once(text, before, after)
    result.set(path, { text, changes })
  }, preview, fixedEntries(root))
  return result
}

test('manual Preview has no scheduled checks, DSH protocol registration or active remote configuration', () => {
  const edits = shellEdits()
  const main = edits.get('apps/desktop/src/main.ts').text
  assert.doesNotMatch(main, /setAsDefaultProtocolClient\('dsh'\)|void updateSchedule.check\(\)/)
  assert.match(read('eidolon/distribution/studio.mjs'), /manifest\.dshMandatoryUpdatePolicy !== undefined/)
  assert.match(edits.get('apps/desktop/src/preload-app.ts').text, /updates: undefined/)
  assert.equal(edits.has('apps/desktop/src/login-shell-environment.ts'), false)
  assert.match(main, /\.\.\.hostEnvironment, EIDOLON_HOME: studio\.infraHome/)
})

test('Studio owns the current version and viewer mark while LiveShare keeps its owner link', () => {
  const core = new SlotCore()
  const version = 'settings.general.group.updates.item'
  const mark = 'sidebar.brand.mark'
  const name = 'sidebar.brand.name'
  const hero = 'conversation.hero.brand.mark'
  const single = { kind: 'single', scope: 'root' }
  core.register({ name: 'root', children: {
    [version]: { kind: 'list', scope: 'root' }, [mark]: single, [name]: single, [hero]: single,
  } }, () => null)
  const original = () => null
  core.register({ name: version, id: 'current-version', order: 101 }, original)
  const dispose = []
  const window = { __ModuleLoader__: { load(module) {
    module.factory(() => ({})).apply({
      slots: { inject: (_, register) => register(), register: core.register.bind(core) },
      effect: activate => dispose.push(activate()),
    })
  } } }
  runInNewContext(read('eidolon/brand/client.js'), { window })
  const viewer = () => null
  core.register({ name: mark, priority: -10 }, viewer)
  core.register({ name, priority: -10 }, viewer)
  const active = key => core.entriesOfSlot(key).map(entry => entry.component)
  assert.equal(active(version).length, 1)
  assert.notEqual(active(version)[0], original)
  assert.equal(active(hero).length, 1)
  assert.deepEqual(active(mark), active(hero))
  assert.deepEqual(active(name), [viewer])
  for (const remove of dispose) remove()
  assert.deepEqual(active(version), [original])
  assert.deepEqual(active(mark), [viewer])
  assert.deepEqual(active(hero), [])
})

const targets = ['desktop', 'dev', 'web']
// The hosted runtime ships separately. If present, require its actual profile to compose too.
if (existsSync(join(root, 'eidolon/studio/runtime'))) targets.push('studio')
for (const target of targets) {
  test(target + ' loads one Studio brand and preserves Infra without running YAML expressions', () => {
    const web = 'packages/bundle/web-app/'
    const base = yaml('packages/bundle/base/cordis.patch.yml')
    const patches = JSON.parse(read(web + 'package.json')).dsh.bundle.patch.flatMap(path => yaml(web + path))
    const infra = yaml('eidolon/packages/infra/cordis.patch.yml')
    const platform = [...infra]
    if (target === 'desktop') platform.unshift(...load(shellEdits().get('apps/desktop-host/cordis.patch.yml').text, { schema }))
    if (target === 'dev') platform.push(...yaml('eidolon/dev/web.overlay.yml'))
    if (target === 'studio') platform.push(...yaml('eidolon/studio/runtime/web.yml'))
    const warnings = []
    const rows = applyPatches([], [...base, ...patches, ...platform, ...yaml('eidolon/brand/cordis.patch.yml')],
      (...args) => warnings.push(args)).data
    assert.deepEqual(warnings, [])
    for (const name of plugins) assert.equal(rows.filter(row => row.name === name && !row.disabled).length, 1)
    for (const id of ['ui-brand-official', 'desktop-product-telemetry', 'product-analytics',
      'deepseek-chat-import', 'ui-settings-session-log', 'session-log-deepseek', 'session-telemetry-otel',
      'ui-settings-account', 'ui-account-notifications', 'llm-deepseek-account', 'llm-deepseek',
      ...(target === 'desktop' ? ['remote-config'] : [])]) {
      assert.equal(rows.find(row => row.id === id)?.disabled, true, id)
    }
  })
}

test('a saved upload preference cannot attach a Studio session log or parent ID to a DeepSeek request', async () => {
  const base = yaml('packages/bundle/base/cordis.patch.yml')
  const saved = { id: 'session-log-deepseek', config: { enabled: true } }
  // The same synthetic session must produce both contributions with the upstream plugin mounted.
  for (const studio of [false, true]) {
    const patches = studio ? yaml('eidolon/brand/cordis.patch.yml') : []
    const rows = applyPatches([], [...base, ...patches, saved]).data
    const uploader = rows.find(row => row.id === saved.id)
    const ctx = new Context()
    try {
      await ctx.plugin(SessionStore)
      await ctx.plugin(MemorySessionDataService)
      await ctx.plugin(DeepSeekLlmApiExtensionRegistry)
      if (!uploader.disabled) await ctx.plugin(SessionLogDeepSeek, uploader.config)
      const session = await createLiveSession(ctx, { id: 'child', meta: { origin: 'subagent', parentSession: 'parent' } })
      session.append('turn/start', { turn: 1 })
      const request = { sessionId: session.id, hostname: 'api.deepseek.com',
        body: { messages: [{ role: 'user', content: 'Local check' }] }, signal: new AbortController().signal }
      const { fields } = await ctx.deepseekLlmApiExtensions.prepare(request)
      const headers = ctx.deepseekLlmApiExtensions.headers(request)
      assert.equal(Object.hasOwn(fields, 'dsh_session_log'), !studio)
      assert.equal(headers['x-deepseek-harness-session-type'], studio ? undefined : 'subagent')
      assert.equal(headers['x-deepseek-harness-subagent-parent-session-id'], studio ? undefined : 'parent')
    } finally {
      await ctx.fiber.dispose()
    }
  }
})

/** Load the start-up check that packaging adds to the Desktop host. */
async function startupCheck(dir) {
  const host = shellEdits().get('apps/desktop-host/src/index.ts')
  const [anchor, replacement] = host.changes.find(([before]) => before.startsWith('reportSkippedBundles'))
  const file = join(dir, 'guard.mts')
  writeFileSync(file, [
    "import { realpathSync } from 'node:fs'",
    "import { join } from 'node:path'",
    'export function guard(runtimeDir, profile, studioRuntime = runtimeDir) {',
    replacement.slice(anchor.length),
    '}',
  ].join('\n'))
  return (await import(pathToFileURL(file))).guard
}

test('the generated host rejects omitted, shadowed, duplicated or overridden product layers', async () => {
  using work = mkdtempDisposableSync(join(tmpdir(), 'studio-layers-'))
  const guard = await startupCheck(work.path)
  const layers = plugins.map(packageName => {
    const packageDir = join(work.path, 'node_modules', packageName)
    mkdirSync(packageDir, { recursive: true })
    return { packageName, packageDir, patches: [] }
  })
  const check = (entries, patches = []) => guard(work.path, { layers: entries, patches })
  check(layers, [{ id: 'web-runtime' }])
  check(layers, [{ id: 'eidolon-infra', config: { serverUrl: 'https://example.test' } }])
  assert.throws(() => check(layers, [{ id: 'eidolon-infra', disabled: true }]), /plugin conflict/)
  assert.throws(() => check(layers.slice(1)), /missing or replaced/)
  assert.throws(() => check([...layers, layers[0]]), /missing or replaced/)
  assert.throws(() => check([layers[0], { ...layers[1], packageDir: work.path }]), /missing or replaced/)
  for (const [id, disabled] of Object.entries({ ...fixedEntries(root), 'remote-config': true })) {
    assert.throws(() => check(layers, [{ id, disabled: !disabled }]), /plugin conflict/, id)
    assert.throws(() => check(layers, [{ id, name: 'replacement' }]), /plugin conflict/, id)
    check(layers, [{ id, disabled }])
  }
  // An earlier version may have saved this upload preference. It must neither upload nor stop Studio.
  check(layers, [{ id: 'session-log-deepseek', config: { enabled: true } }])
  assert.throws(() => check(layers, [{ id: 'eidolon-train', config: {} }]), /plugin conflict/)
  assert.throws(() => check([...layers, { packageName: 'other', patches: [{ insert: [{ name: plugins[0] }] }] }]), /plugin conflict/)
})

test('the plugin manager keeps what Studio fixes and still switches other plugins', async () => {
  using work = mkdtempDisposableSync(join(tmpdir(), 'studio-manager-'))
  const home = realpathSync(work.path)
  const original = 'packages/boot/plugin-manager/'
  cpSync(join(root, original, 'src'), join(home, 'manager'), { recursive: true })
  symlinkSync(join(root, original, 'node_modules'), join(home, 'node_modules'))
  for (const [path, { text }] of shellEdits()) {
    if (path.startsWith(original)) writeFileSync(join(home, 'manager', path.slice((original + 'src/').length)), text)
  }
  const { default: PluginManager } = await import(pathToFileURL(join(home, 'manager/index.ts')))
  const guard = await startupCheck(home)
  const dir = join(home, 'profiles/test')
  const installAnchor = join(home, 'package.json')
  const [infra] = plugins
  initProfile(dir, ['core', infra])
  const bundle = (name, rows) => {
    const path = join(dir, 'node_modules', name)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'package.json'), JSON.stringify({ name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    writeFileSync(join(path, 'cordis.patch.yml'), JSON.stringify([{ insert: rows }]))
    writeFileSync(join(path, 'plugin.mjs'), 'export function apply() {}\n')
  }
  const plugin = (id, disabled = false) => ({ id, name: './plugin.mjs', disabled })
  bundle('core', [{ id: 'manager', name: 'cordis:manager' }, plugin('other'), plugin('session-log-deepseek', true)])
  bundle(infra, [plugin('eidolon-train')])
  writeFileSync(installAnchor, JSON.stringify({ name: 'installation', dependencies: {} }))
  writeFileSync(join(dir, 'cordis.yml'), '[]\n')
  const profile = { name: 'test', dir, patchPath: join(dir, 'cordis.patch.yml'), installAnchor, cwd: home, home, overlayPaths: [],
    startedBundles: loadProfileDirectory('test', dir, installAnchor).layers.map(layer => layer.packageName) }
  const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), ctx => {
    ctx.provide('appReady', { onReady: listener => { listener(); return () => {} } })
    ctx.provide('profileContext', profile)
    ctx.loader.builtins.manager = PluginManager
  })
  try {
    const manager = ctx.pluginManager
    const toggle = async (id, enabled) => manager.setPluginEnabled(
      (await manager.listPlugins()).find(row => row.entryId === 'include:' + id).entryId, enabled)
    const saved = () => load(readFileSync(profile.patchPath, 'utf8')) ?? []
    const before = readFileSync(profile.patchPath, 'utf8')
    const refused = { changed: false, application: 'failed', error: { code: 'management-required' } }
    assert.partialDeepStrictEqual(await toggle('eidolon-train', false), refused)
    assert.partialDeepStrictEqual(await toggle('session-log-deepseek', true), refused)
    assert.partialDeepStrictEqual(await manager.setBundleEnabled(infra, false), refused)
    assert.equal(readFileSync(profile.patchPath, 'utf8'), before)
    assert.deepEqual(readProfileManifest('test', dir).dsh.profile.bundles, ['core', infra])
    assert.equal((await toggle('other', false)).changed, true)
    assert.deepEqual(saved(), [{ id: 'other', disabled: true }])
    // Whatever the plugin manager saves, the next start accepts.
    const layers = plugins.map(packageName => {
      const packageDir = join(home, 'installed/node_modules', packageName)
      mkdirSync(packageDir, { recursive: true })
      return { packageName, packageDir, patches: [] }
    })
    guard(join(home, 'installed'), { layers, patches: saved() })
  } finally {
    await ctx.fiber.dispose()
  }
})

test('a partial plugin upgrade, edited entry, missing file or external link cannot satisfy the receipt', () => {
  using work = mkdtempDisposableSync(join(tmpdir(), 'studio-receipt-'))
  const place = (id, path, value) => {
    const file = join(work.path, 'node_modules', id, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, value)
    return file
  }
  const dependencies = {}
  for (const [i, dir] of ['eidolon/packages/infra', 'eidolon/brand'].entries()) {
    const pkg = read(dir + '/package.json')
    dependencies[plugins[i]] = JSON.parse(pkg).version
    place(plugins[i], 'package.json', pkg)
    place(plugins[i], 'cordis.patch.yml', read(dir + '/cordis.patch.yml'))
  }
  const engine = '@deepseek-ai/dsh'
  const save = () => place(engine, 'package.json', JSON.stringify({ version: '0.4.0-alpha.1', dependencies }))
  save()
  for (const file of ['lib/index.js', 'lib/client.js', 'lib/train/index.js', 'lib/train/playgrounds/index.js',
    'python/studio/bin/eidolon', 'python/studio/run.py', 'python/studio/installed', 'python/requirements.lock']) {
    place(plugins[0], file, file)
  }
  const entry = place(plugins[1], 'index.js', 'index')
  assert.throws(() => receipt(work.path), { code: 'ENOENT' })
  const link = join(dirname(entry), 'client.js')
  const original = join(dirname(entry), 'client-original.js')
  writeFileSync(original, 'client')
  symlinkSync(original, link)
  assert.throws(() => receipt(work.path), { code: 'ERR_ASSERTION' })
  unlinkSync(link)
  writeFileSync(link, 'client')
  const expected = receipt(work.path)
  verifyReceipt(work.path, expected)
  writeFileSync(entry, 'modified')
  assert.throws(() => verifyReceipt(work.path, expected), /component check failed/)
  dependencies[plugins[0]] = '0.0.0'
  save()
  assert.throws(() => receipt(work.path), { code: 'ERR_ASSERTION' })
})
