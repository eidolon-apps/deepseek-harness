/** Read-only observations and verified incoming references share the board, never its write addresses. */
import { Fragment, useEffect, useRef, useState } from 'react'
import { Button, FailureNotice } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ArchiveEntry } from '../shared/archive.ts'
import type { BoardSnapshot } from '../shared/board.ts'
import type { CanvasActions } from './canvas.ts'
import type { EvidenceTarget } from './target.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { archiveLabel } from './ArtifactAction.tsx'
import { AssetPreview, useAssetInsertion, type AssetActions } from './Assets.tsx'
import { materialHint } from './guidance.ts'
import { DraftReview } from './Playground.tsx'
import css from './Canvas.module.css'

type Copy = PropsLocale<typeof NS>
type Board = Extract<BoardSnapshot, { state: 'ready' }>
/** @param entries - newest mentions first. @returns one card per verified result with a return address for each question. */
export function referenceGroups(entries: Board['references']) {
  const groups = Map.groupBy(entries ?? [], entry =>
    entry.asset ? entry.id : entry.id + '/' + entry.citation.messageSeq)
  return Array.from(groups, ([key, rows]) => {
    const { id, asset } = rows[0]!
    const citations = new Map(rows.map(row => [row.citation.messageSeq, row.citation]))
    return { key, id, asset, citations: [...citations.values()] }
  })
}

type Props = Copy & AssetActions & Pick<CanvasActions, 'revealResult' | 'revealCitation' | 'refreshBoard'> & {
  board: Board
  groups: ReturnType<typeof referenceGroups>
  target: EvidenceTarget | undefined
  prepareDraft: PrepareDraft
}
const delivery = { trial: 'deliveryTrial', deploy: 'deliveryDeploy', invoke: 'deliveryInvoke', stop: 'deliveryStop' } as const

function lines(t: Copy['t'], row: ArchiveEntry) {
  const { split, coverage, score, retest } = row
  if (split) return [t('splitCounts', split)]
  if (coverage) return [t('archiveCompareLabels', coverage)]
  if (score) return [t('internalCounts', score)]
  if (retest) return [
    t('independentCounts', { rows: retest.rows, errors: retest.whole.candidate, critical: retest.critical.candidate, eligible: retest.critical.eligible }),
    t('archiveCompare', { baseline: retest.whole.baseline, critical: retest.critical.baseline }),
    t(retest.verdict === 'passed' ? 'learningPassed' : retest.verdict === 'blocked' ? 'learningBlocked' : 'learningInsufficient'),
  ]
  if (row.delivery) return [t(delivery[row.delivery.action])]
  return []
}

