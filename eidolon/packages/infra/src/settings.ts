/** Only the Host owner can inspect or change the Infra connection and compute permission. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-connector-account'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from 'zod'
import type { InfraConnection } from './connection.ts'
import { INFRA_PACKAGE } from './presentation.ts'
import type { InfraSettings, SettingsResult, StudioAction, StudioConnections } from './shared/settings.ts'
import { parseServerUrl } from './site.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    eidolonSettings: EidolonSettings
  }
}

const probeResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), reason: z.enum(['invalid', 'tls', 'timeout', 'not-sdk', 'unavailable']) }),
])

/** Site edits enter the same cancellable sign-in flow as the existing account card. */
export class EidolonSettings extends TypertRemoteService {
  private readonly operations = new Set<Promise<SettingsResult>>()
  private readonly stop = new AbortController()

  constructor(ctx: Context, private readonly connection: InfraConnection) {
    super(ctx, 'eidolonSettings')
    ctx.effect(() => async () => {
      this.stop.abort()
      await Promise.allSettled(this.operations)
    })
  }

  private request(signal: AbortSignal): AbortSignal | undefined {
    const peer = this.ctx.invocation?.peer
    if (peer?.principal.kind !== 'owner') return
    const lifetime = AbortSignal.any([signal, peer.signal, this.stop.signal, this.connection.lifetime.signal])
    if (!lifetime.aborted) return lifetime
  }

  /** @param signal - subscription lifetime.
   * @returns owner-visible changes, ending on disconnect.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<InfraSettings> {
    const lifetime = this.request(signal)
    if (lifetime) yield* this.connection.watch(lifetime)
  }

  /** @param input - desktop grant action. @param signal - request lifetime.
   * @returns the owner's current resources and any pending browser challenge.
   */
  @Remote
  async studio(input: StudioAction, signal: AbortSignal): Promise<StudioConnections> {
    const lifetime = this.request(signal)
    const service = (globalThis as typeof globalThis & {
      studioModels?: { action(request: StudioAction, signal: AbortSignal): Promise<StudioConnections> }
    }).studioModels
    if (!lifetime || !service) return { reason: 'unavailable' }
    return service.action(input, lifetime)
  }

  /** @param input - candidate origin. @param signal - request lifetime.
   * @returns anonymous SDK health with a sanitized failure code.
   */
  @Remote
  async probe(input: { serverUrl: string }, signal: AbortSignal): Promise<SettingsResult> {
    const lifetime = this.request(signal)
    if (!lifetime) return { ok: false, reason: 'forbidden' }
    const { site, cli } = this.connection
    let url: string
    try { url = parseServerUrl(input.serverUrl).origin } catch (_invalidAddress) {
      return { ok: false, reason: 'invalid' }
    }
    if (site.locked && url !== site.url) return { ok: false, reason: 'locked' }
    if (!cli.installed()) return { ok: false, reason: 'unavailable' }
    const timeout = AbortSignal.timeout(30_000)
    const probe = cli.probe(url, AbortSignal.any([lifetime, timeout]))
      .then(output => probeResult.parse(JSON.parse(output)))
      .catch((): SettingsResult => ({ ok: false, reason: timeout.aborted ? 'timeout' : 'unavailable' }))
    this.operations.add(probe)
    try { return await probe } finally { this.operations.delete(probe) }
  }

  /** @param input - address and last seen configuration. @param signal - request lifetime.
   * @returns whether the Plugins page started the staged login.
   */
  @Remote
  async switchSite(input: { revision: string; serverUrl: string }, signal: AbortSignal): Promise<SettingsResult> {
    const lifetime = this.request(signal)
    if (!lifetime) return { ok: false, reason: 'forbidden' }
    if (this.connection.site.locked) return { ok: false, reason: 'locked' }
    const result = await this.probe(input, lifetime)
    if (!result.ok) return result
    lifetime.throwIfAborted()
    const staged = this.connection.stage(input.revision, parseServerUrl(input.serverUrl).origin)
    if (!staged.ok) return staged
    try {
      await this.ctx.connectorAccounts.start(INFRA_PACKAGE, 'sign-in')
      return { ok: true }
    } catch (_notStarted) {
      this.connection.unstage()
      return { ok: false, reason: 'busy' }
    }
  }

  /** @param input - explicit owner decision and the revision displayed. @param signal - request lifetime.
   * @returns whether the login-bound permission was saved.
   */
  @Remote
  async setAutoCompute(input: { revision: string; enabled: boolean }, signal: AbortSignal): Promise<SettingsResult> {
    const lifetime = this.request(signal)
    if (!lifetime) return { ok: false, reason: 'forbidden' }
    const write = this.connection.setAutoCompute(input.revision, input.enabled, lifetime)
    this.operations.add(write)
    try { return await write } finally { this.operations.delete(write) }
  }
}
