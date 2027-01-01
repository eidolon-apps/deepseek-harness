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
