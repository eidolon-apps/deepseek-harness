/** Shared model text and presentation-only workspace navigation for project tools. */

import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { destinations } from '../shared/artifacts.ts'
import type { EidolonTrainingTarget } from '../shared/training.ts'
import type { Project } from './record.ts'

const text = (value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }]
/** A tool's result as the plain JSON that the registry records. */
export const json = (value: object): Promise<JsonValue> => Promise.resolve(JSON.parse(JSON.stringify(value)) as JsonValue)
const output = { schema: { type: 'json' }, render: (_args: unknown, value: unknown) => text(value) } as const

/** Keep navigation out of the model-facing text and the values returned to nested tool callers. */
export function located(exec: ToolExecution, project: Project, version: number, value: object, runId?: string): Promise<JsonValue> {
  return navigate(exec, project, { projectId: project.viewId, version, ...runId === undefined ? {} : { runId } }, value)
}

/** Attach the exact workspace location only to the outer call's presentation. */
export function navigate(exec: ToolExecution, project: Project, eidolonTraining: EidolonTrainingTarget, value: object): Promise<JsonValue> {
  if (exec.callId !== exec.rootCallId) return json(value)
  const { commitId } = project
  if (!commitId) return json({ ...value, eidolonTraining })
  const scored = exec.name === 'train_status' && !!eidolonTraining.runId && !!project.run(eidolonTraining.runId).end?.result
  const kinds = destinations(exec.name, eidolonTraining, scored)
  if (!kinds.length) return json({ ...value, eidolonTraining })
  return json({ ...value, eidolonTraining, eidolonArtifacts: { format: 1, commitId, kinds } })
}

function hasTarget(value: JsonValue): value is { [key: string]: JsonValue; eidolonTraining: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, 'eidolonTraining')
}

export const locatedOutput = {
  schema: output.schema,
  render: (_args: unknown, value: JsonValue) => {
    if (!hasTarget(value)) return text(value)
    const { eidolonTraining: _navigation, eidolonArtifacts: _positions, ...body } = value
    return text(body)
  },
  presentationMeta: (_args: unknown, value: JsonValue) => {
    if (!hasTarget(value)) return null
    const { eidolonTraining, eidolonArtifacts } = value
    if (eidolonArtifacts === undefined) return { eidolonTraining }
    return { eidolonTraining, eidolonArtifacts }
  },
} as const
