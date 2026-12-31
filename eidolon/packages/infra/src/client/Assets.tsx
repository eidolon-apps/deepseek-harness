/** Cross-Session references are inert until the user sends a reviewed draft. */
import { useLayoutEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ResourceProvider, UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { Button, Checkbox, FailureNotice, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { assetBody, assetMentions, type AssetList, type ReusableAsset } from '../shared/assets.ts'
import { modelPage } from '../shared/learning.ts'
import { currentBinding, draftSubmission, showConversation } from './binding.ts'
import { deliveryStates } from './delivery.ts'
import { NS } from './locales.ts'
import css from './TrainingTab.module.css'

const SOURCE = 'eidolon-asset'
/** @param occurrence - editor-owned display chip. @returns a local hint only, never a resolved publication. */
export function draftMaterial(occurrence: { source: string; ref: string; clipboardText: string; invalid?: boolean }) {
  if (occurrence.source !== SOURCE || occurrence.invalid) return
  const [marker] = assetMentions(occurrence.clipboardText)
  if (!marker || occurrence.ref !== marker.id + occurrence.clipboardText) return
  for (const kind of ['model', 'dataset', 'evaluation'] as const) {
    if (marker.body.startsWith('{"kind":"' + kind + '"')) return kind
  }
}

const PREFIX = 'dsh-resource://eidolon-assets/session/'
type Copy = PropsLocale<typeof NS>
const labels = { dataset: 'reuseDataset', model: 'reuseModel', evaluation: 'reuseEvaluation' } as const

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-assets': AssetList
  }
}

