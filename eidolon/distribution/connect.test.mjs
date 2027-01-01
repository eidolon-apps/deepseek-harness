/** Host and confidential OAuth client integration against isolated Infra endpoints. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fixture } from './connect/fixture.mjs'
import { connections, deployment } from '../brand/connect.js'
import { workbench } from './workbench.mjs'
import { once } from './overlay.mjs'

test('desktop entry, neutral provider ordering and resource mounts still match upstream',()=>{
  const read=path=>readFileSync(join(import.meta.dirname,'../..',path),'utf8')
  const applied={}
  workbench((key,...changes)=>{applied[key]=changes.reduce((body,pair)=>once(body,...pair),read(key))},read)
  const welcome=applied['apps/desktop/src/client/WelcomePage.tsx']
  assert.match(welcome,/connect-infra/)
  assert.doesNotMatch(welcome,/DeepSeek|saveApiKey|startSignIn/)
  assert.doesNotMatch(applied['packages/client/ui-model-selection/src/client/provider-order.ts'],/deepseek-(official|account)/i)
  assert.match(applied['eidolon/brand/cordis.patch.yml'],/id: llm-deepseek-account\n  disabled: true/)
  assert.throws(()=>workbench(()=>{},()=>''),/assert/i)
})
test('only pinned HTTPS deployments or isolated IPv4 loopback are accepted',()=>{
  const base={schema:1, service:'https://connect.example.org', models:'https://models.example.org'}
  assert.equal(deployment(base).models,base.models+'/v1')
  for(const service of ['http://example.org','file:///tmp/ignore','https://x@y','https://example.org/p','http://127.0.0.1:80']) {
    assert.throws(()=>deployment({...base,service}))
  }
})
test('Connect checks the browser, PKCE, signed exchange, independent grants, renewals and denial',async t=>{
  const lab=await fixture()
  let route
  const host=connections({config:()=>deployment(lab.config), register(id,profile){route={id,profile};return ()=>{route=undefined}}})
  t.after(()=>{host.close();lab.close()})
  const act=async(operation,resource='models')=>{
    const result=await host.action({operation,resource},new AbortController().signal)
    assert.doesNotMatch(JSON.stringify(result),/private-refresh|local-model-access|access_token|verifier|ticket/)
    return result
  }
  const grant=async(resource='models',mode)=>{
    const {link}=await act('start',resource)
    assert.equal((await act('poll',resource)).waiting,resource)
    await lab.approve(link,resource,mode)
    return act('poll',resource)
  }
  assert.equal((await grant('models','deny')).reason,'denied')
  assert.equal((await act('start')).waiting,'models')
  assert.equal((await act('start','compute')).reason,'busy')
  assert.equal((await act('cancel')).waiting,undefined)
  assert.equal((await act('poll')).reason,'expired')
  lab.reply('extra')
  assert.equal((await grant()).reason,'denied')
  lab.reply('empty')
  assert.equal((await grant()).reason,'empty')
  lab.reply('ok')
  assert.equal((await grant()).models.count,1)
  const {id,profile}=route
  assert.equal(profile.models[0].id,'workspace-model')
  assert.equal(await host.credential(id,profile),'local-model-access')
  await assert.rejects(host.credential(id,{...profile,baseURL:'https://other.invalid'}))
  assert.equal(lab.counters.refresh,1)
  lab.as('another-user')
  assert.equal((await grant('compute')).reason,'different-user')
  lab.as('preview-user')
  assert.equal((await grant('compute')).compute.workspace,'Studio Lab')
  assert.equal((await act('disconnect')).compute.workspace,'Studio Lab')
  assert.equal(route,undefined)
  await assert.rejects(host.credential(id,profile))
  assert.equal((await act('disconnect','compute')).compute,undefined)
  assert.equal(lab.counters.revoked,5)
})
