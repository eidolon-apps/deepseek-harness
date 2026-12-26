/** Local DSH model route. A synthetic user instruction requests exactly one production tool. */
import { readFileSync } from 'node:fs'
import { LlmAdapter } from '../../../packages/llm/llm/lib/index.js'

export const name = 'eidolon-live-adapter'
export const inject = ['llm']

class Adapter extends LlmAdapter {
  async *stream({ messages, signal }) {
    signal?.throwIfAborted()
    const { tool, args, id } = JSON.parse(readFileSync(process.env.EIDOLON_LIVE_STEP, 'utf8'))
    const pending = messages.slice(messages.findLastIndex(message => message.role === 'assistant') + 1)
    if (pending.some(message => message.role === 'user' && message.content.some(block => block.type === 'text' && block.text === id))) {
      if (!/^(train_(inspect|brief|baseline|run|status|errors|stop|plan|report)|job_kill)$/u.test(tool)) throw new Error('Unexpected tool')
      const input = JSON.stringify(args)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: tool, argumentsDelta: input }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: tool, arguments: input } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'OK' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'OK' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/**
 * Register the local adapter for the isolated SDK profile.
 * @param ctx - DSH Host context.
 */
export function apply(ctx) {
  ctx.llm.registerAdapter(['eidolon-live'], new Adapter())
}