/** @param ctx - client plugin. @returns the on-demand inventory for the visible picker. */
export function assetProvider(ctx: Context): ResourceProvider<'eidolon-assets'> {
  return {
    protocol: 'eidolon-assets',
    async *open(address, { signal }) {
      const history = address.endsWith('/history')
      const id = address.slice(PREFIX.length, history ? -8 : undefined)
      if (signal.aborted || !address.startsWith(PREFIX) || !id || /[/?#]/u.test(id)) return
      let sessionId: SessionId
      try { sessionId = decodeURIComponent(id) as SessionId } catch (_invalidEncoding) { return }
      const result = await ctx.remote.eidolonTraining.assets({ sessionId, ...history && { history: 'all' as const } }, signal)
      if (!signal.aborted) yield result
    },
  }
}

function assetKind(asset: ReusableAsset) {
  const scope = asset.summary?.type
  return scope === 'independent' ? 'artifactIndependent' : scope === 'internal' ? 'artifactEvaluation' : labels[asset.kind]
}

/** @param t - locale. @param asset - publication. @returns a named result with its run and evaluation scope. */
export function assetTitle(t: Copy['t'], asset: ReusableAsset) {
  const name = asset.history ? t('archiveLabel') : asset.title
  return [name, t(assetKind(asset)), t('reuseVersion', { version: asset.version }), asset.run, new Date(asset.created).toLocaleString()].filter(Boolean).join(' · ')
}

function previousTitle(t: Copy['t'], asset: ReusableAsset, previous: boolean) {
  const label = assetKind(asset)
  const date = new Date(asset.created).toLocaleString()
  const name = asset.history ? t('archiveLabel') + ' ' + new Date(asset.created).toLocaleDateString() : asset.title
  if (previous) return [t(label), name, date, asset.run].filter(Boolean).join(' · ')
  const chars = Array.from(name)
  const short = chars.length > 32 ? chars.slice(0, 32).join('') + '…' : name
  return [t(label), date, asset.run, short].filter(Boolean).join(' · ')
}

function chip(t: Copy['t'], asset: ReusableAsset, legacy = false) {
  const label = assetTitle(t, asset)
  const clipboardText = '\n' + t(!legacy && asset.kind === 'model' ? 'modelContext' : 'reuseEvidence') + '\n[eidolon-asset:' + asset.id + (asset.history ? '/' + asset.history : '') + ']\n' + assetBody(asset) + '\n'
  return { source: SOURCE, label, ref: asset.id + clipboardText, clipboardText }
}

function summary(t: Copy['t'], { summary: facts }: ReusableAsset) {
  switch (facts?.type) {
    case 'split': return [t('splitCounts', facts), facts.comparison && t('archiveCompareLabels', facts.comparison), facts.teacher && t('teacherReminder')].filter(Boolean).join(' · ')
    case 'experiment': return t('experimentFiles', facts)
    case 'clean': return t('cleanCounts', facts)
    case 'report': return t('reportCounts', { compared: facts.compared, wrong: facts.wrong ?? '—' })
    case 'internal': return t('internalCounts', facts)
    case 'independent': return t('independentCounts', facts)
    case 'model': return facts.method
    case undefined: return ''
  }
}

/** @param props - one accessible source version. @returns readable facts with the precise model input on demand. */
export function AssetPreview({ t, asset, source, sent }: Copy & { asset: ReusableAsset; source?: string | undefined; sent?: boolean }) {
  const text = summary(t, asset)
  const page = asset.serviceName && asset.sourceSessionId && asset.run && !asset.history
    ? modelPage(asset.sourceSessionId, asset.run, asset.serviceName) : undefined
  const modelHint = page ? 'existingService' : asset.checkService ? 'checkService'
    : asset.trial?.state === 'unknown' ? 'trialInProgress' : asset.canTry ? 'trialAttachHint'
    : asset.history ? 'reuseModelHint' : 'trialUnavailable'
  return <div className={css.group}>
    <div className={css.assetMeta}>
      <strong className={css.heading}>{asset.title || source || t('archiveLabel')}</strong>
      {source && asset.title && source !== asset.title && <span>{t('reuseFrom', { source })}</span>}
      <span className={css.label}>{t(labels[asset.kind])} · {t('reuseVersion', { version: asset.version })} · <time dateTime={asset.created}>{new Date(asset.created).toLocaleString()}</time></span>
    </div>
    {text && (sent || asset.kind !== 'model') && <span>{text}</span>}
    {!sent && asset.history && <span>{t('historyVerification')}</span>}
    {asset.trial && <div className={css.reportTitle}>
      <Tag tone={asset.trial.state === 'released' ? 'success' : 'neutral'}>{t(deliveryStates[asset.trial.state])}</Tag>
      <span>{t('trialReceipt', { count: asset.trial.rows })}</span>
    </div>}
    {!sent && <span className={css.label}>{t(asset.kind === 'dataset' ? 'reuseDataHint' : asset.kind === 'model' ? modelHint : 'reuseScoreHint')}</span>}
    {!sent && page && <a href={page} target="_blank" rel="noopener noreferrer">{t('directTrial')}</a>}
    <details className={css.details}>
      <summary>{t(sent ? 'reuseSent' : 'reusePreview')}</summary>
      {asset.run && <div className={css.label}>{t('showRunId', { id: asset.run })}</div>}
      {!sent && text && asset.kind === 'model' && <span>{text}</span>}
      <details className={css.details}>
        <summary>{t(sent ? 'reuseTechnical' : 'reuseExact')}</summary>
        <pre className={css.technical}>{sent ? assetBody(asset) : chip(t, asset).clipboardText}</pre>
      </details>
    </details>
  </div>
}

async function resolveChip(ctx: Context, sessionId: SessionId, sent: InputState['occurrences'][number], signal: AbortSignal) {
  const { ref } = sent
  const history = assetMentions(ref).next().value?.history
  const result = await ctx.remote.eidolonTraining.assets({ sessionId, ...history && { history } }, signal)
  const asset = result.ok && result.value.state === 'ready'
    && result.value.assets.find(row => row.id === ref.split('\n', 1)[0] && row.history === history)
  if (!asset) return 'missing'
  const t = ctx.locale.bind(NS)
  const current = chip(t, asset)
  const expected = current.ref === ref ? current : chip(t, asset, true)
  if (expected.ref !== ref || sent.clipboardText !== expected.clipboardText
    || (sent.label !== expected.label && sent.label !== previousTitle(t, asset, true) && sent.label !== previousTitle(t, asset, false))) return 'changed'
  return asset
}

/**
 * @param ctx - client registration scope.
 * @param sessionId - receiving main Session.
 * @param connection - active Host generation.
 * @returns An on-demand summary and a second authorization check for the unchanged draft.
 */
export function materialReader(ctx: Context, sessionId: SessionId, connection: ConnectionGenerationState) {
  return async (draftRev: number, occurrenceId: number, signal: AbortSignal) => {
    const attempt = draftSubmission(ctx, connection, signal)
    if (!attempt || attempt.sessionId !== sessionId || attempt.before.draftRev !== draftRev) return
    const { binding, editor, current } = attempt
    const cwd = binding.session.projections.faceOf('workingDirectory')
    const host = binding.session.projections.faceOf('workingDirectoryHost')
    const folder = cwd.getSnapshot()
    const machine = host.getSnapshot()
    const selected = () => {
      if (!current() || cwd.getSnapshot() !== folder || host.getSnapshot() !== machine
        || ctx.uiSession.pendingInteractions.getSnapshot().has(sessionId)) return
      const session = binding.session.getSnapshot()
      const state = editor.state.getSnapshot()
      if (session.subagent || session.running || session.awaitingFirstTurn || session.pendingSubmissions.length
        || state.phase !== 'plain' || state.queue.length || state.attachmentIds.length || ('hasQuotes' in state && state.hasQuotes)
        || state.occurrences.length !== 1) return
      const row = state.occurrences[0]!
      if (row.occurrenceId !== occurrenceId) return
      const kind = draftMaterial(row)
      if (kind === 'dataset' || kind === 'evaluation') return row
    }
    const read = async (request: AbortSignal) => {
      const row = selected()
      if (!row || request.aborted) return
      const asset = await resolveChip(ctx, sessionId, row, request)
      if (!request.aborted && typeof asset === 'object' && selected()) return asset
    }
    const asset = await read(signal)
    if (!asset) return
    const { title, version, created, sourceSessionId, history, summary } = asset
    const t = ctx.locale.bind(NS)
    return {
      source: [history ? t('archiveLabel') : title, t('reuseVersion', { version })].join(' · '),
      summary,
      async verify(request: AbortSignal) {
        const fresh = await read(request)
        return !!fresh && fresh.sourceSessionId === sourceSessionId && fresh.created === created
      },
    }
  }
}

/** @param ctx - client scope. @param connection - active Host.
 * @param board - refresh published references when the current draft fails its access check.
 * @returns the serializer that rechecks the source and preview immediately before submission.
 */
export function assetSource(
  ctx: Context, connection: ConnectionGenerationState, board: { refresh(id: SessionId): void },
): InputTriggerSource {
  const t = ctx.locale.bind(NS)
  return {
    name: SOURCE, trigger: '@', candidates: async () => [], onPick: () => undefined,
    codec: {
      clipboardText: ref => /^[a-f0-9]{64}\n/u.test(ref) ? ref.slice(64) : '',
      async serialize(ref, signal) {
        const attempt = draftSubmission(ctx, connection, signal)
        if (!attempt) throw new Error(t('reuseExpired'))
        const rows = attempt.before.occurrences.filter(row => row.source === SOURCE)
        const index = rows.findIndex(row => row.ref === ref)
        const sent = rows[index]
        if (!sent) throw new Error(t('draftBlocked'))
        const asset = await resolveChip(ctx, attempt.sessionId, sent, signal)
        if (!attempt.current()) throw new Error(t('draftBlocked'))
        if (asset === 'missing') {
          board.refresh(attempt.sessionId)
          throw new Error(t('reuseSendBlocked', { number: index + 1 }))
        }
        if (asset === 'changed') throw new Error(t('reuseSendChanged', { number: index + 1 }))
        return sent.clipboardText
      },
    },
  }
}

/** The host never receives a write command from this picker. */
export interface AssetActions {
  openSource?(asset: ReusableAsset, signal: AbortSignal): Promise<boolean>
  sourceTitle?: ((asset: ReusableAsset) => string | undefined) | undefined
  addAsset(asset: ReusableAsset, signal: AbortSignal, trial: boolean): Promise<AssetResult>
}

type AssetResult = 'reuseExpired' | 'added' | 'duplicate' | 'draftBlocked' | 'quoteOnly' | 'finishDiscussion'

/** @param ctx - active plugin. @param sessionId - receiving Session.
 * @param connection - active Host. @returns draft insertion and explicit source navigation.
 */
export function assetActions(ctx: Context, sessionId: SessionId, connection: ConnectionGenerationState): AssetActions {
  async function verify(asset: ReusableAsset, signal: AbortSignal) {
    const { history } = asset
    const result = await ctx.remote.eidolonTraining.assets({ sessionId, ...history && { history } }, signal)
    if (!result.ok || result.value.state !== 'ready' || signal.aborted) return
    const match = result.value.assets.find(item => item.id === asset.id && item.sourceSessionId === asset.sourceSessionId && item.history === history)
    if (match && match.created === asset.created && assetBody(match) === assetBody(asset)) return match
  }
  return {
    async openSource(asset, signal) {
      const { sourceSessionId } = asset
      const generation = connection.getSnapshot()
      const binding = currentBinding(ctx, sessionId)
      if (!sourceSessionId || signal.aborted || !binding || !generation || !await verify(asset, signal)) return false
      if (signal.aborted || connection.getSnapshot()?.id !== generation.id || currentBinding(ctx, sessionId) !== binding
        || !ctx.sessions.list.getSnapshot().byId[sourceSessionId]) return false
      const workspace = ctx.get('uiWorkspace') as { openSession(id: SessionId): void } | undefined
      if (!workspace) return false
      workspace.openSession(sourceSessionId)
      return true
    },
    sourceTitle({ sourceSessionId }) {
      if (!sourceSessionId) return
      const title = ctx.sessions.list.getSnapshot().byId[sourceSessionId]?.displayTitle
      if (title !== sourceSessionId) return title
    },
    async addAsset(asset, signal, trial) {
      const attempt = draftSubmission(ctx, connection, signal)
      if (!attempt || attempt.sessionId !== sessionId) return 'draftBlocked'
      const { editor, input, binding, before: state } = attempt
      if (!editor.canInsertReferences()) return 'draftBlocked'
      if (state.phase !== 'plain') return 'draftBlocked'
      if (state.occurrences.some(o => o.source === SOURCE && o.ref.startsWith(asset.id + '\n'))) return 'duplicate'
      if (trial && (!asset.canTry || asset.trial?.state === 'unknown' || state.draft.trim() || state.occurrences.length || state.attachmentIds.length)) return 'finishDiscussion'
      const verified = await verify(asset, signal)
      if (!attempt.current() || !editor.canInsertReferences()) return 'draftBlocked'
      if (!verified || (trial && (!verified.canTry || verified.trial?.state === 'unknown'))) return 'reuseExpired'
      const t = ctx.locale.bind(NS)
      if (!editor.addReferences([chip(t, verified)])) return 'draftBlocked'
      if (!showConversation(ctx, sessionId)) editor.focus()
      if (trial && input.requestDraftInitialization(binding, {
        prompt: t('trialAsk', { run: asset.run }) + '\n', whenDraftExists: 'append',
      }) !== 'applied') return 'quoteOnly'
      return 'added'
    },
  }
}

/** @param add - recheck a selection before inserting it. @param selection - changes cancel a pending edit.
 * @returns one cancellable action per visible picker or list of references.
 */
export function useAssetInsertion(add: AssetActions['addAsset'], selection: object | string | undefined) {
  const request = useRef<AbortController>(undefined)
  const [adding, setAdding] = useState(false)
  useLayoutEffect(() => {
    setAdding(false)
    return () => {
      request.current?.abort()
      request.current = undefined
    }
  }, [selection])
  const insert = async (asset: ReusableAsset, trial: boolean, finish: (result: AssetResult) => void) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setAdding(true)
    let result: AssetResult
    try {
      result = await add(asset, controller.signal, trial)
    } catch (_unavailable) {
      result = 'reuseExpired'
    }
    if (controller.signal.aborted) return
    request.current = undefined
    setAdding(false)
    finish(result)
  }
  return { adding, insert }
}

/** @param props - visible receiving Session. @returns a picker with a preview of exactly what will be sent. */
export function AssetPicker({ t, sessionId, useResource, addAsset, sourceTitle, close }: Copy & AssetActions & {
  sessionId: SessionId; useResource: UseResource; close(): void
}) {
  const [history, include] = useState(false)
  const { value, status } = useResource<'eidolon-assets'>(PREFIX + encodeURIComponent(sessionId) + (history ? '/history' : ''))
  const [id, select] = useState<string>()
  const [kind, filter] = useState<ReusableAsset['kind']>()
  const [error, report] = useState<Exclude<AssetResult, 'added'>>()
  const [added, remember] = useState<string[]>([])
  const describe = (asset: ReusableAsset) => [sourceTitle?.(asset), assetTitle(t, asset), asset.title, summary(t, asset)].filter(Boolean).join(' · ')
  const assets = error !== 'reuseExpired' && status === 'live' && value?.state === 'ready' ? value.assets : undefined
  const [search, query] = useState('')
  const matches = assets?.filter(row => (!kind || kind === row.kind)
    && describe(row).toLowerCase().includes(search.trim().toLowerCase())) ?? []
  const selected = matches.find(row => row.id === id)
  const action = useAssetInsertion(addAsset, selected?.id)
  const insert = (more: boolean, trial = false) => {
    if (!selected) return
    void action.insert(selected, trial, result => {
      if (result !== 'added') return report(result)
      if (!more) return close()
      remember(items => [...items, selected.id])
      select(undefined)
      report(undefined)
    })
  }
  return <Modal open className={css.assetDialog!} contentClassName={css.assetContent!} title={t('reuseAssets')} description={t('reuseHint')} closeLabel={t('cancel')} onClose={close}
    footer={<div className={css.assetActions}>
      <Button onClick={close}>{t(added.length ? 'reuseDone' : 'cancel')}</Button>
      {matches.length > 1 && <Button variant="outline" disabled={action.adding || !selected} onClick={() => { insert(true) }}>{t('reuseMore')}</Button>}
      {selected?.canTry && selected.trial?.state !== 'unknown' && !added.length &&
        <Button variant="outline" disabled={action.adding} onClick={() => { insert(false, true) }}>{t('trialAttach')}</Button>}
      <Button variant="primary" disabled={action.adding || !selected} onClick={() => { insert(false) }}>{t('reuseAdd')}</Button>
    </div>}>
    {error !== 'reuseExpired' && <Checkbox label={t('searchHistory')} checked={history} onChange={checked => {
      include(checked); select(undefined); report(undefined)
    }} />}
    {error === 'reuseExpired' ? <FailureNotice message={t('reusePickAgain')} />
      : status === 'loading' ? <div role="status">{t('loading')}</div>
      : !assets ? <FailureNotice message={t('reuseExpired')} />
      : !assets.length ? <div className={css.label}>{t('reuseEmpty')}</div>
      : <div className={css.group}>
        <div className={css.typeFilter} role="group" aria-label={t('assetActionsLabel')}>
          <Button size="sm" aria-pressed={!kind}
            onClick={() => { filter(undefined); select(undefined); report(undefined) }}>{t('showAllTypes')}</Button>
          {(['dataset', 'model', 'evaluation'] as const).map(type =>
            <Button key={type} size="sm"
              aria-pressed={kind === type} disabled={!assets.some(row => row.kind === type)}
              onClick={() => { filter(type); select(undefined); report(undefined) }}>
              {t(labels[type])}
            </Button>)}
        </div>
        <label className={css.field}>
          <input type="search" value={search} aria-label={t('reuseSearch')} placeholder={t('reuseSearch')}
            onChange={event => { query(event.currentTarget.value); select(undefined); report(undefined) }} />
        </label>
        {matches.length > 0 && <div role="radiogroup" aria-label={t('reuseSelect')} className={css.choices}>
          {matches.map(asset => {
            const source = sourceTitle?.(asset)
            const facts = summary(t, asset)
            const included = added.includes(asset.id)
            return <label key={asset.id} className={css.assetOption} data-selected={id === asset.id}>
              <input type="radio" name="eidolon-choice" value={asset.id} checked={id === asset.id} disabled={included}
                onChange={() => { select(asset.id); report(undefined) }} />
              <span>
                <span className={css.assetTitle}>
                  <strong>{asset.title || source || t('archiveLabel')}</strong>
                  {included ? <Tag tone="neutral">{t('addedChoice')}</Tag>
                    : asset.serviceName ? <Tag tone="success">{t('alreadyPublished')}</Tag>
                    : asset.canTry && asset.trial?.state !== 'unknown' && <Tag tone="info">{t('trialEligible')}</Tag>}
                </span>
                {source && asset.title && source !== asset.title && <span className={css.label}>{t('reuseFrom', { source })}</span>}
                <span className={css.assetFacts}>
                  <span>{t(labels[asset.kind])} · {t('reuseVersion', { version: asset.version })}</span>
                  <time dateTime={asset.created}>{new Date(asset.created).toLocaleString()}</time>
                </span>
                {asset.run && <span className={css.label}>{t('showRunId', { id: asset.run })}</span>}
                {facts && <span className={css.label}>{facts}</span>}
              </span>
            </label>
          })}
        </div>}
        {!matches.length && <div role="status" className={css.label}>{t('reuseNoMatch')}</div>}
        {added.length > 0 && <div role="status" className={css.label}>{t('reuseAdded', { count: added.length })}</div>}
        {selected && <div className={css.highlight}>
          <AssetPreview t={t} asset={selected} source={sourceTitle?.(selected)} />
        </div>}
        {error && <FailureNotice message={t(error === 'quoteOnly' ? 'attachOnly' : error)} />}
      </div>}
  </Modal>
}
