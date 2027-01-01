/** Connection and permission information visible only to the Host owner. */
export interface InfraSettings {
  readonly revision: string
  readonly serverUrl: string
  readonly defaultServerUrl: string
  readonly locked: boolean
  readonly installed: boolean
  readonly busy: boolean
  readonly connected: boolean
  readonly workspace?: string
  readonly user?: string
  readonly environment?: string
  readonly autoCompute: boolean
  readonly paused: boolean
  readonly storageReady: boolean
}

/** The client translates these outcomes without exposing command diagnostics. */
export type SettingsFailure = 'invalid' | 'tls' | 'timeout' | 'unavailable' | 'not-sdk' | 'busy' | 'locked'
  | 'conflict' | 'signed-out' | 'forbidden' | 'storage'

/** A successful switch request opens account authorization. Only a verified login changes the active address. */
export type SettingsResult = { ok: true } | { ok: false; reason: SettingsFailure }

/** Owner actions on a delegated Infra grant. The broker session stays on the desktop Host. */
export interface StudioAction {
  operation: 'read' | 'start' | 'poll' | 'cancel' | 'disconnect'
  resource: 'models' | 'compute'
}

/** No service credentials enter the renderer. */
export interface StudioGrant {
  user: string
  workspace: string
  environments: string[]
  count: number
}

/** A one-time browser destination appears only in the response to an explicit start. */
export interface StudioConnections {
  reason?: 'setup' | 'invalid' | 'busy' | 'different-user' | 'unavailable' | 'expired' | 'denied' | 'empty' | 'uncertain'
  link?: string
  waiting?: 'models' | 'compute'
  models?: StudioGrant
  compute?: StudioGrant
}
