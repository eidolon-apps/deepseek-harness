/** Local record storage. The containing Cordis group isolates both storage services and the SQLite provider. */
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { FileLockError, withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { DomainError, type Domain, type DomainSpec } from '@deepseek-ai/dsh-storage-domain'
import * as Sqlite from '@deepseek-ai/dsh-storage-sqlite'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { BoardStore, layoutDomain, proposalDomain } from './board.ts'
import { PlaygroundStoreError } from './error.ts'
import { trainingDomain, trialDomain } from './schema.ts'
import { PlaygroundStore } from './store.ts'

export { PlaygroundStoreError } from './error.ts'
export type { TrainingSnapshot, PlaygroundStore } from './store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    eidolonPlaygrounds: PlaygroundStore
  }
  interface Events {
    /** One published record changed.
     * @mode emit
     * @param sessionId - the record to refresh after rechecking access.
     */
    'eidolon/training-changed'(sessionId: SessionId): void
  }
}

/** Cordis entry name. */
export const name = 'eidolon-playgrounds'
/** The isolated hub exists before this plugin registers SQLite. */
export const inject = ['storage']
/** One path configures the SQLite backend and its writer lock. */
export interface Config extends Sqlite.Config {}
/** Use the native backend configuration and journal mode defaults. */
export const Config = Sqlite.Config

async function openBoardDomain<S extends DomainSpec>(ctx: Context, spec: S): Promise<Domain<S> | undefined> {
  try {
    return await ctx.storageDomain.open(spec)
  } catch (error) {
    if (!(error instanceof DomainError) || error.code !== 'invalid-record') throw error
    // Preserve the damaged domain. Other valid domains remain available for reads.
    ctx.logger.warn('Cannot load ' + spec.name + '. Check the local record database before restoring this domain.')
    return undefined
  }
}

async function mount(ctx: Context, path: string): Promise<void> {
  if (ctx.storage.domain !== ctx.storageDomain || ctx.storage.backend.names().join() !== 'sqlite') {
    throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
  }
  const ready = Promise.withResolvers<PlaygroundStore>()
  const release = Promise.withResolvers<void>()
  const locked = withFileLock(path, async () => {
    const handles = new AsyncDisposableStack()
    let store: PlaygroundStore | undefined
    try {
      const domain = await ctx.storageDomain.open(trainingDomain)
      handles.defer(() => domain.close())
      const proposals = await openBoardDomain(ctx, proposalDomain)
      if (proposals) handles.defer(() => proposals.close())
      const layouts = await openBoardDomain(ctx, layoutDomain)
      if (layouts) handles.defer(() => layouts.close())
      const trials = await openBoardDomain(ctx, trialDomain)
      if (trials) handles.defer(() => trials.close())
      store = new PlaygroundStore(domain, new BoardStore(domain, proposals, layouts), handles, trials)
      await verifyFile(path)
      ctx.on('domain/changed', change => {
        if (change.domain === trials?.name && change.operation === 'put') ctx.emit('eidolon/training-changed', change.key as SessionId)
        if (change.domain !== domain.name || change.operation !== 'put') return
        const key = change.key as SessionId
        if (change.table === 'heads' && domain.table('heads').get(key) === change.value) ctx.emit('eidolon/training-changed', key)
      })
      ready.resolve(store)
      await release.promise
    } finally {
      if (store) await store.close()
      else await handles.disposeAsync()
    }
  }, { waitMs: 0 })
  locked.catch(ready.reject)
  const store = await ready.promise
  ctx.effect(() => async () => {
    release.resolve()
    await locked
  }, 'eidolon-playgrounds.close')
  ctx.provide('eidolonPlaygrounds', store)
}

async function verifyFile(path: string): Promise<void> {
  const info = await lstat(path)
  if (!info.isFile() || info.nlink !== 1 || await realpath(path) !== path) throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
}

/** Register native SQLite on the local hub and wait for the local domain facility.
 * @param ctx - isolated record group.
 * @param config - validated path and journal mode.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  if (!isAbsolute(config.path)) throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
  const parent = dirname(config.path)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const path = join(await realpath(parent), basename(config.path))
  try {
    await verifyFile(path)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
  }
  await ctx.plugin(Sqlite, { ...config, path })
  await ctx.inject(['storageDomain'], async scope => {
    try {
      await mount(scope, path)
    } catch (cause) {
      // Additional profiles can share this home. A second writer must not prevent unrelated Host services from starting.
      if (!(cause instanceof FileLockError)) throw cause
      scope.logger.warn(new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE', { cause }))
    }
  })
}
