/** Plain text conversations with the configured model, for the simulated user and the reviewer. No tools and no plugin. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'

const PERSONA = '你按照消息里的要求扮演角色或评审材料。只输出要求的内容，不解释，不使用工具。'
const TRIES = 3
const PAUSE_MS = 5000

/** @param events - Session events. @returns tokens of every model answer in them, for the cost of a run. */
export function tokensOf(events) {
  const total = { input: 0, cached: 0, output: 0 }
  for (const { type, data } of events) {
    if (type !== 'assistant/message' || !data.usage) continue
    total.input += data.usage.inputTokens ?? 0
    total.cached += data.usage.cacheReadTokens ?? 0
    total.output += data.usage.outputTokens ?? 0
  }
  return total
}

/** Rows of the minimal SDK profile that would give this conversation tools. */
const TOOLS = ['tool-fs', 'persistent-bash', 'persistent-pwsh', 'terminal-bash', 'terminal-pwsh', 'mcp-resources']

/** One process answers independent questions. Every question is a new Session without earlier context. */
export class Speaker {
  /** Tokens of all answers so far. They are not part of any attempt's log. */
  tokens = { input: 0, cached: 0, output: 0 }
  /**
   * @param home - empty private directory for this process.
   * @param model - provider, model, the credential file that DSH itself opens, and optional `llm-pi-ai` providers.
   * @param env - process environment without credentials.
   */
  constructor(home, { provider, model, credentials, providers }, env) {
    this.home = home
    mkdirSync(home, { recursive: true, mode: 0o700 })
    const patch = join(home, 'speaker.yml')
    writeFileSync(patch, [
      ...TOOLS.flatMap(id => [`- id: ${id}`, '  disabled: true']),
      '- insert:', '    - id: credentials', "      name: '@deepseek-ai/dsh-credentials-local'", '      config:', `        path: ${JSON.stringify(credentials)}`,
      ...providers ? ['    - id: llm-pi-ai', "      name: '@deepseek-ai/dsh-llm-pi-ai'", '      config:', `        providers: ${JSON.stringify(providers)}`] : [], '',
    ].join('\n'), { mode: 0o600 })
    this.harness = new DeepSeekHarness({
      profile: 'sdk-minimal', dshHome: home, cwd: home, processCwd: home, patches: [patch], provider, model,
      initializeTimeoutMs: 120_000, requestTimeoutMs: 300_000, env: { ...env, DSH_SYSTEM_PROMPT: PERSONA },
    })
  }

  /** @param prompt - complete question. @returns the answer text. */
  async say(prompt) {
    for (let attempt = 1; ; attempt++) {
      // A busy model must not waste an attempt that already used compute.
      const { finalResponse, finishReason, events } = await this.harness.session().run(prompt).catch(error => ({ finalResponse: error.message, finishReason: 'error', events: [] }))
      for (const [kind, count] of Object.entries(tokensOf(events))) this.tokens[kind] += count
      const text = finalResponse.trim()
      if (text && finishReason !== 'error') return text
      if (attempt === TRIES) throw new Error(`模型没有回答：${text.slice(0, 200) || finishReason}`)
      await sleep(attempt * PAUSE_MS)
    }
  }

  /**
   * @param prompt - question that asks for one JSON value.
   * @param accept - throws a readable reason when a field is missing or wrong.
   * @returns the accepted value.
   */
  async json(prompt, accept) {
    let question = prompt
    for (let attempt = 1; ; attempt++) {
      const text = await this.say(question)
      try {
        const start = text.search(/[[{]/u)
        const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'))
        return accept(JSON.parse(text.slice(start, end + 1)))
      } catch (error) {
        if (attempt === TRIES) throw new Error(`模型的回答不合格式：${error.message}`, { cause: error })
        question = `${prompt}\n\n上次的回答不能用：${error.message}。请只输出符合要求的 JSON。`
      }
    }
  }

  /** @returns after the process has exited and its private home is gone. */
  async close() {
    await this.harness.close()
    rmSync(this.home, { recursive: true, force: true })
  }
}
