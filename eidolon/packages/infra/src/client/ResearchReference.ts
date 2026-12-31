/**
 * A removable native reference. Only canonical references which still belong to
 * the active Session are serialized. The editable question remains ordinary text.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { TrainingFeed } from './training-state.ts'
import { artifactMention, artifactReference, type ArtifactKind, type ArtifactOccurrence } from '../shared/artifacts.ts'
import { citedAttempt, followsRun, researchIndex, researchKey } from '../shared/research.ts'
import type { EidolonPlan, EidolonWorkItem, PlaygroundHistory, ResearchObservation } from '../shared/training.ts'
import { draftSubmission } from './binding.ts'
import { NS, type zh } from './locales.ts'

const SOURCE = 'eidolon-research'
type Copy = Translate<keyof typeof zh>

/**
 * @param owner - source Session.
 * @param quote - one or two pinned sources, or an exact scope proposal.
 * @param label - the names the user selected.
 * @returns a single removable reference for the entire selection.
 */
export function researchChip(owner: SessionId, quote: string, label: string): ReferenceInsert {
  const body = '\n> ' + quote.split('\n').join('\n> ') + '\n'
  return { source: SOURCE, label, ref: encodeURIComponent(owner) + body, clipboardText: body }
}

/** @param line - one full reference token. @returns the work key and optional run. */
export function workMention(line: string) {
  const match = /^\[train_plan ([a-z][a-z0-9_-]{0,63}@[1-9]\d{0,15})(?: run ([a-z0-9_-]{1,100}))?\]$/u.exec(line)
  return match && { key: match[1]!, ...match[2] && { run: match[2] } }
}

function short(text: string) {
  const line = text.trim().replace(/\s+/gu, ' ')
  const letters = Array.from(line)
  if (letters.length <= 32) return line
  return letters.slice(0, 20).join('') + '…' + letters.slice(-10).join('')
}

