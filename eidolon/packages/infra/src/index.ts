/**
 * Eidolon Infra plugin: installs the `eidolon` command, registers it and its account with `ctx.cliAccounts`, which
 * tells the model the command's absolute path and shows the account on the Plugins page, and lists the skill that
 * explains the command. The command is the Modal-compatible client fixed to one Eidolon Infra site; its settings and
 * sign-in live in a folder of their own. The agent's commands that start compute or delete something wait for the
 * user's approval. `ctx.eidolonInfra` runs programs of other plugins with the command's client and sign-in.
 * @module @eidolon-apps/dsh-infra
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-cli-account'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-subprocess'
import { perform } from './account.ts'
import { EidolonCli, PROGRAM } from './cli.ts'
import { registerGate } from './gate.ts'
import { reportsMissingSignIn } from './refusal.ts'
import { dictionaries, type InfraTextKey } from './locales.ts'
import { copy, INFRA_PACKAGE, operations, present } from './presentation.ts'
import { authorizationHost, parseServerUrl, writeSite, type Config as SiteConfig } from './site.ts'
import { InfraSkillProvider } from './skill.ts'
import { EidolonInfra } from './service.ts'
import type { InfraAccountState, InfraCommand, InfraOperationKind, InfraPhase } from './types.ts'

export type { EidolonInfra, ProgramOutcome } from './service.ts'

/** Plugin name. */
export const name = 'eidolon-infra'

/** Services the account and the skill register with, and the one that installs the command. */
export const inject = ['cliAccounts', 'skills', 'subprocess']

export type Config = SiteConfig

/** Validates {@link Config}. */
export const Config: z<Config> = z.object({
  serverUrl: z.string(),
  consoleUrl: z.string(),
  caFile: z.string(),
  tunnelDomain: z.string(),
  tunnelPort: z.natural().max(65535),
  python: z.string(),
  home: z.string(),
})

/**
 * Register the command with its account, its approval gate, and the skill, and start installing a missing command.
 * @param ctx - Context carrying the CLI account Service, the skill registry, and the subprocess runtime.
 * @param config - the Infra site and where to keep the command.
 * @throws when `serverUrl` is set but is not an HTTPS address, or only one half of the tunnel is set.
 */
export function apply(ctx: Context, config: Config): void {
  const home = config.home ?? dshHomePath('eidolon-infra')
  const { serverUrl } = config
  const server = serverUrl === undefined || serverUrl === '' ? undefined : parseServerUrl(serverUrl)
  if (server !== undefined) writeSite(home, { ...config, serverUrl: server.href.replace(/\/$/u, '') })
  const cli = new EidolonCli(home, config.python, ctx.subprocess, ctx.logger)
  const ready = (): boolean => server !== undefined && cli.installed()
  ctx.provide('eidolonInfra', new EidolonInfra(cli, ready, ctx.subprocess))
  registerGate(ctx)
  let skill: InfraSkillProvider
  ctx.skills.registerProvider((control) => {
    skill = new InfraSkillProvider(ready, control.invalidate)
    return skill
  })
  const account = ctx.cliAccounts.register<InfraAccountState, InfraOperationKind, InfraPhase, InfraCommand, InfraTextKey>({
    name,
    packageName: INFRA_PACKAGE,
    cli: { product: 'Eidolon Infra', program: PROGRAM, executable: cli.executable },
    prepare: {
      phase: 'installing',
      unprepared: { state: server === undefined ? 'no-site' : 'not-installed' },
      ready,
      run: async (signal) => {
        if (server === undefined) throw new Error('eidolon-infra: serverUrl is not set')
        await cli.install(signal)
        skill.relist()
      },
    },
    account: { state: 'unchecked' },
    check: 'check',
    cancellable: ['installing', 'authorizing'],
    authorizationHosts: server === undefined ? [] : [authorizationHost(server)],
    perform,
    dictionaries,
    operations,
    copy,
    present,
  })
  // Install without waiting for the Plugins page, so that the first conversation can already use the command.
  if (server !== undefined && !cli.installed()) account.refresh()
  // A sign-in can expire or be revoked elsewhere. The command then sends the user to the Plugins page, so that page
  // must stop showing the account as connected and offer the sign-in.
  ctx.on('tools/result', (exec, result) => {
    if (account.snapshot().account.state === 'connected' && reportsMissingSignIn(exec.arguments, result)) account.refresh()
  })
}
