/** Exercise the signed Preview app with no inherited credentials. Each launch uses a fresh Preview profile. */
import { fixture } from './connect/fixture.mjs'
import { writeFileSync, mkdtempSync, readFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, basename } from 'node:path'
import { createRequire } from 'node:module'
import { strict as assert } from 'node:assert'
import { readProduct } from './product.mjs'
const work = process.argv[2]
const product = readProduct(join(work,'source'))
assert.equal(product.channel,'preview')
const appPath = process.argv[3] ?? readFileSync(join(work,'app-path'),'utf8').trim()
const binary = join(appPath,'Contents/MacOS',basename(appPath,'.app'))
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
  const page = await Promise.any([
    ...electron.windows().map(async w => {
      await w.waitForURL(url => url.protocol === 'dsh-app:' && !url.pathname.endsWith('/welcome.html'), {timeout:45000})
      return w
    }),
  ])
  await page.emulateMedia({colorScheme:'light'})
  const capture = (target,name) => target.screenshot({path:join(scratch,name+'.png'),scale:'css'})
  await page.locator('[data-studio-name]').waitFor({state:'attached',timeout:45000})
  assert.equal(await page.locator('[data-studio-mark]').count(),2)
  assert.equal(await page.locator('[data-studio-name]').first().textContent(),product.name)
  const open = page.getByRole('button',{name:'打开训练场'})
  await open.waitFor({state:'visible'})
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
  await capture(page,'studio-light')
  const welcome = electron.windows().find(w=>w.url().endsWith('/welcome.html'))
  assert.ok(welcome, 'Expected first-run window')
  if (welcome) {
    await welcome.getByText(product.slogan.zh).waitFor()
    await capture(welcome,'welcome')
    assert.doesNotMatch(await welcome.locator('body').innerText(), /DeepSeek|API Key/i)
    const destination=process.env.STUDIO_PROBE_ENTRY ?? 'connect-infra'
    await welcome.locator('#'+destination).click()
    if (!welcome.isClosed()) await welcome.waitForEvent('close',{timeout:10000})
    assert.equal(readFileSync(join(paths.data,'studio-onboarding-v1'),'utf8'),'done')
    if (destination === 'skip-key') assert.equal(await page.locator('[data-shortcut-modal="settings"]').isVisible(),false)
    if (destination !== 'skip-key') {
      const panel = page.locator('[data-shortcut-modal="settings"]')
      await panel.waitFor({timeout:10000})
      const section = destination === 'connect-infra' ? 'all' : 'models'
      await page.locator('[data-studio-connect="'+section+'"]').waitFor({timeout:9000})
      await page.getByText(/此预览版尚未配置/).first().waitFor({timeout:8000})
      await capture(page,section==='all'?'connections':'models')
      if(section==='all'){
        const lab=await fixture()
        try {
          mkdirSync(paths.infra,{recursive:true})
          writeFileSync(join(paths.infra,'studio-connect.json'),JSON.stringify(lab.config),{flag:'wx',mode:0o600})
          await electron.evaluate(({BrowserWindow})=>{
            const w=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('dsh-app://app/'))
            w.webContents.setWindowOpenHandler(({url})=>{
              globalThis.studioTestLink=url
              return {action:'deny'}
            })
          })
          await panel.getByRole('button',{name:'重新检查'}).click()
          const row=key=>panel.locator('[data-studio-resource="'+key+'"]')
          for(const key of ['models','compute']){
            await row(key).getByRole('button',{name:'连接',exact:true}).click({timeout:6500})
            await panel.getByText(/请在系统浏览器/).waitFor({timeout:6000})
            const link=await electron.evaluate(()=>globalThis.studioTestLink)
            assert.equal(await lab.approve(link,key),200)
            await row(key).getByText(/Studio Lab/).waitFor({timeout:7000})
          }
          await capture(page,'connected')
          await row('compute').getByRole('button',{name:'断开'}).click()
          await row('compute').getByRole('button',{name:'连接',exact:true}).waitFor()
          assert.equal(await row('models').getByText(/Studio Lab/).count(),1)
          await capture(page,'model-only')
          await page.keyboard.press('Escape')
          await panel.waitFor({state:'hidden',timeout:5000})
          const choose=page.getByText('请选择模型',{exact:true}).first()
          if(await choose.isVisible()) {
            await choose.click()
            await page.getByText('workspace-model',{exact:true}).first().click({timeout:5500})
          }
          const input=page.locator('[data-composer-input][contenteditable="true"]').first()
          await input.click({timeout:5000})
          await page.keyboard.insertText('Studio local connection check')
          await page.keyboard.press('Enter')
          await page.getByText('Studio loopback response',{exact:true}).first().waitFor({timeout:15000})
          await capture(page,'conversation')
          assert.ok(lab.counters.requests>0)
          await page.getByRole('button',{name:'设置',exact:true}).first().click({timeout:5000})
          await panel.getByText('模型',{exact:true}).first().click()
          await panel.locator('[data-studio-connect="models"]').getByText(/Studio Lab/).waitFor({timeout:7000})
          await panel.locator('[data-studio-connect="models"]').getByRole('button',{name:'断开'}).click()
          await panel.locator('[data-studio-connect="models"]').getByRole('button',{name:'连接',exact:true}).waitFor()
          assert.equal(lab.counters.revoked,2)
          assert.equal(lab.counters.modelsRead,1)
          console.log('Server observations',lab.counters)
        } finally { lab.close() }
        await page.locator('[data-studio-connect="models"]').waitFor({timeout:5000})
        await capture(page,'models')
      }
      assert.doesNotMatch(await panel.innerText(),/deepseek-official|DeepSeek API|DEEPSEEK_API_KEY|登录 DeepSeek/)
      await panel.getByRole('button',{name:'添加模型提供商'}).click()
      const providers = panel.locator('select:has(option[value="deepseek"])')
      await providers.waitFor({timeout:5000})
      await capture(page,'catalog')
      const visible=await panel.innerText()
      for(const item of ['deepseek','openai','anthropic']) assert.ok(visible.includes(item),item)
      assert.ok(visible.indexOf('anthropic') < visible.indexOf('deepseek') && visible.indexOf('deepseek') < visible.indexOf('openai'))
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
  }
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
