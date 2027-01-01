/** Private Studio Connect service. Deployment supplies the HTTPS listener and two Infra web clients. */
import { createHash, randomBytes, sign } from 'node:crypto'
import { strict as assert } from 'node:assert'

const random = () => randomBytes(32).toString('base64url')
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('base64url')
const scopes = { models:'model_invoke', compute:'contributor' }

/** Create one private, in-memory authorization service for a single deployment.
 * @param {object} options - fixed public URL, trusted Infra and model origins, per-resource RSA signing clients.
 * @returns {Function} HTTP handler for the operator's TLS listener.
 */
export function broker({ origin, infra, models, clients }) {
  for (const url of [origin,infra,models]) {
    const u = new URL(url)
    assert.ok(u.origin === url && (u.protocol === 'https:' || u.protocol === 'http:' && u.hostname === '127.0.0.1'))
    assert.equal(u.protocol,new URL(origin).protocol)
  }
  assert.notEqual(clients.models.id, clients.compute.id)
  for (const client of [clients.models,clients.compute]) {
    assert.ok(client.id && client.kid && client.key.type === 'private' && client.key.asymmetricKeyType === 'rsa' && client.key.asymmetricKeyDetails.modulusLength >= 3072)
  }
  const records = new Map()
  const redirect = origin + '/connect/callback'
  const audience = infra + '/api/oauth/token'
  const cookie = origin.startsWith('https:') ? '__Host-studio-' : 'studio-'
  const attributes = '; Path=/; HttpOnly; SameSite=Lax' + (origin.startsWith('https:') ? '; Secure' : '')
  async function call(entry, method, params) {
    const client = clients[entry.resource]
    const now = Math.floor(Date.now()/1000)
    const claims = { iss:client.id, sub:client.id, aud:audience, iat:now, exp:now+60, jti:random() }
    const jwt = encode({alg:'RS256',kid:client.kid,typ:'JWT'}) + '.' + encode(claims)
    const body = new URLSearchParams({ ...params, client_id:client.id,
      client_assertion_type:'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion:jwt+'.'+sign('RSA-SHA256',Buffer.from(jwt),client.key).toString('base64url') })
    const result = await fetch(infra+'/api/oauth/'+method, { method:'POST', body, redirect:'error', signal:AbortSignal.timeout(10000) })
    if (!result.ok) throw new Error('Connect request rejected')
    if (method !== 'revoke') return result.json()
  }
  async function revoke(entry) {
    if (entry.refresh) await call(entry,'revoke',{token:entry.refresh})
  }
  async function exchange(entry, params) {
    const grant = await call(entry,'token',params)
    const { grant_id,user_id,user_name,workspace_id,workspace_name,environments,scope,access_token,model_base_url } = grant
    if (typeof grant.refresh_token !== 'string' || !grant.refresh_token) throw new Error('Missing grant')
    entry.refresh = grant.refresh_token
    const prior = entry.public
    if (!grant_id || !workspace_id || !user_id || scope !== scopes[entry.resource] || !environments?.length ||
      (prior && (prior.user_id !== user_id || prior.workspace_id !== workspace_id || prior.grant_id !== grant_id)) ||
      (entry.resource === 'models' && (!access_token || model_base_url !== models+'/v1')) ||
      (entry.resource === 'compute' && (access_token || environments.length !== 1))) {
      throw new Error('Unexpected authorization')
    }
    const end = Date.parse(grant.grant_expires_at)
    if (!Number.isFinite(end) || end <= Date.now()) throw new Error('Expired')
    entry.expires = Math.min(end, entry.deadline)
    entry.public = { state:'ready',expires:new Date(entry.expires).toISOString(),grant_id,user_id,user_name,workspace_id,workspace_name,environments,scope,
      ...entry.resource==='models' && {access_token,model_base_url} }
    entry.state='ready'
  }
  function sweep() {
    for (const [key,entry] of records) {
      if (entry.expires > Date.now()) continue
      records.delete(key)
      entry.cancelled=true
    }
  }
  const timer = setInterval(sweep,30000)
  timer.unref()
  async function handle(req,res) {
    const url = new URL(req.url,origin)
    const reply = (data,status=200) => {
      res.writeHead(status,{'Content-Type':'application/json'})
      res.end(JSON.stringify(data))
    }
    const message = (status,text) => {
      res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8'})
      res.end(text)
    }
    const fail = () => message(400,'This connection is unavailable. Return to Eidolon Studio and retry.')
    res.setHeader('cache-control','no-store')
    res.setHeader('referrer-policy','no-referrer')
    res.setHeader('content-security-policy',"default-src 'none'; frame-ancestors 'none'")
    res.setHeader('x-content-type-options','nosniff')
    try {
      sweep()
      if (url.origin !== origin || req.headers.host !== url.host) return fail()
      if (req.method==='GET') {
        if (url.pathname==='/connect/go') {
          const entry = [...records.values()].find(item=>item.state==='issued' && item.code===url.searchParams.get('code'))
          if (!entry) return fail()
          entry.state='waiting'
          entry.verifier=random()
          entry.csrf=random()
          entry.cookie=random()
          const query = new URLSearchParams({response_type:'code',client_id:clients[entry.resource].id,
            redirect_uri:redirect,state:entry.csrf,scope:scopes[entry.resource],
            code_challenge_method:'S256',code_challenge:digest(entry.verifier)})
          res.setHeader('set-cookie',cookie+entry.csrf+'='+entry.cookie+'; Max-Age=300'+attributes)
          res.writeHead(302,{location:infra+'/api/oauth/authorize?'+query})
          return res.end()
        }
        if (url.pathname!== '/connect/callback' || url.searchParams.getAll('state').length!==1) return fail()
        const entry = [...records.values()].find(item=>item.state==='waiting' && item.csrf===url.searchParams.get('state'))
        if (!entry || !req.headers.cookie?.split(/;\s*/).includes(cookie+entry.csrf+'='+entry.cookie)) return fail()
        res.setHeader('set-cookie',cookie+entry.csrf+'=; Max-Age=0'+attributes)
        entry.state='denied'
        if (url.searchParams.has('error') || !url.searchParams.get('code') || url.searchParams.getAll('code').length!==1)
          return message(200,'Access declined. Return to Eidolon Studio.')
        entry.state='exchanging'
        try {
          await exchange(entry,{grant_type:'authorization_code',code:url.searchParams.get('code'),redirect_uri:redirect,code_verifier:entry.verifier})
          if (entry.cancelled) throw new Error('Cancelled')
        } catch {
          entry.state='denied'
          await revoke(entry)
          return fail()
        } finally { delete entry.verifier; delete entry.cookie }
        return message(200,'Eidolon Studio 已连接。请返回应用。 You can return to Eidolon Studio.')
      }
      if (req.method!=='POST' || req.headers.origin || req.headers['content-type']!=='application/json') return fail()
      let text=''
      for await (const chunk of req) {
        text+=chunk
        if (text.length>2048) return fail()
      }
      const {resource,ticket}=JSON.parse(text)
      if (url.pathname==='/connect/start') {
        if (typeof resource!=='string' || !Object.hasOwn(scopes,resource) || records.size>=256) return fail()
        const ticket=random(), code=random()
        records.set(digest(ticket),{resource,code,state:'issued',expires:Date.now()+300000,deadline:Date.now()+8*3600000})
        return reply({ticket,code})
      }
      if (typeof ticket!=='string') return fail()
      const key=digest(ticket)
      const entry=records.get(key)
      if (!entry) return reply({state:'expired'})
      if (url.pathname==='/connect/cancel' || url.pathname==='/connect/revoke') {
        records.delete(key)
        entry.cancelled=true
        await revoke(entry)
        return reply({revoked:true})
      }
      if (url.pathname==='/connect/poll') {
        if (entry.state==='denied') { records.delete(key); return reply({state:'denied'}) }
        return reply(entry.public ?? {state:'pending'})
      }
      if (url.pathname==='/connect/access' && entry.state==='ready' && entry.resource==='models') {
        entry.refreshing ??= exchange(entry,{grant_type:'refresh_token',refresh_token:entry.refresh})
          .finally(()=>{delete entry.refreshing})
        await entry.refreshing
        if (entry.cancelled) return fail()
        return reply(entry.public)
      }
      return fail()
    } catch { return fail() }
  }
  handle.close=()=>{clearInterval(timer);records.clear()}
  return handle
}
