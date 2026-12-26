/** Keeps the agent's other tools out of the plugin's folder, where the acceptance rows and their predictions are. */

import { homedir } from 'node:os'
import { resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'

const REASON = 'Refused: that folder belongs to the training plugin. It holds the acceptance rows, and a model that was improved after someone '
  + 'saw them can no longer be judged by them. train_status gives results and where the model is, train_errors gives wrong self-test rows.'

/**
 * Check whether a tool call names the folder.
 * @param args - the arguments of the call.
 * @param folder - the plugin's folder.
 * @returns true when the folder, or a path in it, appears in any argument, in full or with `~`.
 */
export function namesFolder(args: unknown, folder: string): boolean {
  const full = resolve(folder)
  const home = homedir() + sep
  const written = JSON.stringify(args ?? null)
  return [full, ...full.startsWith(home) ? [`~${sep}${full.slice(home.length)}`] : []].some(path => written.includes(JSON.stringify(path).slice(1, -1)))
}

/**
 * Refuse calls that name the folder. This guards against reading it by mistake, not against an agent that hides the path.
 * @param ctx - the plugin's Context, which owns the listener.
 * @param folder - the plugin's folder.
 */
export function keepFolder(ctx: Context, folder: string): void {
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const decision = await next()
    return decision.kind !== 'deny' && namesFolder(exec.arguments, folder) ? { kind: 'deny', reason: REASON } : decision
  })
}