function distinction(item: EidolonWorkItem, field: 'method' | 'model' | 'question' | 'criteria') {
  const text = item[field]
  if (!text) return ''
  if (field === 'criteria') {
    if (/[\p{Cc}\p{Cf}`{};@\\/]|\.[a-z][\w-]*\b|\w+\(|[a-f\d]{32,}/iu.test(text)) return ''
    if (item.files.some(file => text.includes(file))) return ''
  }
  return short(text)
}

function checkTitle(check: ResearchObservation, t: Copy) {
  const parts = [short(check.title)]
  const { inspection } = check
  if (inspection) {
    const scope = inspection.on === 'source' ? 'checkSource' : 'checkTraining'
    const filtered = inspection.on === 'source' ? 'checkFilteredSource' : 'checkFilteredTraining'
    parts.push(t(inspection.filters ? filtered : scope))
    const rows = check.measurements.find(row => row.name === 'rows')
    if (rows) parts.push(t('researchRows', { count: rows.value }))
    if (inspection.filters > 1) parts.push(t('researchFilters', { count: inspection.filters }))
    if (check.measurements.some(row => row.name === 'repeatedInputs')) parts.push(t('researchLabels'))
  }
  return parts.join(' · ')
}

/**
 * @param plan - authorized work, including historical entries, when available.
 * @param t - active locale.
 * @returns short display names keyed by exact work version. Local ordering only distinguishes remaining ties.
 */
export function workTitles(plan: EidolonPlan | undefined, t: Copy): Map<string, string> {
  const labels = new Map<string, string>()
  if (!plan) return labels
  const groups = Map.groupBy(plan.items, item => short(item.title))
  for (const [title, group] of groups) {
    if (group.length === 1) {
      labels.set(researchKey(group[0]!), title)
      continue
    }
    let details: string[] = []
    let distinct = 1
    for (const field of ['method', 'model', 'question', 'criteria'] as const) {
      const candidates = group.map(item => distinction(item, field))
      const count = new Set(candidates).size
      if (count <= distinct) continue
      details = candidates
      distinct = count
      if (count === group.length) break
    }
    group.forEach((item, index) => {
      const detail = details[index]
      labels.set(researchKey(item), detail ? title + ' · ' + detail : title)
    })
  }
  for (const check of plan.observations ?? []) labels.set(researchKey(check), checkTitle(check, t))
  for (const [name, entries] of Map.groupBy(labels, ([, label]) => label)) {
    if (entries.length < 2) continue
    entries.reverse().forEach(([key], index) => labels.set(key, t('researchOrdinal', { name, number: index + 1 })))
  }
  return labels
}

/**
 * @param stage - last confirmed milestone for the unresolved attempt, when available.
 * @param t - active locale.
 * @returns a progress label that leaves execution and release unconfirmed.
 */
export function pendingWorkLabel(stage: string | undefined, t: Copy) {
  if (stage === 'deployed') return t('pendingCall')
  if (stage === 'submitted') return t('pendingOutcome')
  return t('pendingWork')
}

/**
 * @param item - the selected design, with earlier attempts in submission order.
 * @param run - the exact attempt recorded in the reference.
 * @param t - active locale.
 * @returns the attempt's local number and status, or nothing for a missing attempt.
 */
export function attemptName(item: EidolonWorkItem, run: string, t: Copy) {
  const earlier = item.attempts ?? []
  if (item.run === run && (citedAttempt(item, run) || followsRun(item, run))) {
    const status = item.status === 'failed' ? 'runFailed' : item.status
    const state = status === 'pending' ? pendingWorkLabel(item.stage, t) : t(status)
    return t('researchAttempt', { number: earlier.length + 1, state })
  }
  const index = earlier.findIndex(row => row.run === run)
  const attempt = earlier[index]
  if (!attempt) return
  const state = t(attempt.status === 'failed' ? 'runFailed' : 'stopped')
  return t('researchAttempt', { number: index + 1, state })
}

const resultNames = {
  plan: 'artifactPlan', report: 'artifactReport', data: 'artifactData', brief: 'artifactBrief',
  baseline: 'artifactBaseline', review: 'artifactReview', run: 'artifactRun',
  evaluation: 'artifactEvaluation', delivery: 'artifactDelivery',
} as const

/**
 * @param entry - verified source occurrence.
 * @param kind - referenced section of that result.
 * @param history - authorized publications, newest first, if loaded.
 * @param t - active locale.
 * @returns the result type and local order among matching publications.
 */
export function receiptTitle(entry: ArtifactOccurrence, kind: ArtifactKind, history: PlaygroundHistory | undefined, t: Copy) {
  const name = t(kind === 'evaluation' && entry.assessment === 'independent' ? 'artifactIndependent' : resultNames[kind])
  if (history?.state !== 'ready') return name
  const origin = history.versions.find(row => row.commitId === entry.commitId)
  if (!origin) return name
  const peers = history.versions.filter(row => row.kind === origin.kind)
  if (peers.length < 2) return name
  return t('researchOrdinal', { name, number: peers.length - peers.indexOf(origin) })
}

function validWork(plan: EidolonPlan, lines: string[], single: boolean) {
  const scope = /^\[train_plan revision ([1-9]\d{0,15})\] (.*)$/u.exec(lines[0]!)
  if (scope) {
    if (lines.length !== 1 || scope[1] !== String(plan.revision)) return false
    const selected = scope[2] ? scope[2].split(', ') : []
    const latest = new Map(plan.items.map(item => [item.id, item] as const).reverse())
    const allowed = new Set([...latest.values()].filter(item => item.deliverable !== 'proposal').map(researchKey))
    return new Set(selected).size === selected.length && selected.every(key => allowed.has(key))
  }
  const { records } = researchIndex(plan)
  return lines.every(line => {
    const mention = workMention(line)
    const item = mention && records.get(mention.key)
    return !!item && (!mention.run || ('deliverable' in item && (!!citedAttempt(item, mention.run) || (single && followsRun(item, mention.run)))))
  })
}

/**
 * @param ctx - active client with authorized Host readers.
 * @param connection - Host generation of the retained editor.
 * @param directory - recheck the Session view when the Host rejects its access or binding.
 * @returns a native reference serializer that rechecks both sources on every submission.
 * Serialization failure stops submission before the message is sent and leaves the draft untouched.
 */
export function researchSource(
  ctx: Context, connection: ConnectionGenerationState, directory: Pick<TrainingFeed, 'refresh'>,
): InputTriggerSource {
  const t = ctx.locale.bind(NS)
  return {
    name: SOURCE, trigger: '@', candidates: async () => [], onPick: () => undefined,
    codec: {
      clipboardText: ref => ref.slice(ref.indexOf('\n')),
      async serialize(ref, signal) {
        const fail = (key: 'researchPinsInvalid' | 'researchPinsDenied' | 'researchPinsMismatch' = 'researchPinsInvalid') =>
          /* plain-error: The native input codec displays the rejection message before submission. */ new Error(t(key))
        const attempt = draftSubmission(ctx, connection, signal)
        if (!attempt || !attempt.current()) throw fail()
        const { sessionId, before } = attempt
        const verified = <T extends { state: string }>(frame: RemoteResult<T>): T => {
          if (!attempt.current()) throw fail()
          const denied = frame.ok ? frame.value.state === 'forbidden' : frame.error.code === 'remote-access/denied'
          if (denied || (frame.ok && frame.value.state === 'mismatch')) {
            directory.refresh(sessionId)
            throw fail(denied ? 'researchPinsDenied' : 'researchPinsMismatch')
          }
          if (!frame.ok) throw fail()
          return frame.value
        }
        const lines = ref.slice(ref.indexOf('\n')).slice(3, -1).split('\n> ')
        const chip = researchChip(sessionId, lines.join('\n'), '')
        if (chip.ref !== ref || lines.length > 2 || new Set(lines).size !== lines.length
          || !before.occurrences.some(row => row.source === SOURCE && row.ref === ref && row.clipboardText === chip.clipboardText)) throw fail()
        const work: string[] = []
        for (const line of lines) {
          const token = artifactMention(line)
          if (!token) { work.push(line); continue }
          if (line !== token.token) throw fail()
          const result = verified(await ctx.remote.eidolonBoard.artifacts({ sessionId, beforeSeq: token.resultSeq + 1 }, signal))
          if (result.state !== 'ready'
            || !result.page.entries.some(entry => !entry.citation && entry.target.ownerId === sessionId
              && entry.kinds.includes(token.kind) && artifactReference(entry, token.kind) === line)) throw fail()
        }
        if (work.length) {
          if (work.length !== lines.length && work[0]!.startsWith('[train_plan revision ')) throw fail()
          const result = verified(await ctx.remote.eidolonTraining.snapshot({ sessionId }, signal))
          if ((result.state !== 'ready' && result.state !== 'empty')
            || result.plan?.ownerId !== sessionId || !validWork(result.plan, work, lines.length === 1)) throw fail()
        }
        return chip.clipboardText
      },
    },
  }
}
