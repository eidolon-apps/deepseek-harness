/** Cross-Session references are inert until the user sends a reviewed draft. */
import { useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionGenerationState } from '@deepseek-ai/dsh-client-connection/client'
import type { ResourceProvider, UseResource } from '@deepseek-ai/dsh-client-resources/client'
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

/** @param t - locale. @param asset - publication. @returns a version label with the evaluation scope. */
export function assetTitle(t: Copy['t'], asset: ReusableAsset) {
  return titleFor(t, asset, false)
}

function titleFor(t: Copy['t'], asset: ReusableAsset, previous: boolean) {
  const scope = asset.summary?.type
  const label = scope === 'independent' ? 'artifactIndependent' : scope === 'internal' ? 'artifactEvaluation' : labels[asset.kind]
  const version = t('canvasVersion', { version: asset.version })
  const name = asset.history ? t('archiveLabel') + ' ' + new Date(asset.created).toLocaleDateString() : asset.title
  if (previous) return [t(label), name, version, asset.run].filter(Boolean).join(' · ')
  const chars = Array.from(name)
  const short = chars.length > 32 ? chars.slice(0, 32).join('') + '…' : name
  return [t(label), version, asset.run, short].filter(Boolean).join(' · ')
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
    <div className={css.reportTitle}>
      <strong className={css.heading} title={asset.title}>{source
        ? [t(labels[asset.kind]), t('canvasVersion', { version: asset.version })].join(' · ')
        : assetTitle(t, asset)}</strong>
      {source && <span>{t('reuseFrom', { source })}</span>}
      <time className={css.label} dateTime={asset.created}>{new Date(asset.created).toLocaleString()}</time>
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
      {source && asset.run && <div className={css.label}>{t('showRunId', { id: asset.run })}</div>}
      {source && !asset.history && <div>{asset.title}</div>}
      {!sent && text && asset.kind === 'model' && <span>{text}</span>}
      <details className={css.details}>
        <summary>{t(sent ? 'reuseTechnical' : 'reuseExact')}</summary>
        <pre className={css.technical}>{sent ? assetBody(asset) : chip(t, asset).clipboardText}</pre>
      </details>
    </details>
  </div>
}

/** @param ctx - client scope. @param connection - active Host.
 * @returns the serializer that rechecks the source and preview immediately before submission.
 */
export function assetSource(ctx: Context, connection: ConnectionGenerationState): InputTriggerSource {
  const t = ctx.locale.bind(NS)
  return {
    name: SOURCE, trigger: '@', candidates: async () => [], onPick: () => undefined,
    codec: {
      clipboardText: ref => /^[a-f0-9]{64}\n/u.test(ref) ? ref.slice(64) : '',
      async serialize(ref, signal) {
        const attempt = draftSubmission(ctx, connection, signal)
        if (!attempt) throw new Error(t('reuseExpired'))
        const history = assetMentions(ref).next().value?.history
        const result = await ctx.remote.eidolonTraining.assets({ sessionId: attempt.sessionId, ...history && { history } }, signal)
        const asset = result.ok && result.value.state === 'ready' && result.value.assets.find(row => row.id === ref.split('\n', 1)[0])
        if (!asset || !attempt.current()) throw new Error(t('reuseExpired'))
        const current = chip(t, asset)
        const expected = current.ref === ref ? current : chip(t, asset, true)
        const sent = attempt.before.occurrences.find(row => row.source === SOURCE && row.ref === ref)
        if (!sent || expected.ref !== ref || sent.clipboardText !== expected.clipboardText
          || (sent.label !== expected.label && sent.label !== titleFor(t, asset, true))) throw new Error(t('reuseExpired'))
        return expected.clipboardText
      },
    },
  }
}

/** The host never receives a write command from this picker. */
export interface AssetActions {
  openSource?(asset: ReusableAsset, signal: AbortSignal): Promise<boolean>
  sourceTitle?: ((asset: ReusableAsset) => string | undefined) | undefined
  addAsset(asset: ReusableAsset, trial?: boolean): 'added' | 'duplicate' | 'draftBlocked' | 'quoteOnly' | 'finishDiscussion'
}

