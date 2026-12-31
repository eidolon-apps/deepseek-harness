/** The Eidolon Infra account section the Plugins page shows for each view. */

import type { CliAccountText } from '@deepseek-ai/dsh-cli-account/types'
import type {
  ConnectorAccountButton, ConnectorAccountCopy, ConnectorAccountDisplay, ConnectorAccountOperation,
} from '@deepseek-ai/dsh-client-ui-connector-account/types'
import type { InfraTextKey } from './locales.ts'
import type { InfraOperationKind, InfraState } from './types.ts'

type Text = CliAccountText<InfraTextKey>

/** The npm package whose page carries the account section. */
export const INFRA_PACKAGE = '@eidolon-apps/dsh-infra'

const SIGN_IN = { kind: 'start', operation: 'sign-in' } as const

/**
 * List the operations the section's buttons start, with the notice each shows when it succeeds.
 * @param text - writes a key in every shipped language.
 * @returns the operations.
 */
export function operations(text: Text): readonly ConnectorAccountOperation<InfraOperationKind>[] {
  return [
    { kind: 'check' },
    { kind: 'sign-in', notice: text('notice.connected') },
    { kind: 'sign-out', notice: text('notice.signed-out') },
  ]
}

/**
 * Write the section's title and hint, and the prompt after the plugin is switched on while disconnected.
 * @param text - writes a key in every shipped language.
 * @returns the section's fixed text.
 */
export function copy(text: Text): ConnectorAccountCopy {
  return {
    title: text('section.title'),
    hint: text('hint'),
    activation: { title: text('activation.title'), body: text('activation.body'), connect: text('action.connect') },
  }
}

/**
 * The account section for one view.
 * @param view - the account, the operation in progress, and the last result.
 * @param text - writes a key in every shipped language.
 * @returns what the section shows.
 */
export function present(view: InfraState, text: Text): ConnectorAccountDisplay {
  const { account, operation, result } = view
  if (operation !== undefined) return presentOperation(view, operation, text)
  const failure = result?.outcome === 'failed' ? { failure: { text: text('failed') } } : {}
  const retry: ConnectorAccountButton = { label: text('action.retry'), command: { kind: 'start', operation: 'check' } }
  const unavailable = (detail: 'detail.failed' | 'detail.missing' | 'detail.unreachable'): ConnectorAccountDisplay => ({
    phase: 'unavailable', status: text('status.unavailable'), badge: text('badge.unavailable'),
    buttons: [retry], detail: text(detail), notes: [], ...failure,
  })
  switch (account.state) {
    case 'unchecked':
      return result?.outcome === 'failed'
        ? unavailable('detail.failed')
        : { phase: 'checking', status: text('status.checking'), buttons: [], notes: [] }
    case 'no-site':
      return {
        phase: 'unavailable', status: text('status.no-site'), badge: text('badge.disconnected'),
        buttons: [], detail: text('detail.no-site'), notes: [],
      }
    case 'not-installed': return unavailable('detail.missing')
    case 'unreachable': return unavailable('detail.unreachable')
    // Left behind only when the page closed before the sign-in operation could withdraw it.
    case 'authorizing':
    case 'signed-out': {
      const reason = account.state === 'signed-out' ? account.reason : undefined
      return {
        phase: 'disconnected', status: text('status.disconnected'), badge: text('badge.disconnected'),
        buttons: [{ label: text('action.signIn'), command: SIGN_IN, variant: 'primary' }], connect: SIGN_IN,
        detail: text(reason === undefined ? 'detail.signed-out' : `detail.${reason}`), notes: [], ...failure,
      }
    }
    case 'connected':
      return {
        phase: 'connected', status: text('status.connected'), badge: text('badge.connected'),
        buttons: [{ label: text('action.reconnect'), command: SIGN_IN }, {
          label: text('action.signOut'), command: { kind: 'start', operation: 'sign-out' },
          confirm: { title: text('signOut.title'), body: text('signOut.body'), label: text('action.signOut') },
        }],
        detail: account.user === undefined
          ? text('detail.connected', { workspace: account.workspace })
          : text('detail.connectedAs', { user: account.user, workspace: account.workspace }),
        notes: [], ...failure,
      }
  }
}

function presentOperation(view: InfraState, operation: NonNullable<InfraState['operation']>, text: Text): ConnectorAccountDisplay {
  const cancel: ConnectorAccountButton[] = operation.cancellable
    ? [{ label: text('action.cancel'), command: { kind: 'cancel' }, variant: 'ghost' }] : []
  if (operation.kind === 'check') {
    return {
      phase: 'checking', status: text(operation.phase === 'installing' ? 'step.installing' : 'status.checking'),
      buttons: cancel, notes: [],
    }
  }
  if (operation.phase === 'authorizing') {
    const open: ConnectorAccountButton[] = operation.authorizationUrl === undefined
      ? [] : [{ label: text('action.open'), command: { kind: 'open' }, variant: 'primary' }]
    return {
      phase: 'connecting', status: text('step.authorizing'), badge: text('badge.connecting'), buttons: [...open, ...cancel],
      detail: view.account.state === 'authorizing' ? text('detail.authorizing', { code: view.account.code }) : text('detail.waiting'),
      notes: [],
    }
  }
  return {
    phase: 'connecting', status: text(operation.kind === 'sign-out' ? 'step.signing-out' : 'step.connecting'),
    badge: text('badge.connecting'), buttons: cancel, notes: [],
  }
}
