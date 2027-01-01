/** Asks the user before the agent's shell starts compute or deletes something with the `eidolon` command. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-shell-env'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ComputePermission, InfraConnection } from './connection.ts'
import { computeDecision } from './approval.ts'
import { PROGRAM } from './cli.ts'
import { dictionaries, type InfraTextKey } from './locales.ts'

type GateReason = Extract<InfraTextKey, `gate.${string}`>

/** Commands that start compute, publish or delete. `eidolon_cli/main.py` refuses the same ones when nobody reviewed them. */
export const GUARDED: Readonly<Record<'gate.compute' | 'gate.delete', readonly string[]>> = {
  'gate.compute': [
    'run', 'deploy', 'serve', 'shell', 'python', 'endpoint create', 'server deploy', 'image build',
    'app rollback', 'app rollover', 'app promote', 'container exec',
  ],
  'gate.delete': [
    'volume delete', 'volume rm', 'secret delete', 'environment delete', 'dict delete', 'dict clear', 'queue delete', 'queue clear',
    'image names delete',
  ],
}
// Only the client's own help request starts nothing. A help flag after a file name belongs to the program, which then runs.
const HELP = String.raw`(?!\s+(?:--help|-h)\s*(?:$|[;&|)\n]|\d*>))`
const CALLS = Object.entries(GUARDED).flatMap(([text, commands]) => commands.map(command => ({
  command, text: text as GateReason,
  pattern: new RegExp(String.raw`\b${PROGRAM}(?:\.exe)?["']?\s+${command.replaceAll(' ', String.raw`\s+`)}(?![\w-])${HELP}`, 'u'),
})))

function guardedCalls(command: string) { return CALLS.filter(({ pattern }) => pattern.test(command)) }

/**
 * Find why a shell command needs the user's approval.
 * @param command - the command text the agent wants to run.
 * @returns the text key of the reason, or undefined when the command starts and deletes nothing.
 */
export function approvalReason(command: string): GateReason | undefined {
  const calls = guardedCalls(command)
  return (calls.find(call => call.text === 'gate.delete') ?? calls[0])?.text
}

// Only direct calls to the managed client may share its grant. Ambiguous or mixed requests keep their prompt.
function directCompute(command: string, path: string): boolean {
  const calls = command.split(/[;&|\n]/u).filter(part => /\beidolon(?:\.exe)?["']?\s+/u.test(part))
  return calls.length > 0 && calls.every(part => {
    const line = part.trimStart().replace(/^(?:[a-zA-Z_]\w*=[\w./:-]+\s+)*/u, '')
    return [path, '"' + path + '"', "'" + path + "'"].some(prefix =>
      line.startsWith(prefix) && /^\s+(?:run|python|shell|image\s+build)\b/u.test(line.slice(prefix.length))
      && !/\beidolon(?:\.exe)?["']?\s+/u.test(line.slice(prefix.length)))
  })
}

/**
 * Apply the owner's compute permission only to this Host's managed command.
 * @param ctx - the plugin's Context, which owns the listeners.
 * @param connection - shared account and current permission.
 */
export function registerGate(ctx: Context, connection: InfraConnection): void {
  type Review = { commands: string; site: string; login: string; auto?: ComputePermission }
  const reviews = new WeakMap<ToolExecution['token'], Review>()
  ctx.inject(['shellEnv'], scope => {
    scope.shellEnv.register({
      name: 'eidolon-infra',
      variables: {
        DSH_EIDOLON_COMMANDS: { description: 'The reviewed Eidolon Infra commands, separated by commas. The client refuses other compute and deletions.' },
        DSH_EIDOLON_SITE: { description: 'The SDK origin selected when this command was reviewed.' },
        DSH_EIDOLON_LOGIN: { description: 'Binds an automatic compute operation to the authorized login.' },
        DSH_EIDOLON_GRANT: { description: 'Binds this command to a single revocable compute permission.' },
      },
      resolve: exec => {
        const review = reviews.get(exec.token)
        if (!review) return {}
        return {
          DSH_EIDOLON_SITE: review.site,
          DSH_EIDOLON_COMMANDS: review.commands,
          ...review.auto && { DSH_EIDOLON_LOGIN: review.auto.loginKey, DSH_EIDOLON_GRANT: review.auto.binding },
        }
      },
    })
  })
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const decision = await next()
    const command = (exec.arguments as { readonly command?: unknown } | undefined)?.command
    if (typeof command !== 'string' || (decision.kind !== 'ask' && decision.kind !== 'allow')) return decision
    const text = approvalReason(command)
    if (!text) return decision
    const deployment = /\beidolon(?:\.exe)?["']?\s+(?:deploy|serve|endpoint|server|app)\b/u.test(command)
    const peer = 'invocation' in ctx ? ctx.invocation?.peer : undefined
    const local = exec.host === undefined && (!peer || (peer.principal.kind === 'owner' && !peer.signal.aborted))
    const auto = local && text === 'gate.compute' && directCompute(command, connection.cli.executable)
      && ctx.get('shellEnv') ? connection.permission() : undefined
    reviews.set(exec.token, { commands: guardedCalls(command).map(call => call.command).join(','), site: connection.site.url, login: connection.loginRevision, ...auto && { auto } })
    if (auto) return decision
    const reason = deployment && text === 'gate.compute' ? 'gate.publish' : text
    return computeDecision(decision, {
      reason: dictionaries.en[reason],
      displayReason: { en: dictionaries.en[reason], zh: dictionaries.zh[reason] },
    })
  })
  ctx.on('tools/execute', async (exec, next) => {
    const review = reviews.get(exec.token)
    if (!review) return next()
    if (review.login !== connection.loginRevision || review.site !== connection.site.url || (review.auto && review.auto.signal !== connection.permission()?.signal)) {
      throw new HarnessError('The Infra connection or permission changed. Request a new run.', 'INFRA_SITE_CONFLICT')
    }
    const release = connection.begin()
    try { return await next() } finally { release() }
  })
}
