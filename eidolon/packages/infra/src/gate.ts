/** Asks the user before the agent's shell starts compute or deletes something with the `eidolon` command. */

import type { Context } from '@deepseek-ai/cordis'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'
import { PROGRAM } from './cli.ts'
import { dictionaries, type InfraTextKey } from './locales.ts'

const RULES: readonly { readonly commands: string; readonly text: Extract<InfraTextKey, `gate.${string}`> }[] = [
  {
    commands: String.raw`run|deploy|serve|shell|python|endpoint\s+create|server\s+deploy|image\s+build|app\s+(?:rollback|rollover)`,
    text: 'gate.compute',
  },
  {
    commands: String.raw`volume\s+(?:delete|rm)|(?:secret|environment)\s+delete|(?:dict|queue)\s+(?:delete|clear)`,
    text: 'gate.delete',
  },
]
// Asking for a command's help starts nothing.
const PATTERNS = RULES.map(({ commands, text }) => ({
  text, pattern: new RegExp(String.raw`\b${PROGRAM}(?:\.exe)?["']?\s+(?:${commands})\b(?![^;&|\n]*\s--help\b)`, 'u'),
}))

/**
 * Find why a shell command needs the user's approval.
 * @param command - the command text the agent wants to run.
 * @returns the text key of the reason, or undefined when the command starts and deletes nothing.
 */
export function approvalReason(command: string): (typeof RULES)[number]['text'] | undefined {
  return PATTERNS.find(({ pattern }) => pattern.test(command))?.text
}

/**
 * Ask before such a command runs. This guards against compute started by mistake, not against an agent that hides the
 * command in a script. Without anyone to answer, or with approvals turned off, DSH refuses the command.
 * @param ctx - the plugin's Context, which owns the listener.
 */
export function registerGate(ctx: Context): void {
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const decision = await next()
    const command = (exec.arguments as { readonly command?: unknown } | undefined)?.command
    if (decision.kind !== 'allow' || typeof command !== 'string') return decision
    const reason = approvalReason(command)
    if (reason === undefined) return decision
    return {
      kind: 'ask', reason: dictionaries.en[reason],
      displayReason: { en: dictionaries.en[reason], zh: dictionaries.zh[reason] },
    }
  })
}
