/** Asks the user before the agent's shell starts compute or deletes something with the `eidolon` command. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-shell-env'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import { PROGRAM } from './cli.ts'
import { dictionaries, type InfraTextKey } from './locales.ts'

const RULES: readonly { readonly commands: string; readonly text: Extract<InfraTextKey, `gate.${string}`> }[] = [
  {
    commands: 'run',
    text: 'gate.compute',
  },
  {
    commands: String.raw`deploy|serve|shell|python|endpoint\s+create|server\s+deploy|image\s+build|app\s+(?:rollback|rollover)`,
    text: 'gate.compute',
  },
  {
    commands: String.raw`volume\s+(?:delete|rm)|(?:secret|environment)\s+delete|(?:dict|queue)\s+(?:delete|clear)`,
    text: 'gate.delete',
  },
]
// Asking for a command's help starts nothing.
const PATTERNS = RULES.map(({ commands, text }) => ({
  commands, text, pattern: new RegExp(String.raw`\b${PROGRAM}(?:\.exe)?["']?\s+(?:${commands})\b(?![^;&|\n]*\s(?:--help|-h)\b)`, 'u'),
}))

function matchingRule(command: string) {
  return PATTERNS.find(({ pattern }) => pattern.test(command))
}

/**
 * Find why a shell command needs the user's approval.
 * @param command - the command text the agent wants to run.
 * @returns the text key of the reason, or undefined when the command starts and deletes nothing.
 */
export function approvalReason(command: string): (typeof RULES)[number]['text'] | undefined {
  return matchingRule(command)?.text
}

/**
 * Ask before starting compute or deleting resources. The bundled client also checks indirect run commands.
 * Shell environment checks prevent mistakes and cannot contain deliberate tampering.
 * @param ctx - the plugin's Context, which owns the listener.
 */
export function registerGate(ctx: Context): void {
  // Only dispatched calls collect shell variables. A wrapper that hides the command never went through this check.
  const directRuns = new WeakSet<ToolExecution>()
  ctx.inject(['shellEnv'], scope => {
    scope.shellEnv.register({
      name: 'eidolon-infra',
      variables: { DSH_EIDOLON_RUN: { description: 'The shell command included an Eidolon Infra run submitted for review.' } },
      resolve: exec => directRuns.has(exec) ? { DSH_EIDOLON_RUN: '1' } : {},
    })
  })
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const decision = await next()
    const command = (exec.arguments as { readonly command?: unknown } | undefined)?.command
    if (typeof command !== 'string') return decision
    const rule = matchingRule(command)
    if (rule === undefined) return decision
    if (rule.commands === 'run' && (decision.kind === 'allow' || decision.kind === 'ask')) directRuns.add(exec)
    if (decision.kind !== 'allow') return decision
    const reason = rule.text
    return {
      kind: 'ask', reason: dictionaries.en[reason],
      displayReason: { en: dictionaries.en[reason], zh: dictionaries.zh[reason] },
    }
  })
}
