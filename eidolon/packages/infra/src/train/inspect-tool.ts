/** The tool that looks at a table. It needs no compute and no permission. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import { recordLook } from './history.ts'
import { inspect } from './inspect.ts'
import { linked, linkedOutput } from './output.ts'
import { publishChange } from './tool-record.ts'

/** Name of the tool that reads tables. */
export const INSPECT_TOOL = 'train_inspect'

const parameters = {
  file: { type: 'string', required: true, description: 'CSV, TSV, JSON or JSONL file, by path in the working directory.' },
  input: { type: 'array', items: { type: 'string' }, description: 'Columns the model would read.' },
  answer: { type: 'string', description: 'Column with the right answer.' },
  filters: {
    type: 'array', description: 'Keep only rows that match all of these. from and before compare full dates such as 2025-07-01.',
    items: { type: 'object', additionalProperties: false, properties: {
      column: { type: 'string', required: true },
      op: { type: 'string', required: true, enum: ['from', 'before', 'is', 'not'] },
      value: { type: 'string', required: true },
    } },
  },
  against: { type: 'string', description: 'Another table, to count rows that occur in both. Use it to check that test questions were not in the training data. Compares input, else every shared column except answer.' },
  rows: { type: 'array', items: { type: 'integer' }, description: 'Up to 10 row numbers to show instead of the first rows, starting at 1.' },
} as const

/**
 * @param ctx - plugin context owning the registration.
 * @param folderOf - current local directory of the calling Agent.
 */
export function registerInspectTool(ctx: Context, folderOf: (agent: Agent) => string): void {
  ctx.tools.register(defineTool({
    name: INSPECT_TOOL,
    description: 'Look at a table before deciding anything. One call returns column types, missing values, duplicate rows, ranges or common values, date coverage and the first rows. With input and answer it also counts repeated inputs, inputs with conflicting answers, and the rows that disagree with the most frequent answer to their input. Runs here at once, without compute or permission. The counts appear in Playground.',
    parameters,
    output: linkedOutput,
    presentCall: args => ({ card: 'generic', kind: 'read', title: `Check ${args.file}` }),
    execute: async (args, exec) => {
      if (!exec.agent) throw new ToolContextUnavailableError('Open this table in a local Session first.')
      const folder = folderOf(exec.agent)
      const { report, look } = inspect(folder, args)
      await publishChange(ctx, exec, folder, record => {
        const entry = recordLook(record.work, look)
        if (entry) record.append(entry)
      })
      return linked(exec, { look: look.scope }, report)
    },
  }))
}
