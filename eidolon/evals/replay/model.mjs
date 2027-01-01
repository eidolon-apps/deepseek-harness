/** Scripted model. It makes the calls of the current step one after another and then says the closing words. */
import { appendFileSync, readFileSync } from 'node:fs'
import { LlmAdapter } from '../../../packages/llm/llm/lib/index.js'

export const name = 'eidolon-scripted-model'
export const inject = ['llm']

const textOf = rows => rows.flatMap(row => row.content).filter(block => block.type === 'text').map(block => block.text).join('\n')

/** @returns what the plugin adds to a request: its tools, its rules about experiments and its skill. */
function offered(messages, tools) {
  const system = textOf(messages.filter(row => row.role === 'system'))
  return {
    tools: tools.map(tool => tool.name).filter(tool => tool.startsWith('train_')).sort(),
    training: system.includes('# Model evaluation and training'),
    execution: /## Where experiments run\n([^]+?)\n\n/u.exec(system)?.[1].split('\n') ?? [],
    skill: textOf(messages.filter(row => row.role !== 'system')).includes('eidolon-training'),
  }
}

class Script extends LlmAdapter {
  constructor(ctx) {
    super()
    this.ctx = ctx
  }

  /** In the app every conversation belongs to a workspace. The SDK creates it without one. */
  async place(session) {
    const registry = this.ctx.get('workspaceRegistry')
    if (!registry.resolveBySession(session)) await (await registry.create(process.cwd(), '工单分类')).attachSession(session)
  }

  async *stream({ messages, tools = [], signal }) {
    signal?.throwIfAborted()
    const { EIDOLON_REPLAY_STEP: step, EIDOLON_REPLAY_SITE: site, EIDOLON_REPLAY_SESSION: session } = process.env
    await this.place(session)
    const { calls, reply } = JSON.parse(readFileSync(step, 'utf8'))
    appendFileSync(`${site}/requests.jsonl`, JSON.stringify(offered(messages, tools)) + '\n')
    const made = new Set(messages.flatMap(row => row.content).filter(block => block.type === 'tool-call').map(block => block.id))
    const next = calls.find(call => !made.has(call.id))
    if (next) {
      const { id, name: tool } = next
      const args = JSON.stringify(next.args)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: tool, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: tool, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: reply }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** @param ctx - Host context of one replay. */
export function apply(ctx) { ctx.llm.registerAdapter(['scripted'], new Script(ctx)) }
