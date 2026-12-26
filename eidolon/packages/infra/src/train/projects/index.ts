/** Local project storage. The containing Cordis group isolates both storage services and the SQLite provider. */
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { FileLockError, withFileLock } from '@deepseek-ai/dsh-atomic-write'
import * as Sqlite from '@deepseek-ai/dsh-storage-sqlite'
import type { PlaygroundProjectId } from '../../shared/training.ts'
import { ProjectStoreError } from './error.ts'
import { projectDomain } from './schema.ts'
import { ProjectStore } from './store.ts'

export { ProjectStoreError } from './error.ts'
export type { ProjectSnapshot, ProjectSummary, ProjectStore } from './store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    eidolonProjects: ProjectStore
  }
  interface Events {
    /** One published project or its membership changed.
     * @mode emit
     * @param projectId - the project to refresh after rechecking access.
     */
    'eidolon/projects-changed'(projectId: PlaygroundProjectId): void
  }
}

/** Cordis entry name. */
export const name = 'eidolon-projects'
/** The isolated hub exists before this plugin registers SQLite. */
export const inject = ['storage']
/** One path configures the SQLite backend and its writer lock. */
export interface Config extends Sqlite.Config {}
/** Use the native backend configuration and journal mode defaults. */
export const Config = Sqlite.Config

async function mount(ctx: Context, path: string): Promise<void> {
  if (ctx.storage.domain !== ctx.storageDomain || ctx.storage.backend.names().join() !== 'sqlite') {
    throw new ProjectStoreError('PROJECT_UNAVAILABLE')
  }
  const ready = Promise.withResolvers<ProjectStore>()
  const release = Promise.withResolvers<void>()
  const locked = withFileLock(path, async () => {
    const domain = await ctx.storageDomain.open(projectDomain)
    const store = new ProjectStore(domain)
    try {
      await verifyFile(path)
      ctx.on('domain/changed', change => {
        if (change.domain !== domain.name || change.table !== 'projects' || change.operation !== 'put') return
        const key = change.key as PlaygroundProjectId
        if (domain.table('projects').get(key) === change.value) ctx.emit('eidolon/projects-changed', key)
      })
      ready.resolve(store)
      await release.promise
    } finally { await store.close() }
  }, { waitMs: 0 })
  locked.catch(ready.reject)
  const store = await ready.promise
  ctx.effect(() => async () => {
    release.resolve()
    await locked
  }, 'eidolon-projects.close')
  ctx.provide('eidolonProjects', store)
}

async function verifyFile(path: string): Promise<void> {
  const info = await lstat(path)
  if (!info.isFile() || info.nlink !== 1 || await realpath(path) !== path) throw new ProjectStoreError('PROJECT_UNAVAILABLE')
}

/** Register native SQLite on the local hub and wait for the local domain facility.
 * @param ctx - isolated project group.
 * @param config - validated path and journal mode.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  if (!isAbsolute(config.path)) throw new ProjectStoreError('PROJECT_UNAVAILABLE')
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
      scope.logger.warn(new ProjectStoreError('PROJECT_UNAVAILABLE', { cause }))
    }
  })
}
