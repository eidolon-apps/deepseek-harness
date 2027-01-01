/** Loopback Infra fixture. No private key, account, prompt or job reaches another host. */
import { createServer } from 'node:http'
import { createHash, generateKeyPairSync, randomBytes, verify } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { broker } from '../../studio/connect/broker.mjs'

/** @returns {Promise<object>} isolated Infra and Studio service with browser approval helper. */
export async function fixture() {
  const counters = { models:0, compute:0, refresh:0, revoked:0, modelsRead:0, requests:0 }
  const clients = {}
  for (const id of ['models','compute']) {
    const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:3072})
    clients[id]={id:'app-'+id,kid:'key-'+id,key:privateKey,publicKey}
  }
  let handler
  let user='preview-user'
  let response='ok'
  const codes = new Map()
  const identities = new Set()
  const errors = []
  const server = createServer(async (req,res)=>{
    try {
      const url = new URL(req.url,origin)
      const send = data => {res.setHeader('content-type','application/json');res.end(JSON.stringify(data))}
      if (url.pathname.startsWith('/connect/')) return await handler(req,res)
      if (url.pathname==='/v1/chat/completions') {
        assert.equal(req.headers.authorization,'Bearer local-model-access')
        const parts=[]
        for await (const chunk of req) parts.push(chunk)
        const payload=JSON.parse(Buffer.concat(parts).toString())
        assert.equal(payload.model,'workspace-model')
        counters.requests++
        const message={role:'assistant',content:'Studio loopback response'}
        const base={id:'chatcmpl-test',model:payload.model,created:Math.floor(Date.now()/1000)}
        if (!payload.stream) return send({...base,object:'chat.completion',choices:[{index:0,message,finish_reason:'stop'}]})
        res.writeHead(200,{'content-type':'text/event-stream'})
        for (const part of [{delta:message,finish_reason:null},{delta:{},finish_reason:'stop'}]) {
          res.write('data: '+JSON.stringify({...base,object:'chat.completion.chunk',choices:[{index:0,...part}]})+'\n\n')
        }
        res.end('data: [DONE]\n\n')
        return
      }
      if (url.pathname==='/v1/models') {
        assert.equal(req.headers.authorization,'Bearer local-model-access')
        counters.modelsRead++
        return send({ data: response==='empty'?[]:[{id:'workspace-model',supports_tools:true,context_length:32768,max_output_tokens:2048}] })
      }
      assert.equal(req.method,'POST')
      const body = []
      for await(const chunk of req) body.push(chunk)
      const params = new URLSearchParams(Buffer.concat(body).toString())
      const resource = params.get('client_id').slice(4)
      const [meta,body64,sig] = params.get('client_assertion').split('.')
      assert.equal(JSON.parse(Buffer.from(meta,'base64url')).kid,clients[resource].kid)
      const claim=JSON.parse(Buffer.from(body64,'base64url'))
      assert.equal(claim.iss,clients[resource].id)
      assert.equal(claim.sub,claim.iss)
      assert.equal(claim.aud,origin+'/api/oauth/token')
      assert.equal(identities.has(claim.jti),false)
      identities.add(claim.jti)
      assert.equal(verify('RSA-SHA256',Buffer.from(meta+'.'+body64),clients[resource].publicKey,Buffer.from(sig,'base64url')),true)
      const secret = 'private-refresh-'+resource
      if (url.pathname==='/api/oauth/revoke') {
        assert.equal(params.get('token'),secret)
        counters.revoked++
        return send({})
      }
      assert.equal(url.pathname,'/api/oauth/token')
      if(params.get('grant_type')==='refresh_token') {
        assert.equal(params.get('refresh_token'),secret)
        counters.refresh++
      } else {
        const q=codes.get(params.get('code'))
        assert.ok(q)
        codes.delete(params.get('code'))
        assert.equal(q.get('client_id'),clients[resource].id)
        assert.equal(q.get('redirect_uri'),params.get('redirect_uri'))
        assert.equal(q.get('code_challenge'),createHash('sha256').update(params.get('code_verifier')).digest('base64url'))
        counters[resource]++
      }
      const models = resource==='models'
      send({refresh_token:secret, workspace_id:'workspace-1',workspace_name:'Studio Lab',grant_id:'grant-'+resource,
        scope:response==='extra'?'contributor model_invoke':models?'model_invoke':'contributor',
        user_id:user,user_name:'Preview',environments:[{id:'en-1',name:resource+'-testing'}],
        grant_expires_at:new Date(Date.now()+86400000).toISOString(),
        ...models && {access_token:'local-model-access',expires_in:3600,model_base_url:origin+'/v1'} })
    } catch(error) {errors.push(error);res.writeHead(400);res.end()}
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  handler=broker({origin,infra:origin,models:origin,clients})
  async function approve(link,resource,mode='approve') {
    assert.equal(new URL(link).origin,origin)
    const go=await fetch(link,{redirect:'manual'})
    assert.equal(go.status,302)
    const auth=new URL(go.headers.get('location'))
    const q=auth.searchParams
    assert.equal(auth.origin,origin)
    assert.equal(auth.pathname,'/api/oauth/authorize')
    assert.equal(q.get('scope'),resource==='models'?'model_invoke':'contributor')
    assert.equal(q.get('code_challenge_method'),'S256')
    assert.equal(q.get('redirect_uri'),origin+'/connect/callback')
    const callback=new URL(q.get('redirect_uri'))
    const code=randomBytes(16).toString('hex')
    codes.set(code,q)
    callback.searchParams.set('state',q.get('state'))
    callback.searchParams.set('code',code)
    if(mode==='deny') callback.searchParams.set('error','access_denied')
    const options={headers:{cookie:go.headers.get('set-cookie').split(';')[0]}}
    assert.equal((await fetch(callback)).status,400)
    const answer=await fetch(callback,options)
    assert.equal((await fetch(callback,options)).status,400)
    assert.equal((await fetch(link,{redirect:'manual'})).status,400)
    return answer.status
  }
  return {
    counters, approve, config:{schema:1,service:origin,models:origin},
    as(value){user=value}, reply(value){response=value},
    close(){handler.close();server.close();server.closeAllConnections();assert.deepEqual(errors,[])},
  }
}
