/** A recorded suggestion is inert until the owner checks and confirms the exact proposal revision. */
import { useEffect, useRef, useState } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinitionInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ExplorationResult, SavedProposal } from '../shared/board.ts'
import type { ArtifactCitation } from '../shared/artifacts.ts'
import { latestProposal, revisedChoices, type RevisionSuggestion } from '../shared/revision.ts'
import { boardAddress } from './canvas.ts'
import type { ExplorationAction, ProposalEditor } from './exploration-draft.ts'
import type { NS } from './locales.ts'
import { ProposalReview } from './ProposalReview.tsx'
import css from './Chat.module.css'

export const REVISION_NODE = 'eidolon-revision'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    [REVISION_NODE]: RevisionSuggestion
  }
}

/** Only the matched root result in the originating Turn can render an action. */
export const revisionAction: ConversationNodeDefinitionInput<null> = {
  kind: REVISION_NODE, target: 'chat',
  match: {
    'tool/result': event => {
      if (event.type !== 'tool/result') return null
      const { message, meta } = event.data
      if (!meta || typeof meta !== 'object' || !('eidolonRevision' in meta)) return null
      return { id: message.source.callId, role: 'start' }
    },
  },
  start: () => null,
  update: () => null,
  buildViewNode({ key, id, start }) {
    if (start?.event.type !== 'tool/result') return null
    const { location, event } = start
    if (location.kind !== 'turn' && location.kind !== 'step') return null
    const data = location.turn.data.get('eidolonTraining')?.suggestions?.get(event.seq)
    if (!data) return null
    return {
      key, id, kind: REVISION_NODE, target: 'chat', location, anchorSeq: event.seq,
      groupTree: 'turn', visibility: 'visible', data,
    }
  },
}

/** Review in the active Session or reopen the exact published outcome. */
export interface RevisionActions extends ExplorationAction {
  openProposal(version: SavedProposal, citation?: ArtifactCitation): void
}

type Props = PropsRuntime<'conversation.chat.node', typeof REVISION_NODE> & PropsLocale<typeof NS> & InjectFace<RevisionActions>
type Review = 'loading' | 'blocked' | { editor: ProposalEditor; result: Extract<ExplorationResult, { state: 'ready' }> }

/** @param props - native Chat result and Session-bound board reader.
 * @returns an authorized review control or the resulting version after a successful save.
 */
export function ProposalSuggestion({ t, node, sessionId, useResource, ...actions }: Props) {
  const request = node.data
  const { status, value } = useResource<'eidolon-board'>(boardAddress(sessionId))
  const versions = status === 'live' && value?.state === 'ready' ? value.versions : []
  const base = versions.find(row => row.versionId === request.versionId)
  if (!base) return <span className={css.version}>{t('proposalBlocked')}</span>
  const saved = versions.find(row => row.operationId === request.operationId && row.parent === base.versionId)
  return <ReviewAction key={request.operationId} t={t} request={request} base={base} latest={latestProposal(versions, base)}
    saved={saved} beginExploration={actions.beginExploration} openProposal={actions.openProposal} />
}

function ReviewAction({ t, request, base, latest, saved, beginExploration, openProposal }: PropsLocale<typeof NS> & RevisionActions & {
  request: RevisionSuggestion
  base: SavedProposal
  latest: SavedProposal
  saved: SavedProposal | undefined
}) {
  const [review, show] = useState<Review>()
  const pending = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => { pending.current?.abort() }, [])
  const choices = revisedChoices(base.choices, request.patch)
  const check = async () => {
    if (pending.current || !choices || base !== latest) return
    const editor = beginExploration()?.proposal
    if (!editor) return show('blocked')
    const controller = new AbortController()
    pending.current = controller
    show('loading')
    const input = { choices, ...base.source && { source: base.source } }
    const result = await editor.preview(input, controller.signal)
    if (controller.signal.aborted) return
    pending.current = undefined
    show(result.state === 'ready' ? { editor, result } : 'blocked')
  }
  const close = () => { show(undefined) }
  if (!choices) return <span className={css.warning}>{t('proposalBlocked')}</span>
  if (saved && typeof review !== 'object') return <div className={css.actions}>
    <Button size="sm" variant="outline" onClick={() => { openProposal(saved, request.citation) }}>
      {t('proposalSaved', { version: saved.revision })}
    </Button>
  </div>
  return <div className={css.actions}>
    {base !== latest ? <>
      <span className={css.version}>{t('proposalStale')}</span>
      <Button size="sm" variant="outline" onClick={() => { openProposal(latest) }}>{t('proposalLatest', { version: latest.revision })}</Button>
    </> : <Button size="sm" variant="outline" disabled={review === 'loading'} onClick={() => { void check() }}>
      {review === 'loading' ? t('proposalPending') : t('proposalPreview', { version: base.revision })}
    </Button>}
    {review === 'blocked' && <span role="alert" className={css.warning}>{t('proposalBlocked')}</span>}
    {typeof review === 'object' && <ProposalReview t={t} editor={review.editor} source={base.source}
      base={base} latest={latest} suggestion={request} result={review.result} choices={choices} back={close} close={close} />}
  </div>
}
