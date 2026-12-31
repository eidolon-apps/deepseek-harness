/** Optional questions above the native input of the visible main Session. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import {
  Button, IconBranchOutlineRegular, IconChevronRightOutlineRegular,
  IconCompareSplitOutlineRegular, IconDataOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionPendingInteraction } from '@deepseek-ai/dsh-client-ui-session/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { materialReader } from './Assets.tsx'
import type { PrepareDraft } from './draft.ts'
import type { ExampleTopic } from './ExplorationExamples.tsx'
import type { NS } from './locales.ts'
import { MaterialDock } from './MaterialDock.tsx'
import { stateAddress } from './training-state.ts'
import css from './Starter.module.css'

/** Only the composer overlay opens examples. Materials use the same preview as Playground. */
export interface GuidanceActions {
  hooks: {
    mounted: ObservableSnapshot<SessionId | undefined>
    pending: ObservableSnapshot<ReadonlyMap<SessionId, SessionPendingInteraction>>
  }
  openExample(topic: ExampleTopic): void
  readMaterial: ReturnType<typeof materialReader>
  prepareDraft: PrepareDraft
}

type Dock = PropsRuntime<'conversation.input.dock'> & PropsLocale<typeof NS> & InjectFace<GuidanceActions>

const starters = [
  ['Routing', IconBranchOutlineRegular],
  ['Retail', IconDataOutlineRegular],
  ['Preference', IconCompareSplitOutlineRegular],
] as const

/**
 * @param props - Live Session, native composer state and local actions.
 * @returns Material questions, examples for a blank draft or no additional controls.
 */
export function GuidanceDock(props: Dock) {
  const { t, sessionId, session, input, inputActions, prepareDraft, openExample,
    useResource, useMounted, usePending, useSessionRetainInfo } = props
  const mounted = useMounted(id => id === sessionId)
  const main = useSessionRetainInfo(info => (info?.retainedBy.mainView ?? 0) > 0)
  const pending = usePending(interactions => interactions.has(sessionId))
  const { status, value } = useResource<'eidolon-playgrounds'>(stateAddress(sessionId))
  if (!mounted || !main || session.sessionId !== sessionId || session.subagent || session.removed || session.openState !== 'open'
    || pending || session.running || session.awaitingFirstTurn || session.pendingSubmissions.length || input.queue.length
    || input.phase !== 'plain' || status !== 'live' || value?.state !== 'ready' || !value.canTrain) return null

  if (input.attachmentIds.length || input.occurrences.length) {
    return <MaterialDock key={sessionId} t={t} input={input} inputActions={inputActions}
      prepareDraft={prepareDraft} readMaterial={props.readMaterial} />
  }
  if (!session.blank || session.promptAttempted || value.hasContent || input.draft || ('hasQuotes' in input && input.hasQuotes)) return null
  return <div className={css.examples} role="group" aria-label={t('homeExamples')}>
    <div className={css.starters}>
      {starters.map(([topic, Icon]) => <Button key={topic} className={css.starter} data-topic={topic}
        aria-haspopup="dialog" onClick={() => { openExample(topic) }}>
        <span className={css.subject}>
          <Icon size={16} />
          <span className={css.topic}>{t(`example${topic}Topic`)}</span>
        </span>
        <span className={css.problem}>{t(`example${topic}Problem`)}</span>
        <span className={css.blurb}>{t(`example${topic}Blurb`)}</span>
        <span className={css.chevron}><IconChevronRightOutlineRegular size={14} /></span>
      </Button>)}
    </div>
  </div>
}
