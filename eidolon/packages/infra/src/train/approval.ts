/** Words of a confirmation card: what will run, on what, and for how long at most. */

import type { Identity } from './identity.ts'
import type { TrainingRecord } from './record.ts'

/** @param value - one user-controlled field. @returns a quoted value without Markdown or directional controls. */
export function approvalQuote(value: string): string {
  return JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>&`\[\]*]/gu, character =>
    `\\u{${character.codePointAt(0)!.toString(16)}}`)
}

/** The same statement in each language of the dialog. */
export interface CardText { readonly en: string; readonly zh: string }

/**
 * Join the sentences of a card. DSH shows plain text and folds line breaks, so every line is a complete sentence.
 * @param lines - sentences, with an absent one for whatever does not apply.
 * @returns the text for the dialog.
 */
export function sentences(...lines: readonly (CardText | false | undefined)[]): CardText {
  const said = lines.filter(line => !!line)
  return { en: said.map(line => line.en).join('\n'), zh: said.map(line => line.zh).join('\n') }
}

/** @param account - connected recipient. @returns its host name. The account and environment stay in the audit reason. */
export function siteName({ site }: Pick<Identity, 'site'>): CardText {
  const host = URL.canParse(site) ? new URL(site).hostname : approvalQuote(site)
  return { en: `Eidolon Infra (${host})`, zh: `Eidolon Infra（${host}）` }
}

/** @param seconds - a time limit. @returns the exact limit in units people use. */
export function timeText(seconds: number): CardText {
  const parts = [[Math.floor(seconds / 3600), 'h', '小时'], [Math.floor(seconds / 60) % 60, 'min', '分钟'], [seconds % 60, 's', '秒']] as const
  const used = parts.filter(([count]) => count)
  return { en: used.map(([count, unit]) => `${String(count)} ${unit}`).join(' '), zh: used.map(([count, , unit]) => `${String(count)} ${unit}`).join(' ') }
}

/** @param gpus - requested count. @returns the hardware named after a time limit. */
export function hardwareText(gpus: number): CardText {
  return gpus ? { en: `on ${String(gpus)} GPU${gpus === 1 ? '' : 's'}`, zh: `用 ${String(gpus)} 张 GPU` } : { en: 'without a GPU', zh: '不用 GPU' }
}

/** @param bytes - total size. @returns it with one unit. */
export function sizeText(bytes: number): string {
  return bytes < 1000 ? `${String(bytes)} B` : bytes < 1e6 ? `${(bytes / 1e3).toFixed(1)} KB` : `${(bytes / 1e6).toFixed(1)} MB`
}

/** @param names - paths or titles. @param count - noun with its measure word for a longer list. @returns at most three names and the total. Chinese text follows the `zh` form directly. */
export function namesText(names: readonly string[], count: CardText = { en: 'files', zh: '个文件' }): CardText {
  const shown = names.slice(0, 3).map(approvalQuote)
  if (names.length <= 3) return { en: shown.join(', '), zh: shown.join('、') + ' ' }
  const total = String(names.length)
  return { en: `${shown.join(', ')} and others, ${total} ${count.en} in total,`, zh: `${shown.join('、')} 等 ${total} ${count.zh}` }
}

/**
 * @param record - a Host-resolved record and its Workspace.
 * @param text - short statement for the user.
 * @param audit - complete scope for the log, when the dialog shows less.
 * @returns the exact target and scope for the audit log, and the statement for the confirmation dialog.
 */
export function confirmationCard(record: TrainingRecord, { en, zh }: CardText, audit = en) {
  const target = record.workspace && approvalQuote(record.workspace)
  return {
    reason: target ? `Workspace ${target} · Session ${record.sessionId} · r${String(record.revision)}. ${audit}` : audit,
    displayReason: { en, zh },
  }
}
