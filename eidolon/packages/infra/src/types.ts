/** Credential-free Eidolon Infra account and operation views the Plugins page presenter reads. */

import type { CliAccountView } from '@deepseek-ai/dsh-cli-account/types'

/** The signed-in account as `eidolon auth status` reports it. */
export interface InfraIdentity {
  readonly workspace: string
  readonly user?: string
  /** Seconds since the epoch. */
  readonly expiresAt?: number
}

/**
 * The account as the latest check observed it. `no-site` means the plugin has no Infra address; `not-installed` means
 * the installation of the `eidolon` command that a check started did not finish; `authorizing` lasts while the
 * sign-in page is open and carries the code the page asks for when it cannot reach this computer.
 */
export type InfraAccountState =
  | { readonly state: 'unchecked' | 'no-site' | 'not-installed' | 'unreachable' }
  | { readonly state: 'signed-out'; readonly reason?: 'rejected' | 'not-revoked' }
  | { readonly state: 'authorizing'; readonly code: string }
  | { readonly state: 'connected' } & InfraIdentity

/** The account operations the Plugins page starts. */
export type InfraOperationKind = 'check' | 'sign-in' | 'sign-out'

/** Steps of an operation, besides the Service's `checking` and `cancelling`. */
export type InfraPhase = 'installing' | 'authorizing' | 'signing-out'

/** The commands an operation runs; a failed operation reports its last one with that command's exit code. */
export type InfraCommand = 'auth-status' | 'auth-login' | 'auth-logout'

/** The complete view the presenter reads after each change. */
export type InfraState = CliAccountView<InfraAccountState, InfraOperationKind, InfraPhase, InfraCommand>
