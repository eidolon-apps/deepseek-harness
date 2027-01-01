/** Desktop Host owns both grants. Only connection status and the one-time browser link reach the UI. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const resources = ['models', 'compute']
const token = value => typeof value === 'string' && /^[A-Za-z0-9._~-]{10,4096}$/.test(value)
const label = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value)
const digest = value => createHash('sha256').update(value).digest('hex').slice(0,24)

/** Accept only pinned deployment origins. HTTP is restricted to a standalone loopback rehearsal.
 * @param {object} config - installation's non-secret connection settings.
 * @returns {object} immutable origin and model endpoint.
 */
export function deployment(config) {
  function origin(value) {
    const url = new URL(value)
    if (url.origin !== value || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))) throw new Error('Invalid Connect origin')
    return value
  }
  const service = origin(config.service)
  const models = origin(config.models)
  if (config.schema !== 1 || (service.startsWith('http:') !== models.startsWith('http:'))) throw new Error('Invalid Connect configuration')
  return Object.freeze({ service, models: models + '/v1' })
}

async function json(url, init, signal) {
  const response = await fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), redirect:'error', credentials:'omit' })
  if (!response.ok || !response.body) throw new Error('Unavailable')
  let total = 0
  const chunks = []
  for await (const chunk of response.body) {
    if ((total += chunk.length) > 1024 * 1024) throw new Error('Response too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

/** @param {object} options - operator configuration reader and host model registry.
 * @returns {object} owner-only actions and credentials for the registered model route.
 */
export function connections({ config, register }) {
  const active = new Map()
  const lifetime = new AbortController()
  let pending
  let busy = false
  const post = (site, method, body, signal) => json(site.service + '/connect/' + method, {
    method: 'POST', headers: { 'content-type':'application/json' }, body:JSON.stringify(body),
  }, signal)
  function forget(resource) {
    const grant = active.get(resource)
    active.delete(resource)
    grant?.remove?.()
  }
  function status(reason, link) {
    const result = { reason, link, waiting:pending?.resource }
    for (const resource of resources) {
      const g = active.get(resource)
      if (!g) continue
      if (g.end <= Date.now()) { forget(resource); result.reason='expired'; continue }
      result[resource] = { user:g.user, workspace:g.workspace, environments:g.environments, count:g.count }
    }
    return result
  }
  async function accept(state, raw, signal) {
    const { resource, site, ticket } = state
    if (raw.scope !== (resource === 'models' ? 'model_invoke' : 'contributor')
      || ![raw.user_id,raw.user_name,raw.workspace_id,raw.workspace_name,raw.grant_id].every(label)
      || !Array.isArray(raw.environments) || !raw.environments.length
      || !raw.environments.every(e => label(e.id) && label(e.name))) throw new Error('Invalid grant')
    const other = active.get(resource === 'compute' ? 'models' : 'compute')
    if (other && (other.site.service !== site.service || other.subject !== raw.user_id)) return 'different-user'
    const end = Date.parse(raw.expires)
    if (!Number.isFinite(end) || end <= Date.now()) return 'expired'
    const grant = { site, ticket, end, subject:raw.user_id, workspaceId:raw.workspace_id, id:raw.grant_id,
      user:raw.user_name, workspace:raw.workspace_name, environments:raw.environments.map(e => e.name), count:0 }
    if (resource === 'models') {
      if (!token(raw.access_token) || raw.model_base_url !== site.models) throw new Error('Unexpected model destination')
      const catalog = await json(site.models + '/models', { headers:{ authorization:'Bearer ' + raw.access_token } }, signal)
      if (!Array.isArray(catalog.data) || !catalog.data.length) return 'empty'
      const models = catalog.data.filter(m => m.supports_tools !== false).map(m => {
        if (!label(m.id)) throw new Error('Invalid model')
        return { id:m.id, name:m.id,
          ...Number.isSafeInteger(m.context_length) && m.context_length > 0 && { contextWindow:m.context_length },
          ...Number.isSafeInteger(m.max_output_tokens) && m.max_output_tokens > 0 && { maxTokens:m.max_output_tokens } }
      })
      if (!models.length) return 'empty'
      if (new Set(models.map(m => m.id)).size !== models.length) throw new Error('Duplicate model')
      signal.throwIfAborted()
      grant.count = models.length
      grant.route = 'eidolon-shared-' + digest(JSON.stringify([site.service, raw.user_id, raw.workspace_id, raw.grant_id]))
      grant.remove = register(grant.route, { displayName:'Eidolon · ' + grant.workspace,
        api:'openai-completions', baseURL:site.models, models })
    }
    active.set(resource, grant)
  }
  async function action(input, ownerSignal) {
    if (input.operation === 'read') {
      try { return status(config() ? undefined : 'setup') } catch { return status('invalid') }
    }
    const resource = input.resource
    if (!resources.includes(resource)) return status('invalid')
    if (busy) return status('busy')
    busy = true
    const signal = AbortSignal.any([ownerSignal,lifetime.signal])
    try {
      if (input.operation === 'disconnect') {
        const grant = active.get(resource)
        if (!grant) return status()
        forget(resource)
        try {
          const reply = await post(grant.site,'revoke',{ticket:grant.ticket},signal)
          if (!reply.revoked) return status('uncertain')
        } catch { return status('uncertain') }
        return status()
      }
      if (input.operation === 'start') {
        if (pending || active.has(resource)) return status('busy')
        const site = config()
        if (!site) return status('setup')
        const reply = await post(site,'start',{resource},signal)
        if (!token(reply.ticket) || !token(reply.code)) return status('invalid')
        pending = { resource, site, ticket:reply.ticket, until:Date.now()+300000 }
        return status(undefined, site.service + '/connect/go?code=' + encodeURIComponent(reply.code))
      }
      if (!pending || pending.resource !== resource) return status('expired')
      const current = pending
      if (input.operation === 'cancel' || Date.now() >= current.until) {
        pending = undefined
        await post(current.site,'cancel',{ticket:current.ticket},signal)
        return status(input.operation === 'cancel' ? undefined : 'expired')
      }
      if (input.operation !== 'poll') return status('invalid')
      const reply = await post(current.site,'poll',{ticket:current.ticket},signal)
      if (reply.state === 'pending') return status()
      pending = undefined
      if (reply.state !== 'ready') return status(reply.state === 'denied' ? 'denied' : 'expired')
      let reason
      try { reason = await accept(current,reply,signal) }
      catch { reason = 'invalid' }
      if (reason) {
        try { await post(current.site,'revoke',{ticket:current.ticket},signal) }
        catch { return status('uncertain') }
      }
      return status(reason)
    } catch { return status('unavailable') }
    finally { busy = false }
  }
  return {
    action,
    async credential(route, profile) {
      const g = active.get('models')
      if (!g || g.end <= Date.now() || route !== g.route || profile.baseURL !== g.site.models || profile.api !== 'openai-completions' || profile.headers) {
        throw new Error('Reconnect Eidolon Infra in Settings.')
      }
      const reply = await post(g.site,'access',{ticket:g.ticket},lifetime.signal)
      if (reply.state !== 'ready' || reply.model_base_url !== g.site.models || reply.user_id !== g.subject || reply.grant_id !== g.id
        || reply.workspace_id !== g.workspaceId || reply.scope !== 'model_invoke' || !token(reply.access_token) || active.get('models') !== g) {
        if (active.get('models') === g) forget('models')
        throw new Error('Eidolon Infra authorization expired.')
      }
      return reply.access_token
    },
    close() { lifetime.abort(); pending = undefined; for (const key of resources) forget(key) },
  }
}

/** @param {object} ctx - desktop host context with the pi-ai registry. */
export function installConnections(ctx) {
  const home = process.env.EIDOLON_HOME
  if (!home) return
  const config = () => {
    let text
    try { text = readFileSync(join(home,'studio-connect.json'),'utf8') }
    catch (error) { if (error.code === 'ENOENT') return; throw error }
    return deployment(JSON.parse(text))
  }
  ctx.effect(() => {
    const service = connections({ config, register:(key,profile) => ctx.piAiProviders.register(key,profile) })
    Object.defineProperty(globalThis,'studioModels',{value:service,configurable:true})
    return () => { delete globalThis.studioModels; service.close() }
  })
}
