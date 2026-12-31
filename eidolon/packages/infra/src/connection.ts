/** One account, destination and revocable permission shared by CLI and training operations on this Host. */
import { randomUUID } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { accountOf, check, signIn, signOut, type Checked, type Control } from './account.ts'
import type { EidolonCli } from './cli.ts'
import type { InfraSettings, SettingsResult } from './shared/settings.ts'
import { authorizationHost, type SiteSelection } from './site.ts'
import type { InfraOperationKind } from './types.ts'

/** A login fingerprint cannot authorize work after its controller is aborted. */
export interface ComputePermission {
  readonly loginKey: string
  readonly binding: string
  readonly signal: AbortSignal
}

/** Host-local state. A browser cannot supply the subject of a grant. */
export class InfraConnection {
  readonly authorizationHosts: string[] = []
  readonly lifetime = new AbortController()
  private grant: AbortController | undefined
  private checked: Checked = { state: 'signed-out' }
  private revision = randomUUID()
  private login = randomUUID()
  private pending: string | undefined
  private changing = false
  private writing = false
  private checking = false
  private programs = 0
  private storageReady = false
  private readonly listeners = new Set<() => void>()

  constructor(readonly site: SiteSelection, readonly cli: EidolonCli, private readonly consoleUrl?: string) {
    this.trust(site.url)
  }

  private trust(url: string): void {
    this.authorizationHosts.length = 0
    if (!url) return
    const server = new URL(url)
    this.authorizationHosts.push(server.hostname, authorizationHost(server))
    if (this.consoleUrl) this.authorizationHosts.push(new URL(this.consoleUrl).hostname)
  }

  private changed(): void {
    this.revision = randomUUID()
    for (const wake of this.listeners) wake()
  }

  /** @param ready - whether the local Playground store is mounted. */
  storage(ready: boolean): void {
    this.storageReady = ready
    this.changed()
  }

  get loginRevision(): string { return this.login }

  private revoke(): void {
    this.grant?.abort()
    this.grant = undefined
  }

  dispose(): void {
    this.lifetime.abort()
    this.revoke()
  }

  private loginKey(): string | undefined {
    const account = this.checked
    if (account.state !== 'connected' || (account.expires_at !== undefined && account.expires_at <= Date.now() / 1000)) return
    return account.login_key
  }

  /** @returns the current signed-in authorization, or nothing during a change or after withdrawal. */
  permission(): ComputePermission | undefined {
    const loginKey = this.loginKey()
    if (this.changing || this.pending || this.writing || !loginKey || !this.grant || this.grant.signal.aborted
      || !this.site.grant || !this.site.allows(loginKey)) return
    return { loginKey, binding: this.site.grant, signal: this.grant.signal }
  }

  /** @returns an operation release handle. A site change may not interleave with a managed launch. */
  begin(): () => void {
    if (this.pending || this.changing || !this.site.matchesDisk() || this.lifetime.signal.aborted) {
      throw new HarnessError('Check the current Infra connection before running.', 'INFRA_SITE_CONFLICT')
    }
    this.programs++
    this.changed()
    return () => { this.programs--; this.changed() }
  }

  snapshot(): InfraSettings {
    const account = this.checked
    const connected = account.state === 'connected'
    const autoCompute = this.permission() !== undefined
    return {
      revision: this.revision, serverUrl: this.site.url, defaultServerUrl: this.site.defaultServerUrl,
      locked: this.site.locked, installed: this.cli.installed(), connected,
      busy: !!this.pending || this.changing || this.checking || this.writing || this.programs > 0,
      storageReady: this.storageReady, autoCompute,
      paused: !autoCompute && !!this.site.grant && (account.state === 'unreachable'
        || (connected && !!account.login_key && this.site.allows(account.login_key))),
      ...connected && { workspace: account.workspace },
      ...connected && account.user && { user: account.user },
      ...connected && account.environment && { environment: account.environment },
    }
  }

