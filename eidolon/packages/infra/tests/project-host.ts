/** Small live DSH storage stack for the API and native tool tests. */
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import * as Projects from '../src/train/projects/index.ts'

/** Open one file-backed database and supply a mutable registry for migration and archive tests. */
export async function projectHost(ctx: Context, directory: string) {
  await ctx.plugin(Storage)
  await ctx.plugin(Domain, { backend: 'sqlite' })
  await ctx.plugin(Projects, { path: join(directory, 'projects.sqlite') })
  const workspaceId = brandString<WorkspaceId>('workspace-one')
  const other = brandString<WorkspaceId>('workspace-two')
  const registry = {
    owners: new Map<SessionId, WorkspaceId>(),
    archivedSessionIds: [] as SessionId[],
    resolveBySession(sessionId: SessionId) {
      const id = this.owners.get(sessionId)
      return id ? { id, title: 'Workspace' } : undefined
    },
  }
  ctx.provide('workspaceRegistry', registry)
  return { workspaceId, other, registry, store: ctx.eidolonProjects }
}
