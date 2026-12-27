/** Only the reviewed, immutable choices are sent on confirmation. */
import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ExplorationResult, ProposalSource, SavedProposal, SaveOperationId } from '../shared/board.ts'
import { explorationChanges, lockedChanges, type Exploration } from '../shared/exploration.ts'
import type { RevisionSuggestion } from '../shared/revision.ts'
import type { ProposalEditor } from './exploration-draft.ts'
import { choiceLabel, fields } from './ProposalReference.ts'
import type { NS } from './locales.ts'
import css from './Exploration.module.css'
import tab from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>

/** Reopening a version and trying a different method use the same evidence and lock checks. */
export interface ProposalOptions {
  editor?: ProposalEditor | undefined
  source?: ProposalSource | undefined
  base?: SavedProposal | undefined
  latest?: SavedProposal | undefined
  fork?: boolean | undefined
}

/** @param props - a read-only assessment for the current choices.
 * @returns evidence from one verified source and unmet requirements, without implying execution.
 */
export function Requirements({ t, result }: Copy & { result: Extract<ExplorationResult, { state: 'ready' }> }) {
  const { facts, assessment: { signal, issues, next } } = result
  return <>
    {facts && <span>{facts.planRevision ? t('proposalFromPlan', { title: facts.title, version: facts.planRevision })
      : t('proposalFrom', { title: facts.title })}</span>}
    {facts?.training && <span>{t(facts.training.format === 'demonstrations' ? 'proposalTeacher' : 'proposalLabels',
      { version: facts.training.version, count: facts.training.rows })}</span>}
    {facts?.training?.method && <span>{t('proposalPriorMethod', { method: facts.training.method })}</span>}
    {facts?.compared && <span>{t('proposalCompared', { count: facts.compared })}</span>}
    <span>{t('proposalNeeds', { signal: t(`proposalSignal${signal}`) })}</span>
    {issues.includes('verifySite') && <span className={tab.label}>{t(result.clientReady ? 'proposalReady' : 'proposalNotReady')}</span>}
    {!!issues.length && <span>{issues.map(issue => t(issue === 'missingSignal' && next.includes('sft') ? 'proposalPair' : `proposalIssue${issue}`)).join(' ')}</span>}
    {!!next.length && <span className={tab.label}>{t('proposalNext', { options: next.map(id => t(id)).join(' · ') })}</span>}
  </>
}

/** @param props - the choices inspected in the editor, optionally based on a published version.
 * @returns a difference review with explicit confirmation for each affected lock.
 */
export function ProposalReview({ t, base, latest, editor, source, fork, choices, result, back, close, suggestion }:
  Copy & ProposalOptions & {
    editor: ProposalEditor
    suggestion?: RevisionSuggestion
    choices: Exploration
    result: Extract<ExplorationResult, { state: 'ready' }>
    back(): void
    close(): void
  }) {
  const before = base?.choices ?? {}
  const changes = explorationChanges(before, choices)
  const locks = lockedChanges(before, choices)
  const [confirmed, confirm] = useState(false)
  const [status, setStatus] = useState<'proposalSaving' | 'proposalConflict' | 'proposalUnavailable' | 'proposalBlocked'>()
  const [operation, renew] = useState(() => suggestion?.operationId ?? crypto.randomUUID() as SaveOperationId)
  const request = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => { request.current?.abort() }, [])
  const busy = status === 'proposalSaving'
  const [branch, asNew] = useState(!!fork)
  const superseded = !!suggestion && !!base && !!latest && latest.versionId !== base.versionId
  const stale = superseded || (!!suggestion && status === 'proposalConflict')
  const save = async () => {
    if (stale || request.current || (locks.length && !confirmed)) return
    const controller = new AbortController()
    request.current = controller
    setStatus('proposalSaving')
    const saved = await editor.save({
      operationId: operation, choices, confirmedLocks: locks,
      ...source ? { source } : {},
      ...base && !branch ? { revision: base.revision, proposalId: base.proposalId }
        : { revision: 0, ...base ? { derivedFrom: base.versionId } : {} },
    }, controller.signal)
    if (controller.signal.aborted) return
    request.current = undefined
    if (saved.state === 'ready') {
      close()
      if (suggestion) editor.open(saved.version, suggestion.citation)
      else editor.open(saved.version)
    } else if (saved.state === 'conflict' && base && !branch) {
      if (!suggestion) {
        asNew(true)
        renew(crypto.randomUUID() as SaveOperationId)
      }
      setStatus('proposalConflict')
    } else setStatus(saved.state === 'unavailable' ? 'proposalUnavailable' : 'proposalBlocked')
  }
  const concurrent = !fork && base && latest && latest.revision > base.revision && latest.operationId !== operation
    ? latest : undefined
  const others = concurrent ? explorationChanges(before, concurrent.choices) : []
  const display = (choice: Exploration, key: typeof fields[number]) => choiceLabel(t, choice, key)
    + (choice.locked?.some(field => field === key) ? ' · ' + t('proposalLock') : '')
  return <Modal open title={t(base && !branch ? 'proposalReview' : 'proposalSave')}
    description={t('proposalScope')} closeLabel={t('cancel')} onClose={() => { if (!busy) back() }}
    footer={<>
      <Button disabled={busy} onClick={back}>{t(suggestion ? 'cancel' : 'proposalBack')}</Button>
      <Button variant="primary" disabled={busy || stale || status === 'proposalBlocked' || (!!locks.length && !confirmed)}
        onClick={() => { void save() }}>{t(busy ? 'proposalSaving' : branch ? 'proposalFork' : 'proposalConfirm')}</Button>
    </>}>
    <div className={css.summary}>
      {base && <span className={tab.label}>{t(branch ? 'proposalDerived' : 'proposalVersion', { version: base.revision })}</span>}
      <div className={tab.difference}>
        {fields.filter(key => choices[key] || before[key] || others.includes(key)).map(key => <div className={css.change} key={key}>
          <span className={tab.label}>{t(key)}</span>
          <div>{changes.includes(key) && before[key] && <span className={tab.label}>{display(before, key)} → </span>}
            {display(choices, key)}
            {concurrent && others.includes(key) && <div className={tab.label}>{t('proposalConcurrent', {
              version: concurrent.revision, value: display(concurrent.choices, key),
            })}</div>}
          </div>
        </div>)}
      </div>
      <div className={css.evidence}><Requirements t={t} result={result} /></div>
      {!!locks.length && <Checkbox checked={confirmed} disabled={busy} onChange={confirm}
        label={t('proposalUnlock', { fields: locks.map(key => t(key)).join(' · ') })} />}
      {stale && <div role="alert">{t('proposalStale')}</div>}
      {!stale && status && !busy && <div role="alert">{t(status)}</div>}
    </div>
  </Modal>
}
