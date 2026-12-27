/** Native draft chips resolve a single saved version only in its originating Session. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { proposalMention } from '../shared/artifacts.ts'
import type { EidolonTrainingTarget } from '../shared/training.ts'
import { proposalReference, type SavedProposal } from '../shared/board.ts'
import type { Exploration } from '../shared/exploration.ts'
import { latestProposal } from '../shared/revision.ts'
import { explorationCatalog } from '../shared/exploration-catalog.ts'
import { parseProjectTarget } from '../shared/project-target.ts'
import { draftSubmission } from './binding.ts'
import { currentLink } from './projects.ts'
import { NS } from './locales.ts'

type Translate = PropsLocale<typeof NS>['t']
/** Display order for reviewed content and composer references. */
export const fields = ['scenario', 'method', 'updates', 'baseModel', 'materials', 'goal', 'stage'] as const
type Field = typeof fields[number]

/** @param t - active locale. @param choices - exact choices. @param key - selected field.
 * @returns its translated name or the user's original wording.
 */
export function choiceLabel(t: Translate, choices: Exploration, key: Field): string {
  const raw = choices[key]
  if (!raw) return t('exploreMissing')
  if (key === 'stage' && choices.stage) return t(choices.stage)
  if (key === 'scenario' || key === 'method' || key === 'updates') {
    const item = explorationCatalog[key].find(row => row.id === raw)
    if (item) return t(item.id)
  }
  return raw
}

function describe(t: Translate, choices: Exploration): string[] {
  const lines: string[] = []
  for (const key of fields) {
    if (!choices[key]) continue
    let value = choiceLabel(t, choices, key)
    if (choices.locked?.some(field => field === key)) value += ' · ' + t('exploreKeep')
    lines.push(t('preference', { label: t(key), value }))
  }
  if (choices.stage === 'compare') lines.push(t('exploreEval'))
  return lines
}

/** @param t - active locale. @param choices - reviewed choices only.
 * @returns the exact user-readable content proposed for the next message.
 */
export function preferencePrompt(t: Translate, choices: Exploration): string {
  return [t('preferencePrompt'), ...describe(t, choices)].join('\n')
}

/** @param t - active locale. @param target - fixed decision selected as the starting point.
 * @returns a source description without project identifiers or authorization claims.
 */
export function proposalOrigin(t: Translate, target: EidolonTrainingTarget): string {
  if (target.runId) return t('proposalSourceRun', { run: target.runId.slice(4), version: target.version })
  return t(target.plan ? 'proposalSourcePlan' : target.itemId ? 'proposalSourceReport' : 'proposalSourceBrief', { version: target.version })
}

/** @param t - active locale. @param version - saved proposal with an optional pinned source.
 * @param revise - explicitly ask for a suggestion instead of discussion.
 * @returns the previewed text, including which prior version was used without carrying over its permissions.
 */
export function proposalPrompt(t: Translate, version: SavedProposal, revise = false): string {
  const target = version.source?.target
  const { choices } = version
  const method = explorationCatalog.method.find(row => row.id === choices.method)
  const summary = [t(revise ? 'proposalRequest' : 'proposalDiscussion', { version: version.revision })]
  if (target) summary.push(proposalOrigin(t, target))
  summary.push(...describe(t, choices))
  if (choices.stage === 'compare') {
    summary.push(t('proposalNeeds', { signal: t('proposalSignalevaluation') }))
  } else if (method) {
    summary.push(t(`${method.id}Hint`))
  } else {
    summary.push(t('exploreCustomHint'))
  }
  summary.push(t(revise ? 'proposalRequestLimit' : 'proposalPermissions'))
  return summary.join('\n')
}

const SOURCE = 'eidolon-proposal'

/** @param t - active locale. @param version - immutable owner-visible version.
 * @param revise - designate this version for a model suggestion.
 * @returns a removable reference containing precisely the previewed summary.
 */
export function proposalChip(t: Translate, version: SavedProposal, revise = false): ReferenceInsert {
  const label = t(revise ? 'proposalRevise' : 'proposalVersion', { version: version.revision })
  const request = revise ? '\n[revise-proposal]' : ''
  const ref = '\n' + proposalReference(version.versionId) + request + '\n' + proposalPrompt(t, version, revise) + '\n'
  return { source: SOURCE, label, ref, clipboardText: ref }
}

/** @param ctx - active client scope.
 * @param connection - generation that owns the Remote read.
 * @returns a serializer that refuses stale, altered or inaccessible summaries before sending.
 */
export function proposalSource(ctx: Context, connection: ConnectionGenerationState): InputTriggerSource {
  const t = ctx.locale.bind(NS)
  return {
    name: SOURCE,
    trigger: '@',
    candidates: async () => [],
    onPick: () => undefined,
    codec: {
      clipboardText: ref => ref,
      async serialize(ref, signal) {
        const fail = () => new Error(t('proposalExpired'))
        const attempt = draftSubmission(ctx, connection, signal)
        if (!attempt || parseProjectTarget(ref) !== undefined) throw fail()
        const { sessionId, before } = attempt
        const result = await ctx.remote.eidolonBoard.board({ sessionId }, signal)
        if (!attempt.current() || !result.ok || result.value.state !== 'ready') throw fail()
        const marker = proposalMention(ref)
        const version = result.value.versions.find(item => item.versionId === marker?.versionId)
        if (!version || (marker?.revise && latestProposal(result.value.versions, version) !== version)) throw fail()
        const chip = proposalChip(t, version, marker?.revise)
        if (version.source && !currentLink(ctx, sessionId, version.source.projectId)) throw fail()
        const sent = before.occurrences.filter(row => row.source === SOURCE)
        if (chip.ref !== ref || sent.length !== 1
          || sent[0]?.label !== chip.label || sent[0].ref !== ref || sent[0].clipboardText !== ref) throw fail()
        return ref
      },
    },
  }
}
