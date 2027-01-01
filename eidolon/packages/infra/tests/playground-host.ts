/** Small live DSH storage stack with a file-backed record database and a mutable Workspace registry. */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { type Context, Service } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import * as Playgrounds from '../src/train/playgrounds/index.ts'
import type { PlaygroundStore } from '../src/train/playgrounds/store.ts'
import { TrainingRecord } from '../src/train/record.ts'

/** Open one database and supply a registry whose owners and archive a test can change. */
export async function playgroundHost(ctx: Context, directory: string) {
  await ctx.plugin(Storage)
  await ctx.plugin(Domain, { backend: 'sqlite' })
  await ctx.plugin(Playgrounds, { path: join(directory, 'playgrounds.sqlite') })
  const workspaceId = brandString<WorkspaceId>('workspace-one')
  const other = brandString<WorkspaceId>('workspace-two')
  class Registry extends Service {
    readonly owners = new Map<SessionId, WorkspaceId>()
    readonly archivedSessionIds: SessionId[] = []
    list() { return [{ id: workspaceId }, { id: other }] }
    resolveBySession(sessionId: SessionId) {
      const id = this.owners.get(sessionId)
      return id ? {
        id, title: 'Workspace', sessionIds: [...this.owners].filter(([, workspace]) => workspace === id).map(([session]) => session),
      } : undefined
    }
  }
  const registry = new Registry(ctx, 'workspaceRegistry')
  return { workspaceId, other, registry, store: ctx.eidolonPlaygrounds }
}

/** Publish a first entry, so that the conversation has a record. */
export function seed(store: PlaygroundStore, workspaceId: WorkspaceId, sessionId: SessionId) {
  return store.publish({
    workspaceId, sessionId, operationId: randomUUID(), revision: 0, checkAccess: () => {},
    entries: [{ kind: 'goal', at: new Date().toISOString(), goal: 'Answer sooner' }],
  })
}

/** @returns a working copy of the record that publishes without a tool call. */
export function openRecord(store: PlaygroundStore, workspaceId: WorkspaceId, sessionId: SessionId, folder: string): TrainingRecord {
  const base = store.get(sessionId)
  let revision = base?.revision ?? 0
  return new TrainingRecord(folder, {
    sessionId, revision, entries: base?.entries ?? [],
    reopen: () => openRecord(store, workspaceId, sessionId, folder),
    checkDispatch(expected) {
      if (store.get(sessionId)?.revision !== expected) throw new Error('Revision changed')
    },
    async publish(entries) {
      const changes = { workspaceId, revision, sessionId, entries, operationId: randomUUID() }
      const published = await (entries.every(entry => entry.kind === 'end') ? store.publishReceipt(changes) : store.publish({ ...changes, checkAccess: () => {} }))
      ;({ revision } = published)
      return revision
    },
  })
}
