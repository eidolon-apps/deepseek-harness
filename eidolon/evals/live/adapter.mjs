/** Local DSH model route. A synthetic user instruction requests exactly one production tool. */
import { readFileSync } from 'node:fs'
import { LlmAdapter } from '../../../packages/llm/llm/lib/index.js'

export const name = 'eidolon-live-adapter'
export const inject = ['llm']

class Adapter extends LlmAdapter {
  constructor(ctx) {
    super()
    this.host = ctx
  }

  async resolveModel(provider, id, signal) {
    if (process.env.EIDOLON_LIVE_CONTEXT === undefined) return super.resolveModel(provider, id, signal)
    const contextWindow = Number(process.env.EIDOLON_LIVE_CONTEXT)
    if (!Number.isSafeInteger(contextWindow) || contextWindow <= 0) throw new Error('EIDOLON_LIVE_CONTEXT must be a positive integer')
    return { provider, id, name: id, context: { contextWindow } }
  }

  async *stream({ messages, tools, signal }) {
    signal?.throwIfAborted()
    const { tool, args, id, prompt, playground } = JSON.parse(readFileSync(process.env.EIDOLON_LIVE_STEP, 'utf8'))
    const pending = messages.slice(messages.findLastIndex(message => message.role === 'assistant') + 1)
    const matches = pending.some(message => message.role === 'user' && message.content.some(block => block.type === 'text' && block.text === (prompt ?? id)))
    if (matches && tool) {
      const sample = tool === 'read' && args?.file_path === 'example.ts' && Object.keys(args).length === 1
      if (!sample && !/^(train_(inspect|brief|baseline|run|status|errors|stop|plan|report|review|verify|deliver)|ask_user_question|job_kill)$/u.test(tool)) throw new Error('Unexpected tool')
      const input = JSON.stringify(args)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: tool, argumentsDelta: input }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: tool, arguments: input } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    let answer = 'OK'
    if (matches && playground?.action === 'prompt-size') {
      const prompt = messages.filter(row => row.role === 'system').flatMap(row => row.content)
        .filter(block => block.type === 'text').map(block => block.text).join('\n')
      answer = JSON.stringify({ systemChars: prompt.length, toolsChars: JSON.stringify(tools).length,
        trainingChars: JSON.stringify(tools.filter(tool => tool.name.startsWith('train_'))).length })
    } else if (matches && playground) {
      if (process.env.EIDOLON_LIVE_PLAYGROUND !== '1') throw new Error('Playground fixture disabled')
      const { playgroundStep } = await import('./playground.mjs')
      try { answer = JSON.stringify(await playgroundStep(this.host, playground, { messages, tools })) } catch (error) {
        this.host.logger.error('Playground fixture failed', error)
        answer = JSON.stringify({ failure: error.code ?? error.name })
      }
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: answer }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/**
 * Register the local adapter for the isolated SDK profile.
 * @param ctx - DSH Host context.
 */
export function apply(ctx) {
  ctx.llm.registerAdapter(['eidolon-live'], new Adapter(ctx))
}
