/** Training result references are opaque outside this plugin and never come from tool text. */
import type { SidebarRightNavigationParams } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { isProjectId } from '../shared/project-target.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonTrainingProjectId, EidolonTrainingSnapshot, EidolonTrainingTarget, EidolonWorkId } from '../shared/training.ts'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    'eidolon-training': { sessionId: SessionId; training: EidolonTrainingTarget }
  }
}

/**
 * Narrow persisted metadata to a single brief, run, plan or work item.
 * @param value - tool metadata, tab parameters or decoded resource reference.
 * @returns the validated reference, or nothing for malformed input.
 */
export function readTarget(value: unknown): EidolonTrainingTarget | undefined {
  if (!value || typeof value !== 'object' || !('projectId' in value) || !('version' in value)) return
  const { projectId: id, version } = value
  if (typeof id !== 'string' || (!isProjectId(id) && !/^[0-9a-f]{64}$/u.test(id))
    || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return
  const projectId = id as EidolonTrainingProjectId
  if ('plan' in value) {
    if (value.plan !== true || 'runId' in value || 'itemId' in value) return
    return { projectId, version, plan: true }
  }
  if ('itemId' in value) {
    if ('runId' in value || typeof value.itemId !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/u.test(value.itemId)) return
    return { projectId, version, itemId: value.itemId as EidolonWorkId }
  }
  if (!('runId' in value)) return { projectId, version }
  const { runId } = value
  if (typeof runId === 'string' && /^run-[1-9]\d*$/u.test(runId)) return { projectId, version, runId }
}

/** @returns one path fragment for the validated result of a training tool. */
export function targetKey({ projectId, version, runId, itemId, plan }: EidolonTrainingTarget): string {
  if (plan) return projectId + '/plan/' + version
  if (itemId) return projectId + '/item/' + itemId + '/' + version
  return projectId + '/' + version + (runId ? '/' + runId : '')
}

/** @returns the requested training record, no selection, or null for a mismatched navigation. */
export function navigationTarget(
  sessionId: SessionId, params: SidebarRightNavigationParams,
): EidolonTrainingTarget | null | undefined {
  if (params === undefined) return
  if (!('training' in params) || params.sessionId !== sessionId) return null
  return readTarget(params.training) ?? null
}

/** @returns whether a resolved snapshot still names the exact project, brief and requested run. */
export function matchesTarget(target: EidolonTrainingTarget, value: EidolonTrainingSnapshot): boolean {
  if (target.plan || target.itemId) {
    if (value.state !== 'ready' && value.state !== 'empty') return false
    if (value.plan?.projectId !== target.projectId) return false
    if (target.plan) return value.plan.revision === target.version
    return value.plan.items.some(item => item.id === target.itemId && item.version === target.version)
  }
  if (value.state !== 'ready') return false
  if (value.project.id !== target.projectId || value.project.version !== target.version) return false
  if (target.runId !== undefined && value.selected?.id !== target.runId) return false
  return !value.selected || value.selected.version === target.version
}
