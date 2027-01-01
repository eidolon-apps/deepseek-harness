/** Buttons and notices under the tool calls of a conversation: where a result is shown, and what became of a request to run. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PlaygroundLink } from '../shared/links.ts'
import { type ApprovalNotice, approvalNotice, precedingApproval } from './chat-turn.ts'
import type { NS } from './locales.ts'
import { snapshotAddress } from './training-snapshot.ts'
import { trialKey } from './trial-view.ts'
import css from './Chat.module.css'

/** Chat node of a request to run that ended without a result. */
export const APPROVAL_NODE = 'eidolon-approval-result'
/** Chat node of a result that the Playground shows. */
export const RESULT_NODE = 'eidolon-result'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    [APPROVAL_NODE]: ApprovalNotice
    [RESULT_NODE]: PlaygroundLink
  }
}

/** Places the notice at the failed call, whatever runs later. */
export const approvalResult: ConversationNodeDefinitionInput<ReturnType<typeof precedingApproval>> = {
  kind: APPROVAL_NODE, target: 'chat',
  match: {
    'tool/result': event => event.type === 'tool/result' && event.data.message.isError
      ? { id: String(event.seq), role: 'start' } : null,
  },
  start: (_context, _match, reader) => precedingApproval(reader),
  update: ({ state }) => state,
  buildViewNode({ key, id, start, state }) {
    if (start?.event.type !== 'tool/result' || state === undefined) return null
    const { location, event } = start
    if (location.kind !== 'turn' && location.kind !== 'step') return null
    const failed = location.turn.data.get('eidolonTraining')?.failed?.get(event.seq)
    const data = failed && approvalNotice(event, failed, state)
    return data ? { key, id, kind: APPROVAL_NODE, target: 'chat', location, anchorSeq: event.seq, groupTree: 'turn', visibility: 'visible', data } : null
  },
}

/** Places the button at the first result of a trial in its turn, also when history loads the call later. */
export const linkedResult: ConversationNodeDefinitionInput<null> = {
  kind: RESULT_NODE, target: 'chat',
  match: {
    'tool/result': event => event.type === 'tool/result' && !event.data.message.isError
      ? { id: String(event.seq), role: 'start' } : null,
  },
  start: () => null,
  update: () => null,
  buildViewNode({ key, id, start }) {
    if (start?.event.type !== 'tool/result') return null
    const { location, event } = start
    if (location.kind !== 'turn' && location.kind !== 'step') return null
    const data = location.turn.data.get('eidolonTraining')?.links?.get(event.seq)
    return data ? { key, id, kind: RESULT_NODE, target: 'chat', location, anchorSeq: event.seq, groupTree: 'turn', visibility: 'visible', data } : null
  },
}

type Copy = PropsLocale<typeof NS>

const decisions = {
  rejected: 'approvalRejected', cancelled: 'approvalCancelled', unavailable: 'approvalUnavailable',
  interrupted: 'approvalInterrupted', outdated: 'approvalOutdated', unknown: 'approvalFailed',
} as const satisfies Record<ApprovalNotice['outcome'], string>

/** @param props - one request of the conversation. @returns the decision and whether anything was submitted. */
export function ApprovalResult({ node: { data: { action, outcome } }, t }: PropsRuntime<'conversation.chat.node', typeof APPROVAL_NODE> & Copy) {
  return <div className={css.notice}>
    <strong>{t(action === 'retry' ? 'approvalTrialAgain' : 'approvalTrial')}</strong>{' · '}{t(decisions[outcome])}{' '}
    {t(outcome === 'unknown' ? 'approvalSubmissionUnknown' : 'approvalNoSubmission')}
  </div>
}

/** Navigation to the Playground beside this conversation. */
export interface LinkInjected { openLink(link: PlaygroundLink): void }

/** @param props - a result of this conversation. @returns the button that shows it in the Playground. */
export function ResultLink({ node: { data }, ...props }: PropsRuntime<'conversation.chat.node', typeof RESULT_NODE> & Copy & InjectFace<LinkInjected>) {
  return <PlaygroundButton {...props} link={data} />
}

/** @param props - destination in this conversation and its navigation.
 * @returns a button with the number and title of the trial. Until the record is loaded it only says where it leads.
 */
export function PlaygroundButton({ t, sessionId, link, useResource, openLink }: Copy & LinkInjected & {
  sessionId: SessionId; link: PlaygroundLink; useResource: UseResource
}) {
  const { value } = useResource<'eidolon-training'>(snapshotAddress(sessionId))
  const trials = value?.state === 'ready' ? value.trials : []
  const trial = 'trial' in link ? trials.find(other => trialKey(other) === trialKey(link.trial)) : undefined
  const label = trial ? t('trialsNamed', { number: trial.number, title: trial.title }) : t('look' in link ? 'openFiles' : 'openInPlayground')
  return <Button size="sm" variant="outline" className={css.link} title={t('openInPlayground')} data-chat-focus-key="playground"
    onClick={() => { openLink(link) }}>
    <span className={css.name}>{label}</span><IconChevronRightOutlineRegular size={14} />
  </Button>
}
