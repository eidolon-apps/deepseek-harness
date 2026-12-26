/** The Infra site the plugin connects to, and the settings file through which the `eidolon` command learns it. */

import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Plugin configuration. */
export interface Config {
  /** API address of the Eidolon Infra site, such as `https://api.example.com`. Without it the plugin connects to nothing. */
  serverUrl?: string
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
  if (url === undefined || !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    throw new Error(`eidolon-infra: serverUrl must be an https:// address, not ${JSON.stringify(serverUrl)}`)
  }
  return url
}

/**
 * The domain whose HTTPS sign-in links the page may show: the one the API and the console share.
 * @param server - the Infra address.
 * @returns the address's parent domain, or its own host when it has no subdomain.
 */
export function authorizationHost(server: URL): string {
  const labels = server.hostname.split('.')
  return labels.length > 2 ? labels.slice(1).join('.') : server.hostname
}

/**
 * Write the settings file the `eidolon` command reads, replacing it in one step.
 * @param home - folder of the command and its settings; created when missing, readable by the user only.
 * @param config - plugin configuration with an Infra address.
 * @throws when only one half of the tunnel is set.
 */
export function writeSite(home: string, config: Config & { serverUrl: string }): void {
  if ((config.tunnelDomain === undefined) !== (config.tunnelPort === undefined)) {
    throw new Error('eidolon-infra: tunnelDomain and tunnelPort must be set together')
  }
  const site = {
    server_url: config.serverUrl,
    ...config.consoleUrl === undefined ? {} : { console_url: config.consoleUrl },
    ...config.caFile === undefined ? {} : { ca_file: config.caFile },
    ...config.tunnelDomain === undefined ? {} : { tunnel_domain: config.tunnelDomain },
    ...config.tunnelPort === undefined ? {} : { tunnel_port: config.tunnelPort },
  }
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const file = join(home, 'site.json')
  writeFileSync(`${file}.${String(process.pid)}`, `${JSON.stringify(site, null, 2)}\n`, { mode: 0o600 })
  renameSync(`${file}.${String(process.pid)}`, file)
}
