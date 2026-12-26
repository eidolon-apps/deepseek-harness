/** Check, sign-in, and sign-out of the Eidolon Infra account, as the operations `ctx.cliAccounts` runs. */

import z from 'zod'
import type { CliOperationControl } from '@deepseek-ai/dsh-cli-account/types'
import type { InfraAccountState, InfraCommand, InfraOperationKind, InfraPhase } from './types.ts'

const Status = z.discriminatedUnion('state', [
  z.object({ state: z.literal('signed-out'), rejected: z.boolean().optional() }),
  z.object({ state: z.literal('unreachable') }),
  z.object({
    state: z.literal('connected'), workspace: z.string(), user: z.string().optional(), expires_at: z.number().optional(),
  }),
])
const Link = z.object({ event: z.literal('link'), url: z.string(), code: z.string(), opened: z.boolean() })
const Complete = z.object({ event: z.literal('complete') })
const SignedOut = z.object({ state: z.literal('signed-out'), revoked: z.boolean() })

type Control = CliOperationControl<InfraAccountState, InfraPhase, InfraCommand>

/**
 * Carry out one account operation and publish the account it leaves.
 * @param kind - the requested operation.
 * @param control - phase changes, link offers, command runs, and account updates for this operation.
 * @param signal - aborts on cancellation and when the plugin unloads.
 * @returns after the operation finishes.
 * @throws when a command fails, prints something else than expected, or a completed sign-in leaves no account.
 */
export async function perform(kind: InfraOperationKind, control: Control, signal: AbortSignal): Promise<void> {
  switch (kind) {
    case 'check':
      await check(control, signal)
      return
    case 'sign-in': return signIn(control, signal)
    case 'sign-out': return signOut(control, signal)
  }
}

async function check(control: Control, signal: AbortSignal): Promise<InfraAccountState> {
  const result = await control.run('auth-status', ['auth', 'status'], signal)
  const status = Status.parse(JSON.parse(result.stdout))
  const account = accountOf(status)
  control.publish(account)
  return account
}

function accountOf(status: z.infer<typeof Status>): InfraAccountState {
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

async function signIn(control: Control, signal: AbortSignal): Promise<void> {
  control.stage('authorizing')
  let complete = false
  try {
    const login = await control.run('auth-login', ['auth', 'login'], signal, {
      awaitsUser: true,
      onLine: (stream, line) => {
        if (stream !== 'stdout' || !line.startsWith('{')) return
        const event: unknown = JSON.parse(line)
        const link = Link.safeParse(event)
        if (link.success) {
          control.publish({ state: 'authorizing', code: link.data.code })
          // Without a page to approve on, the operation would wait for the user until its deadline.
          if (!control.offer(link.data.url) && !link.data.opened) throw new Error('eidolon-infra: sign-in page refused')
        }
        complete ||= Complete.safeParse(event).success
      },
    })
    if (login.exitCode !== 0 || !complete) throw new Error('eidolon-infra: sign-in did not complete')
  } catch (error) {
    control.publish({ state: 'signed-out' })
    throw error
  }
  control.stage('checking')
  if ((await check(control, signal)).state !== 'connected') throw new Error('eidolon-infra: sign-in left no account')
}

async function signOut(control: Control, signal: AbortSignal): Promise<void> {
  control.stage('signing-out')
  const result = await control.run('auth-logout', ['auth', 'logout'], signal)
  if (result.exitCode !== 0) throw new Error('eidolon-infra: sign-out failed')
  const { revoked } = SignedOut.parse(JSON.parse(result.stdout))
  control.publish({ state: 'signed-out', ...revoked ? {} : { reason: 'not-revoked' } })
}
