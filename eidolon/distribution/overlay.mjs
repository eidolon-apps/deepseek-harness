/** Checked, pre-compile substitutions in a disposable Studio source tree. */
import { readFileSync, writeFileSync, realpathSync, existsSync, globSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { readProduct } from './product.mjs'
import { workbench } from './workbench.mjs'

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
  edit(pkg + 'ui-settings-general/src/client/CurrentVersionRow.tsx',
    ['const version = process.env.DSH_CLIENT_VERSION', 'const version = ' + JSON.stringify(p.name + ' ' + p.version)])
  const mark = read('eidolon/docs/studio/distribution/assets/studio-mark.svg')
  const tile = read('eidolon/docs/studio/distribution/assets/studio-tile.svg')
  const paths = [...mark.matchAll(/<path d="([^"]+)"/g)].map(m => m[1])
  assert.equal(paths.length, 3)
  edit('eidolon/brand/client.js', ["['__STUDIO_PATHS__']", JSON.stringify(paths)], ["'__STUDIO_NAME__'", JSON.stringify(p.name)])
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
  write('apps/desktop/renderer/assets/welcome-brand.svg', mark)
  const art = account + 'assets/'
  for (const theme of ['', '-dark']) for (const lang of ['', '-zh']) for (const step of ['welcome','recharge']) {
    const path = art + 'onboarding-' + step + lang + theme + '.webp'
    const { width, height } = await sharp(join(root, path)).metadata()
    const bg = theme ? '#211d34' : '#f1edff'
    const fg = theme ? '#b6a8ff' : '#6746df'
    const graphic = step === 'welcome' ? paths.map(d => '<path d="' + d + '"/>').join('') :
      '<path fill="none" stroke="' + fg + '" stroke-width="3" d="M9 17h46v31H9zM9 26h46M16 39h13"/><circle cx="45" cy="39" r="4"/>'
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 128 96"><rect x="-128" width="384" height="96" rx="8" fill="' + bg + '"/><g transform="translate(32 16)" fill="' + fg + '">' + graphic + '</g></svg>'
    write(path, await sharp(Buffer.from(svg)).webp({lossless:true}).toBuffer())
  }
  // Use typed host dictionaries. Changes to the old wording and placeholders require a review.
  edit(hero, ['探索未至之境','你想让模型学会什么？'], ['Into the Unknown','What should your model learn?'],
    ['描述你想要构建的内容, / 调用指令, @ 文件或对话','比如，帮我看看模型为什么总漏掉退款申请。'],
    ['Describe what you want to build, / commands, @ files or sessions','For example, why does my model miss refund requests?'])
  edit(account + 'locales.ts', ['开始深度求索吧','今天想验证什么？'], ['Time for a deep dive','What would you like to test today?'],
    ['登录 DeepSeek Harness 账号获取专属 API Key','登录 DeepSeek 账号获取专属 API Key'],
    ['Sign in to DeepSeek Harness to get your dedicated API Key','Sign in to DeepSeek to get your dedicated API Key'])
  edit(pkg + 'ui-chat/src/client/locale.ts', ["'深度求索中'","'正在处理'"], ["'Deep diving'","'Working'"],
    ['深度求索中，用时 {duration} ···','正在处理 · {duration}'], ['Deep diving for {duration} ···','Working · {duration}'])
  edit(shell + 'locale.ts', ['Build potential. Explore intelligence.',p.slogan.en], ['组装无限可能，共探智能上限',p.slogan.zh],
    ["welcomeSignIn: '登录'", "welcomeSignIn: '登录 DeepSeek'"], ["welcomeSignIn: 'Sign in'", "welcomeSignIn: 'Sign in to DeepSeek'"])
  const ts = (await import(pathToFileURL(join(root,'node_modules/typescript/lib/typescript.js')))).default
  const counts = {}
  function localize(path) {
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
        else if (key === 'onboardingIntroduction' && title.startsWith('DeepSeek Harness 会')) title = '说出你想改进的地方，从一份评测方案开始。工具可以读取和修改本地工作区文件。'
        else if (key === 'onboardingIntroduction' && title.startsWith('DeepSeek Harness works')) title = 'Describe what you want to improve. Start with an evaluation plan. Tools can read and edit local workspace files.'
        else if (/^settingsSignedOut/.test(key)) title = title.replaceAll('DeepSeek Harness', 'DeepSeek')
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
  assert.ok(counts[shell + 'locale.ts'] >= 8 && counts[account + 'locales/onboarding.ts'] >= 2)
  const tail = pkg + 'ui-chat/src/client/chat/RunningWhaleTail.tsx'
  assert.ok(read(tail).includes('export function RunningWhaleTail()'))
  write(tail, '/** Stationary Studio activity mark. */\nexport function RunningWhaleTail() {\n  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 64 64" fill="currentColor"><path d="' + paths.join(' ') + '"/></svg>\n}\n')
  const logo = pkg + 'ui-primitives/src/client/FishLogo.tsx'
  const oldPath = read(logo).match(/export const FISH_LOGO_PATH = '([^']+)'/)
  assert.ok(oldPath)
  edit(logo,['width: 23.16, height: 17.04','width: 64, height: 64'], [oldPath[1], paths.join(' ')])
  desktop(edit, p)
  workbench(edit, read)
  writeFileSync(join(work, 'overlay.json'), JSON.stringify({ product:p, changed, counts }, null, 2) + '\n')
}

