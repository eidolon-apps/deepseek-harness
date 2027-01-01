/** Results of the tools: compact text for the model, and a link to the Playground for the page alone. */

import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { LINK, type PlaygroundLink } from '../shared/links.ts'

/** A tool's result as the plain JSON that the registry records. */
export const json = (value: object): Promise<JsonValue> => Promise.resolve(JSON.parse(JSON.stringify(value)) as JsonValue)

/**
 * @param exec - calling tool execution. A call from inside another tool gets no link, because its result has no row of its own.
 * @param link - what the Playground opens.
 * @param value - result for the model.
 * @returns the result with the link beside it.
 */
export function linked(exec: ToolExecution, link: PlaygroundLink, value: object): Promise<JsonValue> {
  return json(exec.callId === exec.rootCallId ? { ...value, [LINK]: link } : value)
}

function parts(value: JsonValue): { body: JsonValue; link?: JsonValue } {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !Object.hasOwn(value, LINK)) return { body: value }
  const { [LINK]: link, ...body } = value
  return { body, ...link !== undefined && { link } }
}

/** Output of every tool here. The link never reaches the model. */
export const linkedOutput = {
  schema: { type: 'json' },
  render: (_args: unknown, value: JsonValue) => [{ type: 'text' as const, text: JSON.stringify(parts(value).body) }],
  presentationMeta: (_args: unknown, value: JsonValue) => {
    const { link } = parts(value)
    return link === undefined ? null : { [LINK]: link }
  },
} as const
