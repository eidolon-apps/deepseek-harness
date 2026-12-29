/** Review a scenario or method in a draft or a versioned local proposal. */
import { useEffect, useId, useMemo, useState } from 'react'
import { Button, Checkbox, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { explorationChanges, explorationSchema, type Exploration } from '../shared/exploration.ts'
import { choiceId, explorationCatalog, relatedChoices, type ExplorationAxis } from '../shared/exploration-catalog.ts'
import type { ExplorationResult } from '../shared/board.ts'
import { fields, preferencePrompt } from './ProposalReference.ts'
import { ProposalReview, Requirements, type ProposalOptions } from './ProposalReview.tsx'
import type { NS } from './locales.ts'
import css from './Exploration.module.css'
import tab from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
type Lock = NonNullable<Exploration['locked']>[number]
type Field = Exclude<keyof Exploration, 'locked'>
const axes = ['scenario', 'method'] as const
const stages = explorationSchema.shape.stage.unwrap().options

function options(t: Copy['t'], axis: ExplorationAxis, other: string | undefined) {
  const related = relatedChoices(axis, axis === 'scenario' ? { method: other } : { scenario: other })
  const rows = explorationCatalog[axis].map(item => ({
    id: item.id, label: t(item.id), aliases: item.aliases, hint: t(`${item.id}Hint` as const),
    related: related.includes(item.id),
  }))
  rows.sort((a, b) => Number(b.related) - Number(a.related))
  const index = new TextSearchIndex(rows, row => ({ fuzzy: [row.label, row.id, ...row.aliases], substring: [row.hint] }))
  return { rows, index, related }
}

/**
 * @param props - initial direction and local draft commands supplied by the hero or the sidebar.
 * @returns a DSH modal with independently editable preferences and an explicit draft action.
 */
export function ExplorationDialog({ t, initial, previous, close, append, editor, source, base, latest, fork }: Copy & ProposalOptions & {
  initial: ExplorationAxis
  previous: Exploration
  close(): void
  append?(choices: Exploration, text: string): void
}) {
  const [axis, switchAxis] = useState(initial)
  const [filters, search] = useState({ scenario: '', method: '' })
  const [choices, edit] = useState(() => {
    const update = explorationCatalog.updates.find(option => option.id === previous.updates)
    if (!update) return previous
    return { ...previous, updates: t(update.id) }
  })
  const updates = useId()
  const otherKey = axis === 'scenario' ? 'method' : 'scenario'
  const other = choices[otherKey]
  const catalog = useMemo(() => options(t, axis, other), [t, axis, other])
  const query = filters[axis]
  const visible = query.trim() ? catalog.index.search(query) : catalog.rows
  const locked = choices.locked ?? []
  const selected = (key: ExplorationAxis) => explorationCatalog[key].find(row => row.id === choices[key])
  const label = (key: ExplorationAxis) => {
    const item = selected(key)
    if (item) return t(item.id)
    return choices[key] ?? t('exploreMissing')
  }
  const hint = (key: ExplorationAxis) => {
    const item = selected(key)
    if (item) return t(`${item.id}Hint` as const)
    return t('exploreCustomHint')
  }
  const checked = useMemo(() => explorationSchema.safeParse(choices), [choices])
  const [attempt, retry] = useState(0)
  const [reviewing, review] = useState(false)
  const [response, setResponse] = useState<{ forChoices: typeof choices; result: ExplorationResult }>()
  const result = response?.forChoices === choices ? response.result : undefined
  useEffect(() => {
    if (!editor || !checked.success) return
    const request = new AbortController()
    void editor.preview({ choices: checked.data, ...source ? { source } : {} }, request.signal).then(value => {
      if (!request.signal.aborted) setResponse({ forChoices: choices, result: value })
    })
    return () => { request.abort() }
  }, [editor, checked, choices, source, attempt])
  const changed = checked.success && (!base || fork || explorationChanges(base.choices, checked.data).length > 0)
  if (reviewing && editor && checked.success && result?.state === 'ready') {
    return <ProposalReview t={t} editor={editor} source={source} base={base} latest={latest} fork={fork}
      choices={checked.data} result={result} back={() => { review(false) }} close={close} />
  }
  const lock = (key: Lock) => <Checkbox label={t('exploreLock', { field: t(key) })}
    checked={locked.includes(key)} disabled={!choices[key]?.trim()} onChange={active => {
      edit({ ...choices, locked: active ? [...locked, key] : locked.filter(field => field !== key) })
    }} />
  const select = (key: Field, value: string) => {
    const next = { ...choices }
    if (!value) delete next[key]
    else if (key === 'stage') next.stage = stages.find(stage => stage === value)
    else if (key === 'scenario' || key === 'method') next[key] = choiceId(key, value)
    else next[key] = value
    edit(next)
  }
  return <Modal open title={t('exploreTitle')} description={t(append ? 'exploreHint' : 'proposalScope')} closeLabel={t('cancel')}
    className={css.dialog!} contentClassName={css.content!} onClose={close}
    footer={<>
      <Button onClick={close}>{t('cancel')}</Button>
      {append && <Button variant="outline" disabled={!checked.success} onClick={() => {
        if (checked.success) append(checked.data, preferencePrompt(t, checked.data))
      }}>{t('addPreferences')}</Button>}
      {editor && <Button variant="primary" disabled={!changed || result?.state !== 'ready'}
        onClick={() => { review(true) }}>{t(base && !fork ? 'proposalReview' : 'proposalSave')}</Button>}
    </>}>
    <div className={css.columns}>
      <section className={css.catalog}>
        <div className={css.tabs}>
          {axes.map(key => <Button key={key} className={css.tab} aria-pressed={axis === key}
            data-modal-autofocus={key === initial || undefined} onClick={() => { switchAxis(key) }}>
            {t(key === 'scenario' ? 'exploreScenario' : 'exploreMethod')}
          </Button>)}
        </div>
        <div className={css.search}>
          <div className={tab.field}>
            <input type="search" aria-label={t('searchOrType')} value={query} autoComplete="off"
              placeholder={t(axis === 'scenario' ? 'exploreScenarioSearch' : 'exploreMethodSearch')}
              onChange={event => { search({ ...filters, [axis]: event.currentTarget.value }) }} />
          </div>
          <Button size="sm" variant="outline" disabled={!query.trim() || locked.includes(axis)}
            onClick={() => { select(axis, query.trim()) }}>{t('exploreCustom')}</Button>
        </div>
        {locked.includes(axis) && <span className={tab.label}>{t('exploreLocked')}</span>}
        {!query.trim() && catalog.related.length > 0 && <span className={tab.label}>
          {t('exploreRelated', { choice: label(otherKey) })}
        </span>}
        <div key={axis + query} className={css.results}>
          {!visible.length && <span className={tab.label}>{t('exploreEmpty')}</span>}
          {visible.map(row => <Button key={row.id} className={css.option} aria-pressed={choices[axis] === row.id}
            disabled={locked.includes(axis)} onClick={() => { select(axis, row.id) }}>
            <span className={tab.heading}>{row.label}</span>
            <span className={tab.label}>{row.hint}</span>
          </Button>)}
        </div>
        {choices[axis] && <Button variant="outline" onClick={() => { switchAxis(otherKey) }}>
          {t(axis === 'scenario' ? 'exploreAlternatives' : 'exploreUseCases')}
        </Button>}
      </section>
      <section className={css.summary}>
        <h3 className={tab.heading}>{t('explorePicked')}</h3>
        {axes.map(key => <div className={css.field} key={key}>
          <div className={css.row}>
            <Button size="sm" className={css.value} variant="outline" onClick={() => { switchAxis(key) }}>
              {t('preference', { label: t(key), value: label(key) })}
            </Button>
            {choices[key] && <Button size="sm" disabled={locked.includes(key)}
              onClick={() => { select(key, '') }}>{t('exploreClear', { field: t(key) })}</Button>}
          </div>
          {choices[key] && lock(key)}
        </div>)}
        {(['goal', 'materials'] as const).map(key => <label key={key} className={tab.field}>{t(key)}
          <input value={choices[key] ?? ''} placeholder={t(key === 'goal' ? 'goalExample' : 'materialsExample')}
            autoComplete="off" onChange={event => { select(key, event.currentTarget.value) }} />
        </label>)}
        <label className={tab.field}>{t('stage')}
          <select value={choices.stage ?? ''} onChange={event => { select('stage', event.currentTarget.value) }}>
            <option value="">{t('exploreMissing')}</option>
            {stages.map(stage => <option value={stage} key={stage}>{t(stage)}</option>)}
          </select>
        </label>
        <details className={tab.details} open={!!(previous.baseModel || previous.updates)}>
          <summary>{t('exploreAdvanced')}</summary>
          <div className={css.field}>
            <label className={tab.field}>{t('baseModel')}
              <input placeholder={t('optional')} value={choices.baseModel ?? ''} autoComplete="off"
                disabled={locked.includes('baseModel')} onChange={event => { select('baseModel', event.currentTarget.value) }} />
            </label>
            {choices.baseModel && lock('baseModel')}
            <div className={css.field}>
              <label className={tab.field}>{t('updates')}
                <input value={choices.updates ?? ''} list={updates} autoComplete="off" disabled={locked.includes('updates')}
                  placeholder={t('updateExample')} onChange={event => { select('updates', event.currentTarget.value) }} />
              </label>
              <datalist id={updates}>{explorationCatalog.updates.map(row => <option key={row.id} value={t(row.id)} />)}</datalist>
              {choices.updates && lock('updates')}
            </div>
          </div>
        </details>
        <div className={css.evidence} role="status">
          <span className={tab.heading}>{t('exploreEvidence')}</span>
          {choices.scenario && <span>{hint('scenario')}</span>}
          {choices.stage === 'compare' ? <span>{t('exploreEval')}</span>
            : choices.method && <span>{hint('method')}</span>}
          {!editor || !checked.success ? <span className={tab.label}>{t('exploreCheck')}</span>
            : !result ? <span className={tab.label}>{t('proposalPending')}</span>
            : result.state === 'ready' ? <Requirements t={t} result={result} />
            : <div className={css.row}>{t(append ? 'proposalFailed' : 'proposalBlocked')}
              <Button size="sm" onClick={() => { setResponse(undefined); retry(value => value + 1) }}>{t('retry')}</Button>
            </div>}
        </div>
        {!checked.success && fields.some(key => choices[key]) && <div role="alert">{t('exploreInvalid')}</div>}
      </section>
    </div>
  </Modal>
}
