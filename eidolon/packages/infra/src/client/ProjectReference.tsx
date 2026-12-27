/** Project targets use the native draft reference codec. The display title never enters a model request. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ReferenceInsert, UserTextNodeProps, UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { parseProjectTarget, projectReference } from '../shared/project-target.ts'
import type { PlaygroundProject } from '../shared/training.ts'
import { draftSubmission } from './binding.ts'
import { directoryAddress, writable } from './projects.ts'
import { en, NS, zh } from './locales.ts'

/** Name shared by the DSH trigger registry and the sent-message rule. */
export const SOURCE = 'eidolon-project'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    'eidolon-project': { readonly projectId: string; readonly revision: number }
  }
}

/** @returns a native reference whose label is local, with a canonical clipboard and submission value. */
export function projectChip(project: PlaygroundProject): ReferenceInsert {
  const ref = projectReference(project)
  return { source: SOURCE, ref, label: project.title + ' · v' + project.revision, clipboardText: ref }
}

/**
 * Only a visible, linked and current project may be serialized by this Session.
 * @param ctx - client services that recheck the active binding and its live directory.
 * @param connection - generation that owns the Remote read.
 * @returns the codec for references selected through Playground, without an extra suggestion menu.
 */
export function projectSource(ctx: Context, connection: ConnectionGenerationState): InputTriggerSource {
  const t = ctx.locale.bind(NS)
  return {
    name: SOURCE,
    trigger: '@',
    candidates: async () => [],
    onPick: () => undefined,
    codec: {
      clipboardText: ref => ref,
      async serialize(ref, signal) {
        const fail = () => new Error(t('targetExpired'))
        const attempt = draftSubmission(ctx, connection, signal)
        if (!attempt) throw fail()
        const { sessionId, before } = attempt
        const result = await ctx.remote.eidolonTraining.projects({ sessionId }, signal)
        if (!attempt.current() || !result.ok || result.value.state !== 'ready') throw fail()
        const project = result.value.projects.find(row =>
          !row.archived && row.linkedSessionIds.includes(sessionId) && projectReference(row) === ref)
        const { draft, occurrences } = before
        const target = parseProjectTarget(draft)
        if (!project || !writable(ctx, sessionId, project) || target?.id !== project.projectId || target.revision !== project.revision) throw fail()
        const chip = projectChip(project)
        if (!occurrences.some(row => row.source === SOURCE && row.ref === ref && row.clipboardText === ref
          && row.offset === target.start && row.label === chip.label)) throw fail()
        return ref
      },
    },
  }
}

/** @returns the full, canonical context block only when it ends the original message. */
export function contextStart(text: string, target: { start: number; end: number }): number | undefined {
  if (target.end !== text.length) return
  for (const copy of [zh, en]) {
    const prefix = '\n\n' + copy.projectContext + '\n'
    if (text.endsWith(prefix, target.start)) return target.start - prefix.length
  }
}

/** Fold the unambiguous target in sent text independently of display names. */
export const projectRule: UserTextRule<typeof SOURCE> = {
  id: SOURCE,
  order: 20,
  match(text, from) {
    const target = parseProjectTarget(text)
    if (!target || target.start < from) return
    const { end, id, revision } = target
    const start = Math.max(from, contextStart(text, target) ?? target.start)
    return { id: SOURCE, start, end, data: { projectId: id, revision } }
  },
}

/**
 * @param props - original text and identifiers verified by the user-text matcher.
 * @returns a compact, stable record of the selected project revision.
 */
export function SentProject({ node, raw, t, sessionId, useResource }: UserTextNodeProps<typeof SOURCE> & PropsLocale<typeof NS>) {
  const { status, value } = useResource<'eidolon-projects'>(directoryAddress(sessionId))
  const project = status === 'live' && value?.state === 'ready'
    ? value.projects.find(row => row.projectId === node.data.projectId && row.linkedSessionIds.includes(sessionId))
    : undefined
  return <span title={raw}><Tag tone="neutral">
    {t('sentProject', { title: project?.title ?? t('title'), revision: node.data.revision })}
  </Tag></span>
}
