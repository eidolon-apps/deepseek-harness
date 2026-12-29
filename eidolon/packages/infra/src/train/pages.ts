/** Signed-in model pages and bounded bearer invitations. No page can create or replace a deployment. */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { z } from 'zod'
import { isTrialInput, modelPage } from '../shared/learning.ts'
import { callPublished } from './delivery.ts'
import { TrainingRecord } from './record.ts'
import { trialPage } from './trial-page.ts'

type Target = { session: SessionId; run: string; name: string }
type Grant = { target: Target; token: Buffer; remaining: number; until: number }
const one = z.strictObject({ action: z.literal('predict'), input: z.string().refine(isTrialInput) })
const action = z.union([one, z.strictObject({ action: z.literal('invite') }), z.strictObject({ action: z.literal('revoke') })])
const guest = '/eidolon/try'
const maxBody = 4096
const nonce = () => randomBytes(32).toString('base64url')

function target(path: string): Target | undefined {
  const [, , , id, run, name] = path.split('/')
  if (!id || id.length > 256 || !run || !/^run-[1-9]\d*$/u.test(run) || !name || !/^eidolon-student-[a-f0-9]{32}$/u.test(name)) return
  const session = brandString<SessionId>(decodeURIComponent(id))
  if (path === modelPage(session, run, name)) return { session, run, name }
}

function load(ctx: Context, { session, run, name }: Target) {
  const snapshot = ctx.eidolonPlaygrounds.get(session)
  const registry = ctx.workspaceRegistry
  if (!snapshot || registry.archivedSessionIds.includes(session)
    || (registry.resolveBySession(session)?.id ?? null) !== snapshot.workspaceId) return
  const deny = (): never => { throw new Error('Read only') }
  const record = new TrainingRecord(undefined, { ...snapshot, publish: deny, reopen: deny })
  const entry = record.delivery(run)
  if (entry?.name !== name || entry.state !== 'ready' || !entry.app) return
  return { record, entry, run: record.run(run) }
}

async function read(req: IncomingMessage) {
  const size = Number(req.headers['content-length'])
  const origin = req.headers.origin
  if (!origin || !['http://', 'https://'].some(prefix => prefix + req.headers.host === origin)
    || req.headers['content-type'] !== 'application/json' || req.headers['x-eidolon'] !== 'trial'
    || !Number.isInteger(size) || size < 1 || size > maxBody) return
  const chunks: Buffer[] = []
  let received = 0
  req.setTimeout(10_000, () => req.destroy())
  for await (const chunk of req) {
    received += chunk.length
    if (received > size) return
    chunks.push(chunk)
  }
  req.setTimeout(0)
  return action.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

/** @param ctx - Host lifetime.
 * @param service - existing training environment, private orders and identity reader.
 */
export function registerPages(ctx: Context, service: Parameters<typeof callPublished>[0]): void {
  const grants = new Map<string, Grant>()
  const active = new Set<string>()
  const lifetime = new AbortController()
  ctx.effect(() => () => { lifetime.abort(); grants.clear() })
  async function serve(req: IncomingMessage, res: ServerResponse, owner: boolean) {
    const key = nonce()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${key}'; style-src 'nonce-${key}'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'`)
    const fail = (status = 403) => { res.writeHead(status); res.end() }
    const reply = (payload: object) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(payload))
    }
    try {
      const url = req.url ?? ''
      const visitor = url === guest
      const selected = visitor || !owner ? undefined : target(url)
      if (!visitor && !selected) return fail()
      if (req.method === 'GET') {
        const current = selected && load(ctx, selected)
        const html = trialPage(key, visitor, current?.run.version, /^zh/iu.test(req.headers['accept-language'] ?? 'zh'))
        res.writeHead(current || visitor ? 200 : 410, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(html)
        return
      }
      if (req.method !== 'POST') return fail(405)
      const body = await read(req)
      if (!body || lifetime.signal.aborted) return fail()
      for (const [name, row] of grants) if (row.until <= Date.now() || (!row.remaining && !active.has(name))) grants.delete(name)
      const secret = Buffer.from(String(req.headers['x-trial-key'] ?? ''))
      const grant = visitor && secret.length === 43 ? [...grants.values()].find(row => timingSafeEqual(row.token, secret)) : undefined
      const ref = selected ?? grant?.target
      if (!ref || (visitor && (!grant?.remaining || body.action !== 'predict'))) return fail()
      const loaded = load(ctx, ref)
      if (!loaded) return fail(410)
      const { name } = ref
      if (body.action === 'revoke') {
        grants.delete(name)
        return reply({ revoked: true })
      }
      if (body.action === 'invite') {
        const token = nonce()
        grants.set(name, { token: Buffer.from(token), target: ref, remaining: 3, until: Date.now() + 15 * 60_000 })
        return reply({ link: guest + '#' + token })
      }
      if (active.has(name)) return fail(429)
      active.add(name)
      if (grant) grant.remaining--
      try {
        const closed = new AbortController()
        res.once('close', () => closed.abort())
        const signal = AbortSignal.any([lifetime.signal, closed.signal, AbortSignal.timeout((loaded.run.minutes * 60 + 360) * 1000)])
        const output = await callPublished(service, loaded.record, loaded.run, body.input, signal)
        if (signal.aborted || load(ctx, ref)?.entry.app !== loaded.entry.app
          || (grant && (grant.until <= Date.now() || grants.get(name) !== grant))) return fail(410)
        reply({ output, remaining: grant?.remaining, version: loaded.run.version })
      } finally { active.delete(name) }
    } catch (_error) {
      // Do not expose service logs, account details or the original order.
      if (!res.headersSent) fail(400)
    }
  }
  ctx.effect(() => ctx.webServer.register({ path: '/eidolon/models', kind: 'prefix', auth: 'required',
    handler: (req, res, peer) => serve(req, res, peer?.principal.kind === 'owner') }))
  ctx.effect(() => ctx.webServer.register({ path: guest, kind: 'exact', auth: 'anonymous',
    handler: (req, res) => serve(req, res, false) }))
}