  /** @param signal - page or connection lifetime.
   * @returns coalesced changes without access to the CLI login file.
   */
  async *watch(signal: AbortSignal): AsyncIterable<InfraSettings> {
    let wake = Promise.withResolvers<void>()
    const notify = () => { wake.resolve() }
    this.listeners.add(notify)
    signal.addEventListener('abort', notify, { once: true })
    try {
      while (!signal.aborted) {
        yield this.snapshot()
        await wake.promise
        wake = Promise.withResolvers<void>()
      }
    } finally {
      signal.removeEventListener('abort', notify)
      this.listeners.delete(notify)
    }
  }

  /** @param revision - displayed state. @param enabled - owner's explicit choice. @param signal - request lifetime.
   * @returns whether the choice is durable for the login that was on screen.
   */
  async setAutoCompute(revision: string, enabled: boolean, signal: AbortSignal): Promise<SettingsResult> {
    if (revision !== this.revision) return { ok: false, reason: 'conflict' }
    if (this.changing || this.pending || this.writing || (enabled && (this.checking || this.programs > 0))) return { ok: false, reason: 'busy' }
    const key = this.loginKey()
    if (enabled && !key) return { ok: false, reason: 'signed-out' }
    this.writing = true
    this.revoke()
    try {
      await this.site.save(this.site.url, enabled && key ? key : undefined, signal)
      if (enabled && !this.lifetime.signal.aborted) this.grant = new AbortController()
      return { ok: true }
    } catch (error) {
      if (error instanceof HarnessError && error.code === 'INFRA_SITE_CONFLICT') return { ok: false, reason: 'conflict' }
      return { ok: false, reason: 'storage' }
    } finally {
      this.writing = false
      this.changed()
    }
  }

  /** @param revision - revision checked before the network probe. @param url - probed origin.
   * @returns whether the next account operation can use the staged destination.
   */
  stage(revision: string, url: string): SettingsResult {
    if (this.site.locked) return { ok: false, reason: 'locked' }
    if (this.revision !== revision || !this.site.matchesDisk()) return { ok: false, reason: 'conflict' }
    if (this.snapshot().busy) return { ok: false, reason: 'busy' }
    this.pending = url
    this.changed()
    return { ok: true }
  }

  unstage(): void {
    this.pending = undefined
    this.trust(this.site.url)
    this.changed()
  }

  /** @param kind - operation serialized by cliAccounts. @param control - account card and command runner.
   * @param signal - cancellation from the account card or plugin disposal.
   */
  async perform(kind: InfraOperationKind, control: Control, signal: AbortSignal): Promise<void> {
    if (this.writing || !this.site.matchesDisk()) {
      if (this.pending) this.unstage()
      throw new HarnessError('Check the active Infra configuration.', 'INFRA_SITE_CONFLICT')
    }
    const target = kind === 'sign-in' ? this.pending : undefined
    this.checking = kind === 'check'
    this.changing = !this.checking
    this.changed()
    try {
      if (kind === 'check') {
        const status = await check(control, signal)
        if (this.checked.state !== 'connected' || status.state !== 'connected'
          || this.checked.login_key !== status.login_key) {
          this.login = randomUUID()
          this.revoke()
        }
        this.checked = status
        if (!this.writing && status.state === 'connected' && status.login_key && this.site.allows(status.login_key)) {
          this.grant ??= new AbortController()
        }
      } else if (kind === 'sign-out') {
        this.login = randomUUID()
        this.revoke()
        if (this.site.grant) await this.site.save(this.site.url, undefined, signal)
        const account = await signOut(control, signal)
        this.checked = { state: 'signed-out' }
        control.publish(account)
        return
      } else {
        if (target) this.trust(target)
        const next = await signIn(control, signal, target)
        signal.throwIfAborted()
        this.login = randomUUID()
        this.revoke()
        if (target || this.site.grant) await this.site.save(target ?? this.site.url, undefined, signal)
        this.checked = next
      }
      control.publish(accountOf(this.checked))
    } catch (error) {
      if (kind !== 'sign-in') this.revoke()
      if (kind === 'check') {
        this.checked = { state: 'unreachable' }
        control.publish({ state: 'unchecked' })
      } else control.publish(accountOf(this.checked))
      throw error
    } finally {
      this.changing = this.checking = false
      this.unstage()
    }
  }
}
