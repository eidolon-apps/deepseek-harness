/** Shows the trial that a sent message is about by its name, in place of the exact reference the agent reads. */
import type { UserTextNodeProps, UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Trial, TrialId } from '../shared/trials.ts'
import { type LinkInjected, PlaygroundButton } from './ChatResult.tsx'
import type { NS } from './locales.ts'

/** Id of the text rule and key of its renderer. */
export const SENT_CITATION = 'eidolon-trial'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    [SENT_CITATION]: Pick<Trial, 'id' | 'version'>
  }
}

/** Matches the whole quoted line that the composer writes, and nothing a user would type by chance. */
export const citationRule: UserTextRule<typeof SENT_CITATION> = {
  id: SENT_CITATION,
  // Before the general rules for quotes and references.
  order: -11,
  match(text, from) {
    const line = /^> \[train_trial ([a-z][a-z0-9_-]{0,63})@([1-9]\d{0,14})(?: run [^\s\]]+)?\]$/gmu
    line.lastIndex = from
    const found = line.exec(text)
    return found ? { id: SENT_CITATION, start: found.index, end: line.lastIndex, data: { id: found[1]! as TrialId, version: Number(found[2]) } } : undefined
  },
}

/** @param props - the matched line. @returns a button that shows the trial, or the original text where nothing can be opened. */
export function SentCitation({ node: { data: { id, version } }, raw, interactive, ...props }: UserTextNodeProps<typeof SENT_CITATION> & PropsLocale<typeof NS> & InjectFace<LinkInjected>) {
  return interactive ? <PlaygroundButton {...props} link={{ trial: { id: id as TrialId, version } }} /> : <span>{raw}</span>
}
