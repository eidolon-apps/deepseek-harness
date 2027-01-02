/** Exercise the signed Preview app with no inherited credentials. Each launch uses a fresh Preview profile. */
import { mkdtempSync, readFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, basename } from 'node:path'
import { createRequire } from 'node:module'
import { strict as assert } from 'node:assert'
import { readProduct } from './product.mjs'
const work = process.argv[2]
const product = readProduct(join(work,'source'))
assert.equal(product.channel,'preview')
const appPath = process.argv[3] ?? readFileSync(join(work,'app-path'),'utf8').trim()
const binary = join(appPath,'Contents/MacOS',basename(appPath,'.app'))
const brand = join(appPath,'Contents/Resources/dsh/node_modules/@eidolon-apps/dsh-brand')
assert.ok(!existsSync(join(brand,'connect.js')))
assert.doesNotMatch(readFileSync(join(brand,'client.js'),'utf8'),/studioModels|studio-connect\.json|model_invoke/)
const require = createRequire(import.meta.url)
const { _electron } = require(join(work,'source/node_modules/.pnpm/node_modules/playwright'))
const scratch = mkdtempSync(join(work,'probe-'))
console.log('Evidence:',scratch)
const home = join(scratch,'home')
mkdirSync(home)
const wrong = join(scratch,'wrong')
const env = {HOME:home, PATH:'/usr/bin:/bin:/usr/sbin:/sbin', LANG:'en_US.UTF-8', TMPDIR:scratch,
  DSH_HOME:wrong, DSH_AGENTS_HOME:wrong, EIDOLON_HOME:wrong}
