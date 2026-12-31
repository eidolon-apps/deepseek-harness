/** Account operations keep private login identifiers out of the Plugins page and the conversation. */

import z from 'zod'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { CliOperationControl } from '@deepseek-ai/dsh-cli-account/types'
import type { InfraAccountState, InfraCommand, InfraPhase } from './types.ts'

const Connected = z.object({
  state: z.literal('connected'), workspace: z.string(), user: z.string().optional(), expires_at: z.number().optional(),
  environment: z.string().optional(), login_key: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
})
const Status = z.discriminatedUnion('state', [
  z.object({ state: z.literal('signed-out'), rejected: z.boolean().optional() }),
  z.object({ state: z.literal('unreachable') }), Connected,
])
const Link = z.object({ event: z.literal('link'), url: z.string(), code: z.string(), opened: z.boolean() })
const Complete = z.object({ event: z.literal('complete') })
const SignedOut = z.object({ state: z.literal('signed-out'), revoked: z.boolean() })

export type Control = CliOperationControl<InfraAccountState, InfraPhase, InfraCommand>
export type Checked = z.infer<typeof Status>

/** @param status - verified CLI result.
 * @returns the credential-free account card.
 */
export function accountOf(status: Checked): InfraAccountState {
  switch (status.state) {
    case 'signed-out': return { state: 'signed-out', ...status.rejected === true ? { reason: 'rejected' } : {} }
    case 'unreachable': return { state: 'unreachable' }
    case 'connected':
      return {
        state: 'connected', workspace: status.workspace,
        ...status.user === undefined ? {} : { user: status.user },
        ...status.expires_at === undefined ? {} : { expiresAt: status.expires_at },
      }
  }
}

/** @param control - current account operation.
 * @param signal - operation lifetime.
 * @returns authenticated account, disconnection or transport failure.
 */
export async function check(control: Control, signal: AbortSignal): Promise<Checked> {
  const result = await control.run('auth-status', ['auth', 'status', '--host'], signal)
  return Status.parse(JSON.parse(result.stdout))
}

/** @param control - current account operation.
 * @param signal - operation lifetime.
 * @param target - staged SDK origin. The command keeps the active site in service until verification.
 * @returns the connected account before publishing the selected origin.
 */
export async function signIn(control: Control, signal: AbortSignal, target?: string) {
  control.stage('authorizing')
  let complete = false
  let verified: z.infer<typeof Connected> | undefined
  const args = ['auth', 'login', '--host', ...target ? ['--server-url', target] : []]
  const login = await control.run('auth-login', args, signal, {
    awaitsUser: true,
    onLine: (stream, line) => {
      if (stream !== 'stdout' || !line.startsWith('{')) return
      const event: unknown = JSON.parse(line)
      const link = Link.safeParse(event)
      if (link.success) {
        control.publish({ state: 'authorizing', code: link.data.code })
        if (!control.offer(link.data.url) && !link.data.opened) {
          throw new HarnessError('The site refused the sign-in page.', 'INFRA_LOGIN_LINK')
        }
      }
      if (Complete.safeParse(event).success) {
        complete = true
        verified = Connected.safeParse(event).data
      }
    },
  })
  if (login.exitCode !== 0 || !complete) throw new HarnessError('Sign-in did not complete.', 'INFRA_LOGIN_FAILED')
  control.stage('checking')
  const account = verified ?? (target ? undefined : await check(control, signal))
  if (account?.state !== 'connected') throw new HarnessError('Check the new login.', 'INFRA_LOGIN_FAILED')
  return account
}

/** @param control - current account operation.
 * @param signal - operation lifetime.
 * @returns local disconnection and whether revocation succeeded.
 */
export async function signOut(control: Control, signal: AbortSignal): Promise<InfraAccountState> {
  control.stage('signing-out')
  const result = await control.run('auth-logout', ['auth', 'logout'], signal)
  if (result.exitCode !== 0) throw new HarnessError('Sign-out failed.', 'INFRA_LOGOUT_FAILED')
  const { revoked } = SignedOut.parse(JSON.parse(result.stdout))
  return { state: 'signed-out', ...revoked ? {} : { reason: 'not-revoked' } }
}
