/** Transfer decisions only. Original C1 site orders and results remain bound to their directory. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { LegacyPreview } from '../shared/training.ts'
import { Project, type Entry } from './record.ts'
import { ProjectStoreError, type ProjectStore } from './projects/index.ts'
import { localDirectory } from './session-directory.ts'

type Ready = Extract<LegacyPreview, { state: 'ready' }>

/** @param ctx - Host of the authorized Session. @param sessionId - current Session.
 * @param workspaceId - active Workspace. @param store - Host project directory.
 * @param maxViewBytes - native local record limit. @param signal - invocation lifetime.
 * @returns a private import candidate and an owner-safe inventory, or an absent source.
 */
export async function inspectLegacy(
  ctx: Context, sessionId: SessionId, workspaceId: WorkspaceId, store: ProjectStore, maxViewBytes: number, signal: AbortSignal,
) {
  const sourceFolder = await localDirectory(ctx, sessionId, signal)
  if (!sourceFolder) throw new ProjectStoreError('PROJECT_UNAVAILABLE')
  const read = () => Project.read(sourceFolder.folder, { localOnly: true, maxViewBytes })
  const project = read()
  if (!project) return
  const { source, entries } = project.legacyRecord()
  const work = project.work
  const dependent = new Set<string>()
  const prerequisites = new Map<string, readonly string[]>()
  const completed = new Set<string>()
  const decisions: Entry[] = []
  for (const item of entries) {
    switch (item.kind) {
      case 'brief': case 'baseline': decisions.push(item); break
      case 'plan':
        for (const changed of item.items) {
          prerequisites.set(changed.id, changed.dependsOn)
          completed.delete(changed.id)
        }
        decisions.push(item)
        break
      case 'standard':
        if (prerequisites.get(item.id)?.some(id => !completed.has(id))) {
          dependent.add(item.id + '@' + String(item.version))
        } else {
          completed.add(item.id)
          decisions.push(item)
        }
        break
      case 'report': case 'report-end': case 'run': case 'submitted': case 'end': break
      default: throw new ProjectStoreError('PROJECT_DAMAGED')
    }
  }
  const executions: Ready['executions'] = [
    ...project.runs.map(run => ({ id: run.id, status: run.end?.status ?? 'pending' as const })),
    ...work.versions.flatMap(({ start, outcome }) => start ? [{ id: start.run, status: outcome?.status ?? 'pending' as const }] : []),
  ]
  let block: Ready['block']
  let imported: Ready['imported']
  if (executions.some(row => row.status === 'pending')) block = 'pending'
  else if (!decisions.length) block = 'empty'
  try { imported = store.imported(workspaceId, source) }
  catch (error) {
    if (!(error instanceof ProjectStoreError && error.code === 'PROJECT_CONFLICT')) throw error
    block = 'diverged'
  }
  const summary: Ready = {
    state: 'ready', source: { sourceId: source.sourceId, digest: source.digest },
    records: decisions.length, plans: work.revision, briefs: project.briefs.length, executions,
    dependent: [...dependent], ...block && { block }, ...imported && { imported },
  }
  return {
    source, summary, entries: decisions,
    recheck() {
      if (!sourceFolder.current() || read()?.legacyRecord().source.digest !== source.digest) {
        throw new ProjectStoreError('PROJECT_CONFLICT')
      }
    },
  }
}
