/** Checked, pre-compile substitutions in a disposable Studio source tree. */
import { readFileSync, writeFileSync, realpathSync, existsSync, globSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { fixedEntries, readProduct } from './product.mjs'
import { verifyOverlay } from './compatibility.mjs'

const bundles = ['@eidolon-apps/dsh-infra', '@eidolon-apps/dsh-brand']

/** Replace one upstream fragment, refusing changes in its multiplicity.
 * @param {string} body Source text.
 * @param {string} before Expected fragment.
 * @param {string} after Replacement.
 * @returns {string} Updated source.
 */
export function once(body, before, after) {
  assert.equal(body.split(before).length, 2, 'Overlay expected exactly one match for ' + before)
  return body.replace(before, () => after)
}

/** Apply overlays only to a new source copy and record the input and output digests.
 * @param {string} work Private build root.
 */
export async function overlay(work) {
  const root = realpathSync(join(work, 'source'))
  assert.ok(existsSync(join(work, 'revision')) && !existsSync(join(root, '.git')))
  const p = readProduct(root)
  const read = path => readFileSync(join(root, path), 'utf8')
  const changed = []
  const hash = data => createHash('sha256').update(data).digest('hex')
  function write(path, data) {
    const target = realpathSync(join(root, path))
    assert.ok(target.startsWith(root + sep))
    const before = hash(readFileSync(target))
    const after = hash(data)
    if (before === after) return
    writeFileSync(target, data)
    changed.push({ path, before, after })
  }
  const edit = (file, ...changes) => write(file, changes.reduce((s, [from,to]) => once(s, from, to), read(file)))
  const pkg = 'packages/client/'
  const hero = pkg + 'ui-conversation/src/client/locales.ts'
  const account = pkg + 'ui-settings-account/src/client/'
  const shell = 'apps/desktop/src/'
  edit(pkg + 'web/src/boot-page.ts', ["div(css.wordmark, 'HARNESS')", 'div(css.wordmark, ' + JSON.stringify(p.name) + ')'])
  const mark = read('eidolon/docs/studio/distribution/assets/studio-mark.svg')
  const tile = read('eidolon/docs/studio/distribution/assets/studio-tile.svg')
  const paths = [...mark.matchAll(/<path d="([^"]+)"/g)].map(m => m[1])
  assert.equal(paths.length, 3)
  edit('eidolon/brand/client.js', ["['__STUDIO_PATHS__']", JSON.stringify(paths)], ["'__STUDIO_NAME__'", JSON.stringify(p.name)],
    ["'__STUDIO_VERSION__'", JSON.stringify(p.version)], ["'__STUDIO_SLOGANS__'", JSON.stringify(p.slogan)])
  const sharp = (await import(pathToFileURL(join(root, 'node_modules/.pnpm/node_modules/sharp/dist/index.cjs')))).default
  const raster = (svg, size) => sharp(Buffer.from(svg), {density: 288}).resize(size, size).png().toBuffer()
  const web = 'apps/web/public/'
  write(web + 'favicon.svg', mark)
  write(web + 'favicon-dark.svg', mark.replace('#6746df', '#b3a2ff'))
  for (const [key,size] of [['apple-touch-icon',180],['icon-192',192],['icon-512',512],['icon-maskable-512',512]]) {
    const image = key.includes('maskable') ? tile.replace('rx="15"', 'rx="0"') : tile
    write(web + key + '.png', await raster(image, size))
  }
  edit('apps/web/index.html', ['apple-mobile-web-app-title" content="DSH"', 'apple-mobile-web-app-title" content="' + p.shortName + '"'])
  edit(web + 'manifest.webmanifest', ['"DeepSeek Harness"', JSON.stringify(p.name)], ['"DSH"', JSON.stringify(p.shortName)])
  write('apps/desktop/resources/icon-macos.png', await raster(tile, 1024))
  write('apps/desktop/resources/icon-macos.svg', tile)
  // Use typed host dictionaries. Changes to the old wording and placeholders require a review.
  edit(hero, ['探索未至之境','你想让模型学会什么？'], ['Into the Unknown','What should your model learn?'],
    ['描述你想要构建的内容, / 调用指令, @ 文件或对话','比如，帮我看看模型为什么总漏掉退款申请。'],
    ['Describe what you want to build, / commands, @ files or sessions','For example, why does my model miss refund requests?'])
  edit(pkg + 'ui-chat/src/client/locale.ts', ["'深度求索中'","'正在处理'"], ["'Deep diving'","'Working'"],
    ['深度求索中，用时 {duration} ···','正在处理 · {duration}'], ['Deep diving for {duration} ···','Working · {duration}'])
  edit(pkg + 'ui-settings-models/src/client/locales.ts',
    ["addCatalog: 'Third-party model provider'", "addCatalog: 'Provider catalog'"],
    ["addCatalog: '第三方模型提供商'", "addCatalog: '提供商目录'"],
    ['Enter your API keys to use models from the following providers.', 'Choose a provider or configure a custom API.'],
    ['填入各提供商的 API 密钥即可使用其模型。', '从目录中选择提供商，或配置自定义模型 API。'])
  // The plugin manager gives one reason for every entry it keeps, including those Studio fixes.
  edit(pkg + 'ui-plugin-manager/src/client/locales.ts',
    ['插件管理所需，不能停用或卸载', '由应用管理，不能更改'],
    ['Plugin management needs it; it cannot be switched off or uninstalled.', 'The app manages this item, so it cannot be changed.'])
  const ts = (await import(pathToFileURL(join(root,'node_modules/typescript/lib/typescript.js')))).default
  const counts = {}
  function localize(path) {
    if (path.startsWith(account)) return
    const source = read(path)
    const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
    const edits = []
    function visit(node) {
      if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.initializer)) {
        const key = node.name.getText(tree).replace(/['"]/g, '')
        const literal = node.initializer
        const original = literal.text
        let title = original
        if (key === 'brand.localBuild') title = p.name
        else if (key === 'welcomeBody' && title.includes('DeepSeek Harness')) title = title.includes('目前') ? p.slogan.zh : p.slogan.en
        else title = title.replaceAll('DeepSeek Harness', p.name)
        if (title !== original) {
          const fields = text => [...text.matchAll(/\{[\w.]+\}/g)].map(m => m[0]).sort()
          assert.deepEqual(fields(title), fields(original), path + '#' + key)
          edits.push([literal.getStart(tree), literal.end, JSON.stringify(title)])
          counts[path] = (counts[path] ?? 0) + 1
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(tree)
    if (edits.length) write(path, edits.reverse().reduce((body,[start,end,text]) => body.slice(0,start) + text + body.slice(end), source))
  }
  for (const path of globSync('packages/client/*/src/**/*.ts', {cwd:root}).filter(f => /locales?\b/.test(f))) localize(path)
  localize(shell + 'locale.ts')
  assert.ok(counts[shell + 'locale.ts'] >= 8)
  const tail = pkg + 'ui-chat/src/client/chat/RunningWhaleTail.tsx'
  assert.ok(read(tail).includes('export function RunningWhaleTail()'))
  write(tail, '/** Stationary Studio activity mark. */\nexport function RunningWhaleTail() {\n  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 64 64" fill="currentColor"><path d="' + paths.join(' ') + '"/></svg>\n}\n')
  desktop(edit, p, fixedEntries(root))
  const compatibility = verifyOverlay(changed)
  writeFileSync(join(work,'compatibility.json'), JSON.stringify(compatibility,null,2) + '\n')
  writeFileSync(join(work, 'overlay.json'), JSON.stringify({ product:p, changed, counts }, null, 2) + '\n')
}

/** Declare the shell edits separately so a source check can detect upstream conflicts before packaging.
 * @param {Function} edit Single-match source editor.
 * @param {object} product Validated Studio identity.
 * @param {object} entries Entries whose running state Studio fixes, from {@link fixedEntries}.
 */
export function desktop(edit, product, entries) {
  const shell = 'apps/desktop/src/'
  // Only the Desktop host declares this entry, so the brand patch shared with other profiles cannot name it.
  edit('apps/desktop-host/cordis.patch.yml', ['disabled: false','disabled: true'])
  const fixed = { ...entries, 'remote-config': true }
  const manager = 'packages/boot/plugin-manager/src/'
  edit(manager + 'index.ts',
    ['/** The Fetch route serving images beside bundle detail documents. */', `/** Entries and bundles whose running state belongs to Studio. */
const STUDIO_ENTRIES: ReadonlySet<string> = new Set(${JSON.stringify(Object.keys(fixed))})
const STUDIO_BUNDLES: ReadonlySet<string> = new Set(${JSON.stringify(bundles)})

/** The Fetch route serving images beside bundle detail documents. */`],
    ['if (PROTECTED_PLUGINS.has(entry.moduleName) ||', "if (PROTECTED_PLUGINS.has(entry.moduleName) || STUDIO_ENTRIES.has(actual?.options.id ?? '') ||"],
    ['if (this.managementBundles.has(name)) return true', 'if (STUDIO_BUNDLES.has(name) || this.managementBundles.has(name)) return true'])
  edit(manager + 'tools.ts', ['This entry belongs to plugin management itself and cannot be changed.',
    'The application manages this entry, so it cannot be changed. Tell the user.'])
  edit(shell + 'preload-app.ts',
    ['? createProductApi() :', '? { ...createProductApi(), updates: undefined } :'],
    ["  contextBridge.exposeInMainWorld('dshOnboarding', {", `  contextBridge.exposeInMainWorld('studioWelcome', {
    read: () => ipcRenderer.invoke('studio:welcome'),
    finish: () => ipcRenderer.invoke('studio:continue'),
  })
  contextBridge.exposeInMainWorld('dshOnboarding', {`])
  edit(shell + 'main.ts',
    // The native account window is disabled for both first run and sign-out.
    ["import { WELCOME_IPC, needsWelcome, type WelcomeNotice } from './welcome-api.ts'",
      `import { WELCOME_IPC, type WelcomeNotice } from './welcome-api.ts'
const needsWelcome: typeof import('./welcome-api.ts').needsWelcome = () => false`],
    ['const activeProject = paths.profile', `const activeProject = paths.profile
  const studio = await import(new URL('../studio.mjs', import.meta.url).href)`],
    ['  ipcMain.handle(DESKTOP_IPC.onboardingApiKey,', `  studio.registerWelcome(ipcMain, assertProductSender,
    () => pendingWelcomeNotice === 'credentials-reset', () => { pendingWelcomeNotice = undefined })
  ipcMain.handle(DESKTOP_IPC.onboardingApiKey,`],
    ['environment: { ...hostEnvironment,', 'environment: { ...hostEnvironment, EIDOLON_HOME: studio.infraHome, DSH_DESKTOP_STUDIO_INFRA: studio.updates.runtime,'],
    ['const ready = await host.start()', 'const ready = await studio.updates.wait(host.start())'],
    ["if (state.phase === 'error') reportFatal(state.failure, 'host')", "if (state.phase === 'error' && !studio.updates.trial) reportFatal(state.failure, 'host')"],
    ['await backend.start(async () => {', 'await studio.startBackend(backend, isQuitting, async () => {'],
    ['app.setAppLogsPath()', ''],
    ["join(app.getAppPath(), 'dsh')", "join(process.resourcesPath, 'dsh')"],
    ["applicationName: 'DeepSeek Harness'", 'applicationName: ' + JSON.stringify(product.name)],
    ["copyright: '',", "copyright: 'Built on DeepSeek Harness · MIT',"],
    [" else if (app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === '1') app.setAsDefaultProtocolClient('dsh')", ''],
    ["if (url === 'dsh://open' || url === 'dsh://open/') focusPrimaryWindow()", 'void url'],
    ["if (!quitting) void updateSchedule.check().catch((error: unknown) => { console.error(error) })", ''],
    ["{ label: currentDesktopLocale().messages.checkUpdatesMenu, click: () => { void openUpdatePrompt(true) } },", ''],
    ["...process.platform === 'darwin' || process.platform === 'win32'\n      || (process.platform === 'linux' && app.isPackaged && process.env.APPIMAGE && process.getuid?.() !== 0)", '...development'],
    ["await openUpdatePrompt()", "if (development) await openUpdatePrompt()\n    else app.showAboutPanel()"])
  edit(shell + 'project-manager.ts',
    ['[...WEB_PROFILE.bundles, DESKTOP_HOST_PACKAGE]', "[...WEB_PROFILE.bundles, DESKTOP_HOST_PACKAGE, '@eidolon-apps/dsh-infra', '@eidolon-apps/dsh-brand']"],
    ['if (bundles.includes(DESKTOP_HOST_PACKAGE)) return','if (DESKTOP_BUNDLES.every((id, index) => bundles[index] === id) && bundles.filter(id => DESKTOP_BUNDLES.includes(id)).length === DESKTOP_BUNDLES.length) return'],
    ['const hostIndex = bundles.findLastIndex(name => WEB_PROFILE.bundles.includes(name)) + 1','const extra = bundles.filter(id => !DESKTOP_BUNDLES.includes(id))'],
    ['...bundles.slice(0, hostIndex), DESKTOP_HOST_PACKAGE, ...bundles.slice(hostIndex),','...DESKTOP_BUNDLES, ...extra,'])
  edit('apps/desktop-host/src/index.ts',
    ["import { delimiter, isAbsolute, join }", "import { realpathSync } from 'node:fs'\nimport { delimiter, isAbsolute, join }"],
    ["const installAnchor = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')",
      `const studioRuntime = process.env.DSH_DESKTOP_STUDIO_INFRA || runtimeDir
  delete process.env.DSH_DESKTOP_STUDIO_INFRA
  const installAnchor = join(studioRuntime, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')`],
    ['const { ctx } = await application\n  const canPublish', `const { ctx } = await application
  if (studioRuntime !== runtimeDir && (!Reflect.get(ctx, 'eidolonInfra') || !Reflect.get(ctx, 'eidolonPlaygrounds'))) {
    throw new Error('Studio Infra services did not start')
  }
  const canPublish`],
    ["reportSkippedBundles('dsh', profile)", `reportSkippedBundles('dsh', profile)
  const fixed = new Map<string | undefined, boolean>(${JSON.stringify(Object.entries(fixed))})
  const installed = new Set(['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','@deepseek-ai/dsh-desktop-host','@eidolon-apps/dsh-infra','@eidolon-apps/dsh-brand'])
  const extras = profile.layers.filter(layer => !installed.has(layer.packageName)).flatMap(layer => layer.patches)
  for (const patch of [...extras, ...profile.patches]) {
    const off = fixed.get(patch.id)
    // Settings saved for a disabled entry have no effect. Of the running entries only Infra takes settings.
    const harmless = (key: string): boolean => key === 'id' || (key === 'disabled' && patch.disabled === off)
      || (key === 'config' && (off === true || patch.id === 'eidolon-infra'))
    if ((off !== undefined && !Object.keys(patch).every(harmless)) || patch.insert?.some(row => typeof row.name === 'string' && row.name.startsWith('@eidolon-apps/dsh-'))) {
      throw new Error('Studio product plugin conflict. Disable the conflicting extension or restore the desktop profile.')
    }
  }
  for (const id of ${JSON.stringify(bundles)}) {
    const layers = profile.layers.filter(layer => layer.packageName === id)
    const expected = id === '@eidolon-apps/dsh-infra' ? studioRuntime : runtimeDir
    if (layers.length !== 1 || realpathSync(layers[0]!.packageDir) !== join(realpathSync(expected), 'node_modules', id)) {
      throw new Error('Studio required bundle missing or replaced: ' + id)
    }
  }`])
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) await overlay(process.argv[2])