/** @param ctx - active plugin. @param sessionId - receiving Session. @returns draft insertion and explicit source navigation. */
export function assetActions(ctx: Context, sessionId: SessionId): AssetActions {
  return {
    async openSource(asset, signal) {
      const { sourceSessionId, history } = asset
      if (!sourceSessionId || signal.aborted) return false
      const binding = currentBinding(ctx, sessionId)
      if (!binding) return false
      const result = await ctx.remote.eidolonTraining.assets({ sessionId, ...history && { history } }, signal)
      if (!result.ok || result.value.state !== 'ready' || signal.aborted || currentBinding(ctx, sessionId) !== binding) return false
      const match = result.value.assets.find(item => item.id === asset.id && item.sourceSessionId === sourceSessionId)
      if (!match || assetBody(match) !== assetBody(asset) || !ctx.sessions.list.getSnapshot().byId[sourceSessionId]) return false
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
    addAsset(asset, trial) {
      const binding = currentBinding(ctx, sessionId)
      const input = binding?.ctx.get('conversation')?.input
      if (!binding || !input) return 'draftBlocked'
      const editor = input.for(binding.ctx)
      if (!editor.canInsertReferences()) return 'draftBlocked'
      const state = editor.state.getSnapshot()
      if (state.phase !== 'plain') return 'draftBlocked'
      if (state.occurrences.some(o => o.source === SOURCE && o.ref.startsWith(asset.id + '\n'))) return 'duplicate'
      if (trial && (!asset.canTry || asset.trial?.state === 'unknown' || state.draft.trim() || state.occurrences.length || state.attachmentIds.length)) return 'finishDiscussion'
      const t = ctx.locale.bind(NS)
      if (!editor.addReferences([chip(t, asset)])) return 'draftBlocked'
      if (!showConversation(ctx, sessionId)) editor.focus()
      if (trial && input.requestDraftInitialization(binding, {
        prompt: t('trialAsk', { version: asset.version, run: asset.run }) + '\n', whenDraftExists: 'append',
      }) !== 'applied') return 'quoteOnly'
      return 'added'
    },
  }
}

/** @param props - visible receiving Session. @returns a picker with a preview of exactly what will be sent. */
export function AssetPicker({ t, sessionId, useResource, addAsset, sourceTitle, close }: Copy & AssetActions & {
  sessionId: SessionId; useResource: UseResource; close(): void
}) {
  const [history, include] = useState(false)
  const { value, status } = useResource<'eidolon-assets'>(PREFIX + encodeURIComponent(sessionId) + (history ? '/history' : ''))
  const [id, select] = useState<string>()
  const [kind, filter] = useState<ReusableAsset['kind']>()
  const [error, report] = useState<Exclude<ReturnType<AssetActions['addAsset']>, 'added'>>()
  const [added, remember] = useState<string[]>([])
  const describe = (asset: ReusableAsset) => [sourceTitle?.(asset), assetTitle(t, asset), asset.title, summary(t, asset)].filter(Boolean).join(' · ')
  const assets = status === 'live' && value?.state === 'ready' ? value.assets : undefined
  const [search, query] = useState('')
  const matches = assets?.filter(row => (!kind || kind === row.kind)
    && describe(row).toLowerCase().includes(search.trim().toLowerCase())) ?? []
  const selected = matches.find(row => row.id === id)
  const runKey = (asset: ReusableAsset) => JSON.stringify([asset.sourceSessionId, asset.kind, asset.version])
  const counts = new Map<string, number>()
  for (const asset of matches) {
    const key = runKey(asset)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const insert = (more: boolean, trial = false) => {
    if (!selected) return
    const result = trial ? addAsset(selected, true) : addAsset(selected)
    if (result !== 'added') return report(result)
    if (!more) return close()
    remember(items => [...items, selected.id])
    select(undefined)
    report(undefined)
  }
  return <Modal open className={css.assetDialog!} contentClassName={css.assetContent!} title={t('reuseAssets')} description={t('reuseHint')} closeLabel={t('cancel')} onClose={close}
    footer={<div className={css.assetActions}>
      <Button onClick={close}>{t(added.length ? 'reuseDone' : 'cancel')}</Button>
      {matches.length > 1 && <Button variant="outline" disabled={!selected} onClick={() => { insert(true) }}>{t('reuseMore')}</Button>}
      {selected?.canTry && selected.trial?.state !== 'unknown' && !added.length &&
        <Button variant="outline" onClick={() => { insert(false, true) }}>{t('trialAttach')}</Button>}
      <Button variant="primary" disabled={!selected} onClick={() => { insert(false) }}>{t('reuseAdd')}</Button>
    </div>}>
    <Checkbox label={t('searchHistory')} checked={history} onChange={checked => {
      include(checked); select(undefined); report(undefined)
    }} />
    {status === 'loading' ? <div role="status">{t('loading')}</div>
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
                  <strong>{source || asset.title || t('archiveLabel')}</strong>
                  {included ? <Tag tone="neutral">{t('addedChoice')}</Tag>
                    : asset.serviceName ? <Tag tone="success">{t('alreadyPublished')}</Tag>
                    : asset.canTry && asset.trial?.state !== 'unknown' && <Tag tone="info">{t('trialEligible')}</Tag>}
                </span>
                <span title={asset.title}>{t(labels[asset.kind])} · {t('canvasVersion', { version: asset.version })}
                  {asset.run && (counts.get(runKey(asset)) ?? 0) > 1 &&
                    ' · ' + asset.run}
                </span>
                {facts && <span className={css.label}>{facts}</span>}
              </span>
              <time className={css.label} dateTime={asset.created}>{new Date(asset.created).toLocaleDateString()}</time>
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
