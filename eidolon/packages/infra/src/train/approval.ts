/** The card that starts training: what will run, on what, and for how long at most. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'
import type { Brief } from './brief.ts'
import { TrainingError } from './error.ts'
import { destinationLabel, type Identity } from './identity.ts'
import { toolProject } from './project-target.ts'
import { Project } from './record.ts'
import type { Runs } from './runs.ts'

/** @param value - one user-controlled field. @returns a quoted value without Markdown or directional controls. */
export function approvalQuote(value: string): string {
  return JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>&`\[\]*]/gu, character =>
    `\\u{${character.codePointAt(0)!.toString(16)}}`)
}

/**
 * @param project - a Host-resolved project and its Workspace.
 * @param text - action, recipient and limits shown for the operation.
 * @returns the exact target for the audit log and a compact target for the confirmation dialog.
 */
export function projectCard(project: Project, text: { en: string; zh: string }) {
  const { names } = project
  if (!names) return { reason: text.en, displayReason: text }
  const target = `${approvalQuote(names.workspace)} / ${approvalQuote(names.project)} · ${project.viewId.slice(0, 8)} · r${String(project.projectRevision)}`
  return {
    reason: `Workspace ${approvalQuote(names.workspace)} · Project ${approvalQuote(names.project)} · ${project.viewId} · r${String(project.projectRevision)}. ${text.en}`,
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
export function approvalText({ version, draft, facts }: Brief, identity: Identity): { en: string; zh: string } {
  const { gpus = 0, memory_gib: memory } = draft.method ?? {}
  const summary = (draft.method?.summary ?? '').replace(/[.。]+$/u, '')
  const rows = String(facts.train + facts.dev + facts.test)
  const minutes = String(draft.minutes ?? 0)
  const destination = destinationLabel(identity)
  return {
    en: `Train version ${String(version)}: ${summary}. ${gpus === 0 ? 'CPU only' : `${String(gpus)} GPU`}${memory === undefined ? '' : `, ${String(memory)} GiB of memory`}, at most ${minutes} minutes for training and acceptance. `
      + `Sends ${rows} rows of ${draft.data.file} and the training code to Eidolon Infra (${destination}).`,
    zh: `训练第 ${String(version)} 版：${summary}。${gpus === 0 ? '只用 CPU' : `用 ${String(gpus)} 张显卡`}${memory === undefined ? '' : `、${String(memory)} GB 内存`}，训练加验收最多 ${minutes} 分钟。`
      + `会把 ${draft.data.file} 里的 ${rows} 条数据和训练代码传到 Eidolon Infra（${destination}）。`,
  }
}

/**
 * Ask before every {@link RUN_TOOL} call that can start training. Without anyone to answer, DSH refuses the call.
 * @param ctx - the plugin's Context, which owns the listener.
 * @param runs - checks whether the version can be trained.
 * @param folderOf - an agent's project folder.
 */
export function registerApproval(ctx: Context, runs: Runs, folderOf: (agent: Agent) => string): void {
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const decision = await next()
    if (exec.name !== RUN_TOOL || decision.kind !== 'allow' || exec.agent === undefined) return decision
    const { version } = exec.arguments as { readonly version?: unknown }
    const folder = folderOf(exec.agent)
    const project = toolProject(ctx, exec, folder, () => Project.read(folder))
    if (project === undefined) throw new TrainingError('write the brief before starting training', 'BRIEF_NOT_READY')
    const { brief, identity } = await runs.forApproval(project, Number(version), exec)
    return { kind: 'ask', ...projectCard(project, approvalText(brief, identity)) }
  })
}
