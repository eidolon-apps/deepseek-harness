/** Agent-scoped training capabilities follow DSH preset composition and storage availability. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolRegistryUnavailableError } from '@deepseek-ai/dsh-tools'
import type { SkillRegistration } from '@deepseek-ai/dsh-skill'

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** The main Agent gained or lost access to training tools.
     * @mode emit
     * @param sessionId - Session whose preset capabilities should be rechecked.
     */
    'eidolon/availability-changed'(sessionId: SessionId): void
  }
}

/** Every tool of this plugin for the agent. */
const names: readonly string[] = ['train_inspect', 'train_trial']

/** @param ctx - training plugin scope. @param agent - current DSH Agent.
 * @returns whether this main Agent has the skill loader in its effective preset.
 */
export function supportsTraining(ctx: Context, agent: Agent): boolean {
  if (agent.session.header.origin === 'side' || agent.session.header.origin === 'subagent') return false
  try {
    return ctx.tools.get('skill', agent) !== undefined
  } catch (error) {
    if (error instanceof ToolRegistryUnavailableError) return false
    throw error
  }
}

/**
 * Bind the skill and instructions only to main Agents whose preset can load skills.
 * @param ctx - training plugin scope.
 * @param rules - model guidance for eligible Agents.
 * @param skill - packaged training guide.
 */
export function registerTraining(ctx: Context, rules: string, skill: SkillRegistration): void {
  const active = new Map<Agent, { available: boolean; dispose(): void }>()
  let storageReady = false
  // A configuration change restarts the same fiber, so its uid does not show that this registration ended.
  let ended = false
  const sync = (agent: Agent) => {
    if (ended) return
    const available = storageReady && supportsTraining(ctx, agent)
    const current = active.get(agent)
    if (current?.available === available) return
    current?.dispose()
    const dispose = available ? agent.ctx.get('skills')!.register(skill) : agent.ctx.get('tools')!.restrict({ deny: names })
    active.set(agent, { available, dispose })
    ctx.emit('eidolon/availability-changed', agent.session.id)
  }
  const refresh = () => {
    for (const agent of ctx.get('agents')?.list() ?? []) sync(agent)
  }
  ctx.effect(() => () => {
    ended = true
    for (const entry of active.values()) entry.dispose()
    active.clear()
  }, 'eidolon: session training tools')
  ctx.on('agent/created', ({ agent }) => { sync(agent); return undefined })
  ctx.on('agent/disposed', ({ agent }) => {
    active.get(agent)?.dispose()
    active.delete(agent)
  })
  ctx.inject(['eidolonPlaygrounds'], scope => {
    storageReady = true
    refresh()
    scope.effect(() => () => { storageReady = false; refresh() }, 'eidolon: withdraw training storage')
  })
  refresh()
  // Preset recomposition and our own restrictions both invalidate tools. Recheck after the registry settles.
  let queued = false
  ctx.on('tools/change', () => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      for (const agent of active.keys()) {
        if (agent.status === 'idle') sync(agent)
      }
    })
  })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') sync(agent)
  })
  ctx.tools.guard(exec => {
    if (names.includes(exec.name) && !(exec.agent && active.get(exec.agent)?.available)) return 'Training tools require a main conversation with skill support and available Playground storage.'
    return undefined
  })
  ctx.systemPrompt.section({
    name: 'eidolon:training', order: ctx.systemPrompt.getSectionOrder('TOOL_GOAL') + 1, interpolate: false,
    text: ({ session }) => {
      const agent = session && ctx.get('agents')?.get(session.id)
      return agent && active.get(agent)?.available ? rules : ''
    },
    retirement: 'The training tools are gone. The instructions about training models no longer apply.',
  })
}
