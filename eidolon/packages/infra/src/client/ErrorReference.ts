/** A removable, versioned reference to selected self-test mistakes. Every send rechecks the underlying pages. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { artifactMention, artifactReference, type ArtifactOccurrence } from '../shared/artifacts.ts'
import { isProjectId, parseProjectTarget } from '../shared/project-target.ts'
import type { EidolonTrainingErrorRow, PlaygroundHistory } from '../shared/training.ts'
import { draftSubmission } from './binding.ts'
import { currentLink, writable } from './projects.ts'
import type { MarkedRow, RunTarget } from './feedback.ts'
import { NS } from './locales.ts'

type Translate = PropsLocale<typeof NS>['t']
/** One page worth of examples, possibly selected from several pages. */
export const PAGE_SIZE = 10
const SOURCE = 'eidolon-self-test'

/** @param source - verified run event in this Session.
 * @param history - reachable versions in the event's project.
 * @returns the unique successful completion of this run, before any independent evaluation.
 */
export function completedRun(source: ArtifactOccurrence, history: PlaygroundHistory | undefined): string | undefined {
  // A status read after verification may share its turn's assessment marker. Only the run's own completion contains self-test pages.
  if (history?.state !== 'ready' || !source.target.runId || !source.kinds.includes('run')
    || !history.versions.some(version => version.commitId === source.commitId && !version.archived)) return
  const endings = history.versions.filter(version => version.kind === 'end' && version.runId === source.target.runId)
  const [end] = endings
  return endings.length === 1 && end?.status === 'done' && !end.archived ? end.commitId : undefined
}

/** @param line - the line immediately after a verified artifact reference.
 * @returns navigation hints only. Each page must still contain the named row.
 */
export function errorSelection(line: string) {
  const match = /^\[self-test:(rows|examples):([\d.,]+)\]$/u.exec(line)
  if (!match) return
  const items = match[2]!.split(',')
  if (items.length > PAGE_SIZE) return
  const selected: MarkedRow[] = []
  for (const pair of items) {
    const [offset, row] = pair.split('.').map(Number)
    if (offset === undefined || row === undefined || !Number.isSafeInteger(offset) || !Number.isSafeInteger(row)
      || offset < 0 || offset % PAGE_SIZE !== 0 || row < 1 || pair !== offset + '.' + row
      || selected.some(item => item.row === row)) return
    selected.push({ offset, row })
  }
  return { selected, include: match[1] === 'examples' }
}

/** @param t - active locale. @param source - pinned internal score.
 * @param selected - record numbers and page offsets. @param examples - excerpts the user chose to include.
 * @returns the full human-readable part of the reference, shared by preview and serialization.
 */
export function errorSummary(t: Translate, source: ArtifactOccurrence, selected: readonly MarkedRow[], examples?: readonly EidolonTrainingErrorRow[]) {
  const { version, runId } = source.target
  const rows = selected.map(item => item.row).join(', ')
  const lines = [t('errorSource', { version, id: runId!, rows }), t('errorDiscuss')]
  if (!examples) lines.push(t('errorNoExamples'))
  else {
    lines.push(t('errorUntrusted'))
    for (const item of examples) {
      lines.push(t('record', { number: item.row }) + ' · ' + JSON.stringify(item.input))
      lines.push(t('right') + ' ' + JSON.stringify(item.right) + ' · ' + t('prediction') + ' ' + JSON.stringify(item.model))
    }
  }
  return lines.join('\n')
}

/** @param t - active locale. @param source - a run or internal evaluation from this Session.
 * @param selected - selected rows. @param examples - verified excerpts when explicitly selected.
 * @param kind - the type of the original event in Chat.
 * @returns the exact model text and pre-digest reference for validating existing drafts.
 */
export function errorChip(t: Translate, source: ArtifactOccurrence, selected: readonly MarkedRow[], examples: readonly EidolonTrainingErrorRow[] | undefined, kind: 'evaluation' | 'run'): ReferenceInsert {
  const marker = artifactReference(source, kind)
  const positions = selected.map(item => item.offset + '.' + item.row).join(',')
  const mode = examples ? 'examples' : 'rows'
  const summary = errorSummary(t, source, selected, examples)
  const body = [marker, '[self-test:' + mode + ':' + positions + ']', summary].join('\n')
  const clipboardText = '\n> ' + body.replaceAll('\n', '\n> ') + '\n'
  const label = t('errorLabel', { version: source.target.version, count: selected.length })
  return { source: SOURCE, label, ref: source.target.projectId + clipboardText, clipboardText }
}

/**
 * @param sessionId - Session in which the user confirmed the preview.
 * @param commitId - published evaluation or the run's exact completion.
 * @param preview - complete reference that will be reconstructed at submission.
 * @param rows - public row numbers for the draft and plain-text clipboard.
 * @param t - active locale.
 * @returns a removable reference without sample text, or nothing if a secure digest is unavailable.
 */