const electron = await _electron.launch({executablePath:binary, args:['--lang=zh-CN','--studio-isolated-preview'], env, timeout:45000})
const errors = []
const requests = new Set()
electron.on('window', page=>{
  page.on('pageerror', e=>errors.push(e.message))
  page.on('console', item=>{if (item.type()==='error') console.log('Client error:',item.text().slice(0,350))})
  page.on('request',r=>{
    const url = new URL(r.url())
    if (url.protocol === 'https:') requests.add(url.hostname)
  })
})
try {
  const paths = await electron.evaluate(({app})=>({home:app.getPath('home'),data:app.getPath('userData'),
    logs:app.getPath('logs'),session:app.getPath('sessionData'),agents:process.env.DSH_AGENTS_HOME,
    dsh:process.env.DSH_HOME,infra:process.env.EIDOLON_HOME,version:app.getVersion()}))
  const root = join(paths.data,'..')
  assert.match(basename(root),/^studio-preview-/)
  assert.notEqual(root,paths.home)
  assert.equal(paths.dsh,join(root,product.home))
  assert.equal(paths.infra,join(paths.dsh,'eidolon-infra'))
  assert.equal(paths.agents,join(paths.dsh,'agents'))
  assert.equal(basename(paths.data),product.appId)
  assert.equal(paths.logs,join(paths.data,'logs'))
  assert.equal(paths.session,join(paths.data,'browser'))
  assert.equal(paths.version,product.version)
  await electron.firstWindow()
  const page = await Promise.any(electron.windows().map(async w => {
    await w.waitForURL(url => url.protocol === 'dsh-app:' && !url.pathname.endsWith('/welcome.html'), {timeout:45000})
    return w
  }))
  await page.emulateMedia({colorScheme:'light'})
  const capture = (target,name) => target.screenshot({path:join(scratch,name+'.png'),scale:'css'})
  await page.locator('[data-studio-name]').waitFor({state:'attached',timeout:45000})
  assert.equal(await page.locator('[data-studio-name]').first().textContent(),product.name)
  const open = page.getByRole('button',{name:'打开训练场'}).first()
  const menu = await electron.evaluate(({Menu,app}) => ({
    name:app.getName(),
    labels:Menu.getApplicationMenu()?.items.flatMap(item => item.submenu?.items.map(child => child.label) ?? []),
  }))
  assert.equal(menu.name,product.fileName)
  assert.ok(menu.labels?.length)
  assert.doesNotMatch(menu.labels.join('\n'),/管理 dsh 命令|检查更新|Manage dsh Command|Check for Updates|DeepSeek Harness/i)
  assert.equal(await page.evaluate(()=>typeof window.dshDesktop.updates),'undefined')
  assert.match(await page.locator('body').innerText(), /你想让模型学会什么/)
  assert.doesNotMatch(await page.locator('body').innerText(),/DeepSeek Harness|DSH Local Build|深度求索|探索未至/)
  const welcome = page.locator('dialog[data-studio-welcome]')
  await welcome.waitFor({timeout:18000})
  assert.equal(electron.windows().some(w=>w.url().endsWith('/welcome.html')),false)
  await welcome.getByText(product.slogan.zh).waitFor({timeout:5000})
  assert.doesNotMatch(await welcome.innerText(), /DeepSeek|API Key|共享模型/i)
  assert.deepEqual(await welcome.getByRole('button').allTextContents(),['先在本机使用','配置自己的模型','连接 Eidolon Infra'])
  await capture(page,'welcome')
  await capture(welcome,'welcome-card')
  const destination = process.env.STUDIO_PROBE_ENTRY ?? 'connect-infra'
  assert.ok(['skip-key','configure-models','connect-infra'].includes(destination))
  await welcome.locator('#'+destination).click()
  await welcome.waitFor({state:'detached',timeout:6000})
  assert.equal(readFileSync(join(paths.data,'studio-onboarding-v1'),'utf8'),'done')
  const panel = page.locator('[data-shortcut-modal="settings"]')
  async function inspectVersion(theme) {
    await electron.evaluate(({Menu}) => {
      const item = Menu.getApplicationMenu().getMenuItemById('dsh-settings-open')
      item.click()
    })
    await panel.getByRole('button',{name:'通用设置',exact:true}).click({timeout:10000})
    const row = panel.locator('[data-studio-version]')
    await row.scrollIntoViewIfNeeded({timeout:5000})
    assert.equal(await row.innerText(), '当前版本：' + product.name + ' ' + product.version)
    assert.equal(await panel.getByText(/^当前版本：/).count(),1)
    assert.doesNotMatch(await panel.innerText(), /导入 DeepSeek 会话|上传 Session Log|帮助改进 DeepSeek 模型与产品/i)
    await capture(page,'version-' + theme)
    await page.keyboard.press('Escape')
    await panel.waitFor({state:'hidden',timeout:6000})
  }
  if (destination === 'skip-key') {
    await open.waitFor({timeout:10000})
    assert.equal(await panel.isVisible(),false)
    assert.equal(await page.locator('[data-studio-mark]').count(),2)
    await capture(page,'studio-light')
    await page.locator('[data-sidebar-toggle]').click()
    const opener = page.locator('[data-sidebar-opener]')
    await opener.waitFor({timeout:5000})
    await capture(page,'studio-collapsed')
    await opener.click({timeout:5000})
    await page.locator('[data-studio-name]').waitFor({timeout:5000})
    assert.equal(await page.locator('[data-studio-mark]').count(),2)
    await inspectVersion('light')
    await page.reload()
    await open.waitFor({timeout:25000})
    assert.equal(await welcome.count(),0)
  } else if (destination === 'connect-infra') {
    const item = page.locator('[data-plugin-item-detail="@eidolon-apps/dsh-infra"]')
    await item.getByText('Eidolon Infra 账号',{exact:true}).waitFor({timeout:10000})
    await item.getByText('未连接',{exact:true}).first().waitFor({timeout:10000})
    await item.locator('[data-eidolon-settings]').waitFor({timeout:10000})
    const automatic = item.getByRole('switch')
    assert.equal(await automatic.getAttribute('aria-checked'),'false')
    assert.ok(await automatic.isDisabled())
    assert.equal(await item.getByRole('button',{name:'登录',exact:true}).count(),1)
    assert.doesNotMatch(await item.innerText(), /共享模型|登录 DeepSeek/)
    await capture(page,'compute')
    // The page and the Agent's tool both change plugins through this service, so a refusal here covers both.
    const manage = (name,args) => page.evaluate(async ([method,args]) => {
      const response = await fetch('dsh-app://app/api/' + method, {method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({type:'client-request', rpcId:crypto.randomUUID(), method, payload:{args}})})
      const {result} = await response.json()
      if (!result.ok) throw new Error(method + ': ' + result.error.message)
      return result.value
    }, ['pluginManager/' + name,args])
    const entries = await manage('listPlugins',{})
    assert.ok(entries.some(entry => entry.readOnlyReason === undefined),'Every plugin is locked')
    const refused = {changed:false, application:'failed', error:{code:'management-required'}}
    for (const [id,enabled] of Object.entries({'eidolon-train':false, 'eidolon-playgrounds':false, 'llm-deepseek':true, 'session-log-deepseek':true, 'remote-config':true})) {
      const entry = entries.find(entry => entry.entryId === 'include:' + id)
      assert.equal(entry?.readOnlyReason,'management-required',id)
      assert.partialDeepStrictEqual(await manage('setPluginEnabled',{id:entry.entryId, enabled}),refused,id)
    }
    for (const name of ['@eidolon-apps/dsh-infra','@eidolon-apps/dsh-brand']) {
      assert.partialDeepStrictEqual(await manage('setBundleEnabled',{name, enabled:false}),refused,name)
    }
    await page.reload()
    await open.waitFor({timeout:25000})
  } else {
    await panel.waitFor({timeout:10000})
    assert.doesNotMatch(await panel.innerText(), /共享模型|登录 DeepSeek/)
    await panel.getByRole('button',{name:'添加模型提供商'}).waitFor({timeout:10000})
    await capture(page,'models')
    assert.doesNotMatch(await panel.innerText(),/deepseek-official|DeepSeek API|DEEPSEEK_API_KEY|登录 DeepSeek/)
    await panel.getByRole('button',{name:'添加模型提供商'}).click()
    const providers = panel.locator('select:has(option[value="deepseek"])')
    await providers.waitFor({timeout:5000})
    await capture(page,'catalog')
    const visible=await panel.innerText()
    for(const item of ['deepseek','openai','anthropic']) assert.ok(visible.includes(item),item)
    for (const [id,ref] of Object.entries({anthropic:'ANTHROPIC_AUTH_TOKEN', openai:'OPENAI_API_KEY', deepseek:'DEEPSEEK_API_KEY'})) {
      await providers.selectOption(id)
      assert.equal(await providers.inputValue(),id)
      const input=panel.locator('input[type="password"]').first()
      await input.waitFor({timeout:4000})
      assert.ok((await input.getAttribute('placeholder'))?.includes(ref),id)
      assert.doesNotMatch(await panel.innerText(),/deepseek-official|登录 DeepSeek/)
    }
    await capture(page,'deepseek')
    await page.keyboard.press('Escape')
    await panel.waitFor({state:'hidden',timeout:6000})
  }
  assert.doesNotMatch(await page.locator('body').innerText(), /登录 DeepSeek|共享模型|请先登录/)
  if (!await page.getByText('训练场',{exact:true}).first().isVisible()) await open.click({timeout:12000})
  await page.getByText('训练场',{exact:true}).first().waitFor({timeout:12000})
  await capture(page,'playground')
  await electron.evaluate(({nativeTheme,BrowserWindow})=>{
    nativeTheme.themeSource='dark'
    const main=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('dsh-app:'))
    main.setSize(960,720)
  })
  await page.emulateMedia({colorScheme:'dark'})
  await page.waitForFunction(()=>document.body.hasAttribute('data-ds-dark-theme') && innerWidth <= 960)
  await capture(page,'studio-narrow-dark')
  if (destination === 'skip-key') await inspectVersion('dark')
  assert.ok(!existsSync(wrong))
  assert.deepEqual(errors,[])
  assert.ok(!requests.has('download.deepseek.com') && !requests.has('harness.deepseek.com'))
  console.log('Verified Preview paths, welcome flow, brand slots, Playground, dark mode, narrow layout and manual update mode')
} finally {
  for (const [i,page] of electron.windows().entries()) {
    if (!page.isClosed()) await page.screenshot({path:join(scratch,'end-' + i + '.png'),scale:'css'}).catch(error=>console.warn(error.message))
  }
  await electron.close()
}
