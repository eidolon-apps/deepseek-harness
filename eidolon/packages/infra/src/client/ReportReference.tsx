/** Only aggregate figures and their record identifiers enter a report quote. */
import { useState } from 'react'
import { Button, IconQuoteOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonPlan, EidolonTrainingSnapshot, EidolonWorkItem } from '../shared/training.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'
import { pairedBaseline } from './Scores.tsx'
import css from './Chat.module.css'

type Props = PropsLocale<typeof NS> & { prepareDraft: PrepareDraft; address: string } & (
  | { value: Extract<EidolonTrainingSnapshot, { state: 'ready' }> }
  | { item: EidolonWorkItem; plan: EidolonPlan }
)

function evidence(props: Props) {
  const { t, address } = props
  const cite = (title: string, detail: string, source: string) => {
    const body = title + ' · ' + detail
    return { quote: body + '\n' + source, quoteSummary: { body, detail: source } }
  }
  if ('item' in props) {
    const { plan, item: { id, version, deliverable, report } } = props
    const { result } = props.item
    if (result) {
      const detail = [t('experimentFiles', { files: result.files.length, metrics: result.metrics.length }),
        ...result.metrics.map(row => row.name + ' = ' + String(row.value)),
        result.missing.length && t('missingOutputs', { names: result.missing.join(', ') })].filter(Boolean).join(' · ')
      return { revision: plan.revision, ownerId: plan.ownerId, address,
        ...cite(t('programMetrics'), detail, [t('itemVersion', { id, version }), result.run, result.digest].join(' · ')) }
    }
    if (!report) return
    const { rows, kept, conflicts, duplicates, missing, wrong, compared } = report
    const label = t(deliverable === 'baseline' ? 'baselineQuote' : 'qualityQuote', { version })
    const detail = compared !== undefined && wrong !== undefined
      ? t('comparedQuote', { compared, wrong })
      : t('cleanedQuote', { rows, kept, duplicates, conflicts, missing })
    return { revision: plan.revision, ownerId: plan.ownerId, address, ...cite(label, detail, id) }
  }
  const { value } = props
  const { selected, learning, record } = value
  if (!selected) return
  const assessment = learning?.evaluation
  const reference = { ownerId: record.id, address, runId: selected.id, version: selected.version, scoring: assessment?.scoring }
  if (assessment?.run === selected.id) {
    const { whole, critical, rows, verdict } = assessment
    const decision = { blocked: 'learningBlocked', inconclusive: 'learningInsufficient', passed: 'learningPassed' } as const
    const detail = t('evaluationQuote', {
      rows, base: whole.baseline, candidate: whole.candidate, eligible: critical.eligible,
      before: critical.baseline, after: critical.candidate, verdict: t(decision[verdict]),
    })
    return { ...reference, ...cite(t('evaluationTitle', { version: selected.version }), detail, selected.id) }
  }
  const report = selected.acceptance
  if (!report) return
  const pair = pairedBaseline(report, selected.baseline)
  const { value: score, metric, errors, of, verdict } = report
  const student = score === null ? t('unmeasured') : t('value', { value: score, errors, of })
  const detail = [
    t(learning ? 'learningInternal' : 'acceptance'), t(metric),
    pair && t('baseline') + ' ' + t('value', { value: pair.baseline, errors: pair.base.errors, of: pair.base.of }),
    t('learningCandidate') + ' ' + student, pair && t('maximum', { max: pair.limit }),
    t(learning ? 'learningVerdict' : 'verdict', { verdict: t(verdict) }),
  ].filter(Boolean).join(' · ')
  return { ...reference, ...cite(t('runQuote', { version: selected.version }), detail, selected.id) }
}

/**
 * @param props - report visible in the currently authorized training resource.
 * @returns a preview of the evidence alone or with a suggested question. Neither sends a message.
 */
export function ReportReference(props: Props) {
  const [draft, show] = useState<ReturnType<PrepareDraft>>()
  const selection = evidence(props)
  if (!selection) return null
  const { t, prepareDraft } = props
  return <>
    <div className={css.actions}>
      <Button size="sm" variant="outline" icon={<IconQuoteOutlineRegular size={14} />}
        onClick={() => { show(prepareDraft('', selection)) }}>{t('quoteReport')}</Button>
      <Button size="sm" variant="outline" onClick={() => { show(prepareDraft(t('analyzeQuestion'), selection)) }}>
        {t('analyzeReport')}
      </Button>
    </div>
    <DraftReview t={t} draft={draft} report={value => { show(value === 'added' ? undefined : value) }} />
  </>
}