export async function excerptDraft(
  sessionId: SessionId, commitId: string, preview: ReferenceInsert, rows: ReferenceInsert, t: Translate,
): Promise<ReferenceInsert | undefined> {
  if (!globalThis.crypto?.subtle) return
  const bytes = new TextEncoder().encode(JSON.stringify([sessionId, commitId, preview.ref]))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
  const projectId = rows.ref.slice(0, rows.ref.indexOf('\n'))
  return { ...rows, label: t('errorExcerptLabel', { label: rows.label }), ref: projectId + ':' + digest + rows.clipboardText }
}

/** Recheck the exact selected examples before inserting into a draft or releasing them to the model.
 * @param ctx - active client scope.
 * @param sessionId - Session that owns the draft.
 * @param target - original evaluation.
 * @param selected - records on explicitly opened pages.
 * @param current - a synchronous guard on the originating editor and selection.
 * @param signal - send attempt lifetime, absent for the local draft preview.
 * @returns examples in selection order or a failure without data.
 */
export async function verifySelection(
  ctx: Context, sessionId: SessionId, target: RunTarget, selected: readonly MarkedRow[], current: () => boolean,
  signal?: AbortSignal,
) {
  const verified = new Map<number, EidolonTrainingErrorRow>()
  for (const offset of new Set(selected.map(item => item.offset))) {
    if (!current()) return 'blocked'
    const result = await ctx.remote.eidolonTraining.selfTestErrors({ sessionId, ...target, offset }, signal)
    if (!current()) return 'blocked'
    if (!result.ok) return result.error.code === 'remote-access/denied' ? 'forbidden' : 'failed'
    const checked = result.value
    if (checked.state !== 'ready') return checked.state === 'unavailable' ? 'errorsFailed' : checked.state
    if (checked.offset !== offset) return 'mismatch'
    for (const item of checked.rows) {
      if (selected.some(mark => mark.row === item.row && mark.offset === offset)) verified.set(item.row, item)
    }
  }
  if (verified.size !== selected.length) return 'mismatch'
  return selected.map(mark => verified.get(mark.row)!)
}

/** @param ctx - active Session and owner-only Remote endpoints.
 * @param connection - generation that owns the current editor's Remote reads.
 * @returns a serializer for reviewed self-test data. The native editor preserves the draft on rejection.
 */
export function errorSource(ctx: Context, connection: ConnectionGenerationState): InputTriggerSource {
  const t = ctx.locale.bind(NS)
  return {
    name: SOURCE,
    trigger: '@',
    candidates: async () => [],
    onPick: () => undefined,
    codec: {
      clipboardText: ref => ref.slice(ref.indexOf('\n')),
      async serialize(ref, signal) {
        const fail = () => new Error(t('errorExpired'))
        const attempt = draftSubmission(ctx, connection, signal)
        const [projectId, digest, extra] = ref.split('\n', 1)[0]!.split(':')
        const marker = artifactMention(ref)
        const selection = errorSelection(ref.split('\n> ', 3)[2] ?? '')
        if (!attempt || !projectId || !isProjectId(projectId) || !marker || (marker.kind !== 'evaluation' && marker.kind !== 'run')
          || extra !== undefined || (digest !== undefined && (!/^[0-9a-f]{64}$/u.test(digest) || selection?.include))
          || !selection || signal.aborted || parseProjectTarget(ref) !== undefined) throw fail()
        const { sessionId, before } = attempt
        const project = currentLink(ctx, sessionId, projectId)
        if (!project) throw fail()
        const current = () => attempt.current() && writable(ctx, sessionId, project)
        const result = await ctx.remote.eidolonBoard.artifacts({ sessionId, projectId, beforeSeq: marker.resultSeq + 1 }, signal)
        if (!current() || !result.ok || result.value.state !== 'ready') throw fail()
        const kind = marker.kind
        const original = result.value.page.entries.find(entry => !entry.citation && entry.target.projectId === projectId
          && entry.kinds.includes(kind) && artifactReference(entry, kind) === marker.token)
        if (!original || (kind === 'evaluation' && original.assessment === 'independent') || !original.target.runId) throw fail()
        let commitId: string = original.commitId
        if (kind === 'run') {
          const history = await ctx.remote.eidolonTraining.history({ sessionId, projectId }, signal)
          if (!current() || !history.ok) throw fail()
          const completion = completedRun(original, history.value)
          if (!completion) throw fail()
          commitId = completion
        }
        const { selected, include } = selection
        const checked = await verifySelection(ctx, sessionId, {
          projectId, version: original.target.version, runId: original.target.runId, commitId,
        }, selected, current, signal)
        if (!current() || typeof checked === 'string') throw fail()
        const preview = errorChip(t, original, selected, include || digest ? checked : undefined, kind)
        const chip = digest
          ? await excerptDraft(sessionId, commitId, preview, errorChip(t, original, selected, undefined, kind), t)
          : preview
        const sent = before.occurrences.filter(row => row.source === SOURCE)
        if (!chip || !current() || chip.ref !== ref || sent.length !== 1 || sent[0]?.label !== chip.label || sent[0].ref !== ref
          || sent[0].clipboardText !== chip.clipboardText || artifactMention(before.draft)?.token !== marker.token) throw fail()
        return preview.clipboardText
      },
    },
  }
}
