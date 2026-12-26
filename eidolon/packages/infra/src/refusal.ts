/** Recognizes that the `eidolon` command the agent ran found no usable sign-in. */

import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { PROGRAM } from './cli.ts'

/** What the command prints last when the sign-in is missing or refused: `SIGN_IN` in `python/eidolon_cli/main.py`. */
export const SIGN_IN_MESSAGE = 'Sign in on the Eidolon Infra plugin page in DSH.'

/**
 * Tell whether a finished tool call is an `eidolon` command that asked for a sign-in.
 * @param input - the call's arguments; only a shell tool's have a `command`.
 * @param result - what the call returned to the model.
 * @returns true when the account should be checked again.
 */
export function reportsMissingSignIn(input: unknown, result: Pick<ToolExecutionResult, 'content'>): boolean {
  const command = (input as { readonly command?: unknown } | undefined)?.command
  return typeof command === 'string' && command.includes(PROGRAM)
    && result.content.some((block) => block.type === 'text' && block.text.includes(SIGN_IN_MESSAGE))
}
