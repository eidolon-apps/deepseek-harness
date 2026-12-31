/** The Infra site the plugin connects to, and the settings file through which the `eidolon` command learns it. */

import { mkdirSync, readFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { HarnessError } from '@deepseek-ai/dsh-error'
import z from 'zod'
import { join } from 'node:path'

/** Plugin configuration. */
export interface Config {
  /** API address of the Eidolon Infra site, such as `https://api.example.com`. Without it the plugin connects to nothing. */
  serverUrl?: string
  /** Restrict the Plugins page to the configured address. Development routing always pins its site. */
  lockServerUrl?: boolean
  /** Origin of the site's console as this computer's browser reaches it. Needed only when it differs from the site's own. */
  consoleUrl?: string
  /** Absolute path of the certificate authority of a site without a public certificate. */
  caFile?: string
  /** For a site reached through a local tunnel: port 443 of every host under this domain goes to {@link tunnelPort}. */
  tunnelDomain?: string
  /** The tunnel's port on this computer; set together with {@link tunnelDomain}. */
  tunnelPort?: number
  /** Absolute path of the Python that runs the `eidolon` command. Defaults to DSH's own, then the first suitable one on PATH. */
  python?: string
  /** Absolute folder for the command, its settings, and the sign-in. Defaults to `eidolon-infra` in the DSH home. */
  home?: string
}

/**
 * Check a configured Infra address.
 * @param serverUrl - the configured address.
 * @returns the parsed address.
 * @throws when it is not an HTTPS address, or an HTTP one on this computer.
 */
export function parseServerUrl(serverUrl: string): URL {
  const url = URL.canParse(serverUrl) ? new URL(serverUrl) : undefined
  const local = url !== undefined && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!url || !/^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?\/?$/iu.test(serverUrl)
    || !(url.protocol === 'https:' || (url.protocol === 'http:' && local)) || url.port === '0'
    || (!url.hostname.startsWith('[') && serverUrl.split('://')[1]?.split(/[:/]/u)[0]?.toLowerCase() !== url.hostname)
    || /(?:^|\.)modal\.(?:com|host|run)\.?$/iu.test(url.hostname)
    || (!url.hostname.startsWith('[') && (url.hostname.length > 253
      || url.hostname.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(label))))) {
    throw new HarnessError('Use an https:// Eidolon Infra SDK origin without a path or credentials.', 'INFRA_INVALID_SITE')
  }
  return url
}

/** @param server - target of the current login attempt.
 * @returns the expected console host for the CLI account link filter.
 */
export function authorizationHost(server: URL): string {
  return server.hostname.replace(/^api\./u, 'console.')
}

const stored = z.object({
  server_url: z.string(), default_server_url: z.string().optional(),
  auto_compute: z.string().regex(/^[0-9a-f]{32}:[0-9a-f]{64}$/u).optional(),
})

/** An address change and the removal of its previous grant publish in the same rename. */
export class SiteSelection {
  readonly defaultServerUrl: string
  readonly locked: boolean
  private readonly file: string
  private contents = ''
  private current: z.infer<typeof stored> = { server_url: '' }

  constructor(private readonly home: string, private readonly config: Config, private readonly profile: string) {
    this.file = join(home, 'site.json')
    this.defaultServerUrl = config.serverUrl ? parseServerUrl(config.serverUrl).origin : ''
    this.locked = !!(config.lockServerUrl || config.caFile || config.tunnelDomain || config.consoleUrl)
    if ((config.tunnelDomain === undefined) !== (config.tunnelPort === undefined)) {
      throw new HarnessError('Set tunnelDomain and tunnelPort together.', 'INFRA_INVALID_SITE')
    }
  }

  get url(): string { return this.current.server_url }
  get grant(): string | undefined { return this.current.auto_compute }

  /** Reuse a user selection only under the same deployment default. */
  async open(): Promise<void> {
    if (!this.defaultServerUrl) return
    mkdirSync(this.home, { recursive: true, mode: 0o700 })
    await withFileLock(this.file, async () => {
      let prior: z.infer<typeof stored> | undefined
      try {
        prior = stored.parse(JSON.parse(readFileSync(this.file, 'utf8')))
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new HarnessError('Check the saved Eidolon Infra site settings.', 'INFRA_INVALID_SITE', { cause })
        }
      }
      const reuse = !this.locked && prior?.default_server_url === this.defaultServerUrl
      const url = reuse && prior ? parseServerUrl(prior.server_url).origin : this.defaultServerUrl
      await this.publish(url, prior?.server_url === url ? prior.auto_compute : undefined)
    })
  }

  /** Other Hosts sharing this command must not use a stale site or grant. */
  matchesDisk(): boolean {
    if (!this.contents) return false
    try {
      return readFileSync(this.file, 'utf8') === this.contents
    } catch (_readFailed) {
      return false
    }
  }

  /** @param key - authenticated CLI login identifier, never the credential.
   * @returns whether this profile explicitly authorized this login.
   */
  allows(key: string): boolean {
    return !!this.grant && this.grant === this.binding(key, this.grant.slice(0, 32)) && this.matchesDisk()
  }

  private binding(key: string, nonce = randomBytes(16).toString('hex')) {
    return nonce + ':' + createHash('sha256').update(JSON.stringify([nonce, this.profile, this.url, key])).digest('hex')
  }

  /** @param url - checked SDK origin.
   * @param key - present only when granting compute for the current login.
   * @param signal - cancellation before commit.
   */
  async save(url: string, key: string | undefined, signal: AbortSignal): Promise<void> {
    await withFileLock(this.file, async () => {
      signal.throwIfAborted()
      if (!this.matchesDisk()) throw new HarnessError('Reload the Infra connection.', 'INFRA_SITE_CONFLICT')
      await this.publish(url, key && this.binding(key))
    }, { signal })
  }

  private async publish(url: string, grant: string | undefined) {
    const { consoleUrl, caFile, tunnelDomain, tunnelPort } = this.config
    const site = {
      server_url: url,
      ...url === this.defaultServerUrl ? {} : { default_server_url: this.defaultServerUrl },
      ...grant ? { auto_compute: grant } : {},
      console_url: consoleUrl, ca_file: caFile, tunnel_domain: tunnelDomain, tunnel_port: tunnelPort,
    }
    const contents = JSON.stringify(site, null, 2) + '\n'
    await writeFileAtomic(this.file, contents, { mode: 0o600 })
    this.contents = contents
    this.current = site
  }
}
