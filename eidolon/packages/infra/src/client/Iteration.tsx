/** A step or a whole version supplies context. Only the main composer can send the request. */
import { useState } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import { Button, FailureNotice, IconBranchOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { artifactReference, type ArtifactKind, type ArtifactOccurrence } from '../shared/artifacts.ts'
import type { EidolonTrainingSnapshot } from '../shared/training.ts'
import type { ResultCard } from './canvas-layout.ts'
import type { PrepareDraft } from './draft.ts'
import { ExplorationDialog } from './Exploration.tsx'
import type { ExplorationAction, ProposalEditor } from './exploration-draft.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'
import { trainingAddress } from './resource.ts'
import { matchesTarget } from './target.ts'
import css from './Canvas.module.css'

const steps = {
  brief: ['iterationGoal', 'iterationGoalHint', 'iterationGoalAsk'],
  data: ['iterationData', 'iterationDataHint', 'iterationDataAsk'],
  run: ['iterationRun', 'iterationRunHint', 'iterationRunAsk'],
  evaluation: ['iterationScore', 'iterationScoreHint', 'iterationScoreAsk'],
  review: ['iterationReview', 'iterationDataHint', 'iterationReviewAsk'],
  baseline: ['iterationBaseline', 'iterationScoreHint', 'iterationBaselineAsk'],
  plan: ['iterationTask', 'iterationTaskHint', 'iterationTaskAsk'],
  report: ['iterationReport', 'iterationTaskHint', 'iterationTaskAsk'],
  version: ['iterationVersion', 'iterationVersionHint', 'iterationVersionAsk'],
} as const

type Props = PropsLocale<typeof NS> & {
  card: ResultCard
  sessionId: SessionId
  useResource: UseResource
  prepareDraft: PrepareDraft
} & ({ whole: true; directory: string } & ExplorationAction | { whole?: false; title: string; address: string; value: Snapshot })

type Step = keyof typeof steps
type Snapshot = Extract<EidolonTrainingSnapshot, { state: 'ready' | 'empty' }>

function request(step: Step, independent: boolean, value: Snapshot) {
  if (step === 'run' && value.state === 'ready') {
    const status = value.selected?.status
    if (status === 'active' || status === 'pending') return ['iterationProgress', 'iterationProgressHint', 'askProgressPrompt'] as const
    if (status === 'failed' || status === 'stopped') return ['iterationFailure', 'iterationFailureHint', 'iterationFailureAsk'] as const
  }
  if (step === 'evaluation') {
    if (independent) return ['iterationScore', 'iterationScoreHint', 'iterationRetestAsk'] as const
    if (value.state === 'ready' && value.selected?.byClass?.length) return ['iterationScore', 'iterationScoreHint', 'iterationClassAsk'] as const
  }
  return steps[step]
}

/** @param props - pinned result or the source chosen for one version header.
 * @returns an editable request for chat, with manual plan editing only at the version level.
 */
export function IterationAction(props: Props) {
  const { t, card, sessionId } = props
  const step = card.address.kind
  if (step === 'delivery' || card.address.ownerId !== sessionId) return null
  const address = props.whole
    ? trainingAddress(sessionId, props.directory, card.occurrence.target, { ...card.record, commitId: card.address.commitId })
    : props.address
  const source = {
    address, occurrence: card.occurrence, kind: card.address.kind, independent: card.independent,
    useResource: props.useResource, prepareDraft: props.prepareDraft, t,
  }
  return props.whole
    ? <Action {...source} step="version" beginExploration={props.beginExploration} />
    : <Action {...source} step={step} title={props.title} label={request(step, card.independent, props.value)[0]} />
}

type Source = PropsLocale<typeof NS> & {
  address: string
  occurrence: ArtifactOccurrence
  kind: ArtifactKind
  independent: boolean
  prepareDraft: PrepareDraft
  useResource: UseResource
}

type Interaction = Source & ({ step: 'version' } & ExplorationAction | {
  step: Exclude<Step, 'version'>; title: string; label?: ReturnType<typeof request>[0]
})

/** @param props - the run or evaluation behind the visible internal scores.
 * @returns the same analysis request for a completed run even before a standalone evaluation was recorded.
 */
export function AnalyzeScores(props: Omit<Source, 'independent'>) {
  return <Action {...props} independent={false} step="evaluation" title={props.t('canvasScore')} />
}

function Action(props: Interaction) {
  const { t, step } = props
  const [open, show] = useState(false)
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const whole = step === 'version'
  return <>
    <Button size="sm" className={whole ? css.versionAction : css.stepAction}
      icon={whole ? <IconBranchOutlineRegular size={14} /> : undefined}
      onClick={() => { report(undefined); show(true) }}>{t(!whole && props.label ? props.label : steps[step][0])}</Button>
    {open && <RequestDialog key={props.address} {...props} close={() => { show(false) }} report={report} />}
    <DraftReview t={t} draft={draft} report={report} />
  </>
}

function RequestDialog(props: Interaction & {
  close(): void; report(result: ReturnType<PrepareDraft>): void
}) {
  const { t, step, occurrence, address, useResource, close, prepareDraft, report } = props
  const { status, value } = useResource<'eidolon-training'>(address)
  const [edited, change] = useState<string>()
  const [manual, edit] = useState<ProposalEditor>()
  const [blocked, block] = useState(false)
  const { target } = occurrence
  const { ownerId, version, runId, itemId } = target
  const snapshot = status === 'live' && (value?.state === 'ready' || value?.state === 'empty') && matchesTarget(target, value) ? value : undefined
  const [action, hint, example] = snapshot ? request(step, props.independent, snapshot) : steps[step]
  const label = step === 'version' ? t('iterationSourceVersion', { version }) : t('iterationSource', { version, name: props.title })
  const body = [label, runId].filter(Boolean).join(' · ')
  const text = edited ?? t(example, { version, run: runId ?? '' })
  const goal = snapshot?.state === 'ready' ? snapshot.record.goal : snapshot?.plan?.goal
  if (manual && snapshot) return <ExplorationDialog t={t} initial="method" editor={manual} close={close}
    previous={goal ? { goal } : {}} source={{ ownerId, commitId: occurrence.commitId, target }} />
  const add = () => {
    if (!snapshot || !text.trim()) return
    const quote = [artifactReference(occurrence, props.kind), body, itemId].filter(Boolean).join('\n')
    const proposed = prepareDraft(text.trim(), { address, ownerId, target, quote, quoteSummary: { body, detail: goal ?? label } })
    const result = typeof proposed === 'string' ? proposed : proposed.confirm()
    if (result === 'draftBlocked') { block(true); return }
    close()
    report(result)
  }
  return <Modal open title={t(action)} description={body} closeLabel={t('cancel')} onClose={close}
    footer={<>
      {step === 'version' && <Button disabled={!snapshot} onClick={() => {
        const editor = props.beginExploration()?.proposal
        if (editor) edit(editor)
        else block(true)
      }}>{t('iterationManual')}</Button>}
      <Button onClick={close}>{t('cancel')}</Button>
      <Button variant="primary" disabled={!snapshot || !text.trim()} onClick={add}>{t('append')}</Button>
    </>}>
    {!snapshot ? status === 'loading' ? <span role="status">{t('loading')}</span> : <FailureNotice message={t('canvasMissing')} />
      : <div className={css.request}>
        <div>{t(hint)}</div>
        <label>{t('iterationText')}
          <textarea rows={4} value={text} onChange={event => { change(event.currentTarget.value) }} />
        </label>
        <span className={css.metadata}>{t('iterationSendHint')}</span>
        {blocked && <FailureNotice message={t('draftBlocked')} />}
      </div>}
  </Modal>
}