/** Declare the shell edits separately so a source check can detect upstream conflicts before packaging.
 * @param {Function} edit Single-match source editor.
 * @param {object} product Validated Studio identity.
 */
export function desktop(edit, product) {
  const shell = 'apps/desktop/src/'
  edit('apps/desktop-host/cordis.patch.yml', ['disabled: false','disabled: true'])
  edit(shell + 'preload-app.ts', ['? createProductApi() :', '? { ...createProductApi(), updates: undefined } :'])
  edit(shell + 'login-shell-environment.ts', ["['DSH_', 'ELECTRON_']", "['DSH_', 'ELECTRON_', 'EIDOLON_HOME']"])
  edit(shell + 'main.ts',
    ['const activeProject = paths.profile', `const activeProject = paths.profile
  const studio = (globalThis as typeof globalThis & { studioInfra: {
    readonly runtime: string
    readonly trial: boolean
    begin(): void
    ready(): void
    rollback(): void
    wait<T>(start: Promise<T>): Promise<T>
  } }).studioInfra`],
    ['environment: { ...hostEnvironment, DSH_CLIENT_VERSION: desktopClientVersion() }',
      'environment: { ...hostEnvironment, DSH_CLIENT_VERSION: desktopClientVersion(), DSH_DESKTOP_STUDIO_INFRA: studio.runtime }'],
    ['const ready = await host.start()', 'const ready = await studio.wait(host.start())'],
    ["if (state.phase === 'error') reportFatal(state.failure, 'host')",
      "if (state.phase === 'error') { if (!studio.trial) reportFatal(state.failure, 'host') }"],
    [`await backend.start(async () => {
        await Promise.all([manager.applyRelease(), prepareHostEnvironment()])
      })`, `const prepare = async (): Promise<void> => {
        await Promise.all([manager.applyRelease(), prepareHostEnvironment()])
        studio.begin()
      }
      try {
        await backend.start(prepare)
      } catch (error) {
        if (!studio.trial || isQuitting()) throw error
        studio.rollback()
        await backend.start(prepareHostEnvironment)
      }
      if (backend.host !== undefined && !isQuitting()) studio.ready()`],
    ['app.setAppLogsPath()', "app.setAppLogsPath(join(app.getPath('userData'), 'logs'))"],
    ["join(app.getAppPath(), 'dsh')", "join(process.resourcesPath, 'dsh')"],
    ["applicationName: 'DeepSeek Harness'", 'applicationName: ' + JSON.stringify(product.name)],
    ["copyright: '',", "copyright: 'Built on DeepSeek Harness · MIT',"],
    [" else if (app.isPackaged || process.env.DSH_DESKTOP_DEV_APP === '1') app.setAsDefaultProtocolClient('dsh')", ''],
    ["if (url === 'dsh://open' || url === 'dsh://open/') focusPrimaryWindow()", 'void url'],
    ["if (!quitting) void updateSchedule.check().catch((error: unknown) => { console.error(error) })", ''],
    ['const policyConfig = resolveDesktopPolicyConfig(policyInput, !app.isPackaged)', "if (policyInput !== undefined) throw new Error('Studio requires manual updates')\n  const policyConfig = resolveDesktopPolicyConfig(undefined, false)"],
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
  const locked = new Set(['eidolon-brand','ui-brand-official','ui-settings-account','ui-account-notifications','llm-deepseek-account','web-search-deepseek','web-deepseek-api','ui-settings-web-search','remote-config','product-analytics','desktop-product-telemetry','eidolon-train','eidolon-playgrounds','eidolon-playground-storage'])
  const installed = new Set(['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','@deepseek-ai/dsh-desktop-host','@eidolon-apps/dsh-infra','@eidolon-apps/dsh-brand'])
  const extras = profile.layers.filter(layer => !installed.has(layer.packageName)).flatMap(layer => layer.patches)
  for (const patch of [...extras, ...profile.patches]) {
    if ((patch.id && locked.has(patch.id)) || (patch.id === 'eidolon-infra' && Object.keys(patch).some(key => !['id','config'].includes(key))) || patch.insert?.some(row => typeof row.name === 'string' && row.name.startsWith('@eidolon-apps/dsh-'))) {
      throw new Error('Studio product plugin conflict. Disable the conflicting extension or restore the desktop profile.')
    }
  }
  for (const id of ['@eidolon-apps/dsh-brand', '@eidolon-apps/dsh-infra']) {
    const layers = profile.layers.filter(layer => layer.packageName === id)
    const expected = id === '@eidolon-apps/dsh-infra' ? studioRuntime : runtimeDir
    if (layers.length !== 1 || realpathSync(layers[0]!.packageDir) !== join(realpathSync(expected), 'node_modules', id)) {
      throw new Error('Studio required bundle missing or replaced: ' + id)
    }
  }`])
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) await overlay(process.argv[2])
