/** Shared model text and presentation-only workspace navigation for project tools. */

import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { EidolonTrainingTarget } from '../shared/training.ts'
import type { Project } from './record.ts'

const text = (value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }]
/** A tool's result as the plain JSON that the registry records. */
export const json = (value: object): Promise<JsonValue> => Promise.resolve(JSON.parse(JSON.stringify(value)) as JsonValue)
const output = { schema: { type: 'json' }, render: (_args: unknown, value: unknown) => text(value) } as const

/** Keep navigation out of the model-facing text and the values returned to nested tool callers. */
export function located(exec: ToolExecution, project: Project, version: number, value: object, runId?: string): Promise<JsonValue> {
  return navigate(exec, { projectId: project.viewId, version, ...runId === undefined ? {} : { runId } }, value)
}

/** Attach the exact workspace location only to the outer call's presentation. */
export function navigate(exec: ToolExecution, eidolonTraining: EidolonTrainingTarget, value: object): Promise<JsonValue> {
  if (exec.callId !== exec.rootCallId) return json(value)
  return json({ ...value, eidolonTraining })
}

function hasTarget(value: JsonValue): value is { [key: string]: JsonValue; eidolonTraining: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, 'eidolonTraining')
}

export const locatedOutput = {
  schema: output.schema,
  render: (_args: unknown, value: JsonValue) => {
    if (!hasTarget(value)) return text(value)
    const { eidolonTraining: _navigation, ...body } = value
    return text(body)
  },
  presentationMeta: (_args: unknown, value: JsonValue) => hasTarget(value) ? { eidolonTraining: value.eidolonTraining } : null,
} as const