/** @param props - this chat's observations. @returns navigable evidence without live run controls. */
export function Evidence({ t, board, groups, target, prepareDraft, addAsset, sourceTitle, openSource, refreshBoard, revealResult, revealCitation }: Props) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const [error, warn] = useState(false)
  const [sourceFailed, failed] = useState<typeof groups[number]['asset']>()
  const [opening, pending] = useState(false)
  const focus = useRef<HTMLElement>(null)
  const lifetime = useRef<AbortController>(undefined)
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => { controller.abort() }
  }, [])
  useEffect(() => {
    if (!target) return
    focus.current?.focus()
    focus.current?.scrollIntoView({ block: 'nearest' })
  }, [target])
  const reveal = async (action: (signal: AbortSignal) => ReturnType<CanvasActions['revealCitation']>) => {
    const signal = lifetime.current?.signal
    if (!signal || signal.aborted) return
    const outcome = await action(signal)
    if (!signal.aborted && outcome !== 'cancelled') warn(outcome !== 'landed')
  }
  const navigate = async (asset: NonNullable<typeof groups[number]['asset']>) => {
    const signal = lifetime.current?.signal
    if (!signal || !openSource || signal.aborted || opening) return
    pending(true)
    failed(undefined)
    const opened = await openSource(asset, signal).catch(() => false)
    if (signal.aborted) return
    pending(false)
    if (!opened) {
      failed(asset)
      refreshBoard()
    }
  }
  const reference = target && 'assetId' in target ? target : undefined
  const message = target ? reference?.messageSeq : groups[0]?.citations[0]?.messageSeq
  const related = groups.filter(row => row.citations.some(citation => citation.messageSeq === message))
  const missing = reference && !related.some(row => row.id === reference.assetId)
  const incomplete = missing || related.some(row => !row.asset)
  const ordered = reference ? [...related, ...groups.filter(row => !related.includes(row))] : groups
  const action = useAssetInsertion(addAsset, target)
  const quote = (asset: NonNullable<typeof groups[number]['asset']>, trial = false) => {
    failed(undefined)
    void action.insert(asset, trial, result => {
      if (result !== 'reuseExpired') return report(result)
      failed(asset)
      refreshBoard()
    })
  }
  const kinds = related.flatMap(row => row.asset ? [row.asset.kind] : [])
  const active = (selected: boolean) => ({ tabIndex: -1, ref: selected ? focus : null, 'data-selected': selected })
  return <section className={css.evidence}>
    {error && <FailureNotice message={t('canvasRevealError')} />}
    {sourceFailed && groups.some(row => row.asset === sourceFailed) && <FailureNotice message={t('reuseExpired')} />}
    {groups.length > 0 && <>
      <h2 className={css.welcome}>{t('referencesTitle')}</h2>
      {incomplete ? <div className={css.referenceNotice}>
        <span role="status">{t('guideIncomplete')}</span>
        <Button size="sm" variant="outline" onClick={() => { refreshBoard() }}>{t('refresh')}</Button>
      </div>
        : kinds.length > 0 && <div className={css.metadata}>
          <strong>{t(reference ? 'guideSelectedMessage' : 'guideLatestMessage', { count: kinds.length })}</strong>
          <div>{t(materialHint(kinds))}</div>
        </div>}
      {groups.some(row => row.asset?.history) && <span className={css.metadata}>{t('reuseArchive')}</span>}
      {ordered.map(({ key, id, citations, asset }, index) => {
        const selected = reference?.assetId === id ? citations.find(row => row.messageSeq === message) : undefined
        const source = asset && sourceTitle?.(asset)
        return <Fragment key={key}>
          {reference && index === related.length && <h3 className={css.otherReferences}>{t('otherReferences')}</h3>}
          <article {...active(!!selected)}>
            {asset && reference && citations.some(row => row.messageSeq === message) && <span className={css.pinned}>{t('includedHere')}</span>}
            {asset ? <AssetPreview t={t} asset={asset} source={source} sent /> : <span className={css.metadata}>{t('reuseUnavailable')}</span>}
            <div className={css.inline}>
              {asset && <Button size="sm" className={css.lead} variant="outline" disabled={action.adding} onClick={() => { quote(asset) }}>{t('quoteReport')}</Button>}
              {citations.map((citation, position) =>
                <Button key={citation.messageSeq} size="sm" variant={citation === selected ? 'outline' : 'ghost'}
                  onClick={() => { void reveal(signal => revealCitation(citation, signal)) }}>
                  {citations.length === 1 ? t('canvasReveal') : t('reuseReturn', { number: citations.length - position })}
                </Button>)}
              {asset?.canTry && asset.trial?.state !== 'unknown' && <Button size="sm" disabled={action.adding} onClick={() => { quote(asset, true) }}>{t('trialAttach')}</Button>}
              {asset && source && openSource && <Button size="sm" disabled={opening} onClick={() => { void navigate(asset) }}>{t('reuseOrigin')}</Button>}
            </div>
          </article>
        </Fragment>
      })}
    </>}
    {board.archive && <>
      <h2 className={css.welcome}>{t('archiveLabel')}</h2>
      <span className={css.metadata}>{t('archiveCaption')}</span>
      {board.archive.map(row => {
        const title = [t(archiveLabel(row)), row.runId].filter(Boolean).join(' · ')
        const facts = lines(t, row)
        return <article key={row.resultSeq} {...active(!!target && 'resultSeq' in target && target.resultSeq === row.resultSeq)}>
          <strong>{title}</strong>
          {facts.length ? facts.map(line => <span key={line}>{line}</span>) : <span className={css.metadata}>{t('archiveOnly')}</span>}
          <div className={css.inline}>
            <Button size="sm" onClick={() => { void reveal(signal => revealResult(row, row.kinds[0]!, signal)) }}>{t('canvasReveal')}</Button>
            {facts.length > 0 && <Button size="sm" variant="outline" onClick={() => {
              report(prepareDraft([t('archiveQuote'), title, ...facts].join('\n')))
            }}>{t('quoteReport')}</Button>}
          </div>
        </article>
      })}
    </>}
    <DraftReview t={t} draft={draft} report={report} />
  </section>
}
