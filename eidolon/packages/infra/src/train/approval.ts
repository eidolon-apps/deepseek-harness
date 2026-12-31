/** The card that starts training: what will run, on what, and for how long at most. */

import type { Context } from '@deepseek-ai/cordis'
import { computeDecision } from '../approval.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import type { Brief } from './brief.ts'
import { TEXT_ROUTE } from './code.ts'
import { TrainingError } from './error.ts'
import { destinationLabel, type Identity } from './identity.ts'
import { toolRecord } from './tool-record.ts'
import { TrainingRecord } from './record.ts'
import type { Runs } from './runs.ts'

/** @param value - one user-controlled field. @returns a quoted value without Markdown or directional controls. */
export function approvalQuote(value: string): string {
  return JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>&`\[\]*]/gu, character =>
    `\\u{${character.codePointAt(0)!.toString(16)}}`)
}

/**
 * @param record - a Host-resolved record and its Workspace.
 * @param text - action, recipient and limits shown for the operation.
 * @returns the exact target for the audit log and a compact target for the confirmation dialog.
 */
export function confirmationCard(record: TrainingRecord, text: { en: string; zh: string }) {
  const target = record.workspace && approvalQuote(record.workspace)
  if (!target) return { reason: text.en, displayReason: text }
  return {
    reason: `Workspace ${target} · Session ${record.sessionId} · r${String(record.revision)}. ${text.en}`,
    displayReason: { en: `${text.en}\n${target}`, zh: `${text.zh}\n${target}` },
  }
}

/** Name of the tool that the card belongs to. */
export const RUN_TOOL = 'train_run'

/**
 * Write the card's text.
 * @param brief - the version to approve.
 * @param identity - the connected recipient of code and data.
 * @returns the text in each language of the plugin.
 */
export function approvalText({ draft, facts }: Brief, identity: Identity): { en: string; zh: string } {
  const { gpus = 0, memory_gib: memory } = draft.method ?? {}
  const summary = (draft.method?.summary ?? '').replace(/[.。]+$/u, '')
  const rows = String(facts.train + facts.dev + facts.test)
  const minutes = String(draft.minutes ?? 0)
  const destination = destinationLabel(identity)
  const limit = draft.standard.limits.find(item => item.metric === 'wrong')?.max
  const builtIn = draft.method?.code === TEXT_ROUTE
  const extra = builtIn && limit !== undefined
  const proposed = draft.suggested.includes('standard.wrong')
  const params = draft.method?.params
  const priority = params?.priority_label
  const cost = params?.miss_cost
  const names = builtIn && typeof params?.label_names === 'string' ? z.record(z.string(), z.string()).parse(JSON.parse(params.label_names)) : undefined
  const priorityName = typeof priority === 'string' ? approvalQuote(String(names?.[priority] ?? priority)) : undefined
  const goal = builtIn ? approvalQuote(draft.goal) : summary
  const decision = builtIn && priorityName && typeof cost === 'number'
  return {
    en: `Train ${goal}. ${gpus === 0 ? 'CPU only' : `${String(gpus)} GPU`}${memory === undefined ? '' : `, ${String(memory)} GiB of memory`}, at most ${minutes} minutes for training and acceptance. `
      + `Sends ${rows} rows of ${draft.data.file} and the training code to Eidolon Infra (${destination}).`
      + (decision ? `\nPrioritize ${priorityName} (miss cost ×${cost}). More cases may require review. Compare after training.` : '')
      + (extra ? `\n${facts.train} training, ${facts.dev} review and ${facts.test} reserved examples. ${proposed ? 'Suggested maximum' : 'Maximum'} error rate ${limit}% including sampling uncertainty. No deployment.` : ''),
    zh: `训练目标为 ${goal}。${gpus === 0 ? '只用 CPU' : `用 ${String(gpus)} 张显卡`}${memory === undefined ? '' : `、${String(memory)} GB 内存`}，训练加验收最多 ${minutes} 分钟。`
      + `会把 ${draft.data.file} 里的 ${rows} 条数据和训练代码传到 Eidolon Infra（${destination}）。`
      + (decision ? `\n优先少漏掉 ${priorityName}，漏判代价按 ${cost} 倍计算。可能需要多看一些，实际变化请对比评测结果。` : '')
      + (extra ? `\n${facts.train} 条用于学习，${facts.dev} 条可看错例，另留 ${facts.test} 条验收。${proposed ? '建议' : ''}算上抽样误差后，判错比例不超过 ${limit}%。本次不发布。` : ''),
  }
}

/**
 * Ask before starting training unless the destination already has automatic compute authorization.
 * @param ctx - the plugin's Context, which owns the listener.
 * @param runs - checks whether the version can be trained.
 * @param folderOf - an agent's working directory.
 */
export function registerApproval(ctx: Context, runs: Runs, folderOf: (agent: Agent) => string): void {
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const decision = await next()
    if (exec.name !== RUN_TOOL || (decision.kind !== 'allow' && decision.kind !== 'ask') || exec.agent === undefined) return decision
    const { version } = exec.arguments as { readonly version?: unknown }
    const folder = folderOf(exec.agent)
    const record = toolRecord(ctx, exec, folder)
    if (record === undefined) throw new TrainingError('write the brief before starting training', 'BRIEF_NOT_READY')
    const { brief, identity, automatic } = await runs.forApproval(record, Number(version), exec)
    return computeDecision(decision, automatic ? undefined : confirmationCard(record, approvalText(brief, identity)))
  })
}
