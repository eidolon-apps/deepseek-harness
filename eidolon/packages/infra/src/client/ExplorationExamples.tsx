/** Localized examples illustrate a single change without supplying materials or setting preferences. */
import { useId, useMemo, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { examplePreview } from './ExamplePreview.tsx'
import type { NS } from './locales.ts'
import css from './Exploration.module.css'
import tab from './TrainingTab.module.css'

const topics = {
  Routing: ['Accuracy', 'Labels', 'VerifyChange'],
  Retail: ['Stockout', 'Weekly', 'Campaign'],
  Preference: ['Unranked', 'Ranked', 'Tie'],
  Sound: ['Days', 'Intervals'],
  Forecast: ['Early', 'Late'],
  Review: ['Tuned', 'Unseen'],
  Dispatch: ['History', 'Simulator'],
} as const

/** The example to open from a conversation starter. */
export type ExampleTopic = keyof typeof topics

/** The exact question added to the draft, including its original topic and condition. */
export interface AppliedExample {
  topic: ExampleTopic
  option: typeof topics[ExampleTopic][number]
  question: string
}

const keys = Object.keys(topics) as ExampleTopic[]
// A topic-only row wins ties with its conditions so a broad match can keep the user's choice.
const entries = keys.flatMap(topic => [undefined, ...topics[topic]].map(option => ({ topic, option })))

interface Browser {
  query: string
  followSearch: boolean
  selected: ExampleTopic
  choices: { [K in ExampleTopic]?: typeof topics[K][number] }
}

/**
 * @param props - The starting example, current preferences and explicit inclusion choice.
 * @returns The active browser and the draft text available for the displayed condition.
 */
export function useExamples({ t, active, initialTopic, applied, preferences, valid, include, onInclude }: PropsLocale<typeof NS> & {
  active: boolean
  initialTopic: ExampleTopic | undefined
  applied?: AppliedExample | undefined
  preferences: { current: string; addition: string } | undefined
  valid: boolean
  include: string | undefined
  onInclude(value: string | undefined): void
}) {
  const [{ query, followSearch, selected, choices }, browse] = useState<Browser>(() => ({
    query: '', followSearch: false, selected: initialTopic ?? applied?.topic ?? 'Routing',
    choices: applied ? { [applied.topic]: applied.option } : {},
  }))
  const [collapsed, collapse] = useState(!!initialTopic || !!applied)
  const toggle = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const index = useMemo(() => new TextSearchIndex(entries, ({ topic, option }) => ({
    fuzzy: [t(`example${topic}Problem`), t(`example${topic}Material`), t(`example${topic}Method`), option && t(`example${option}`)],
    substring: [t(`example${topic}Context`), option && t(`example${option}Effect`), option && t(`example${option}Text`)],
  })), [t])
  if (!active) return
  // Matching all terms within one condition keeps unrelated pieces of evidence out of the preview.
  const results = index.search(query)
  const label = query.trim().toLowerCase()
  const exact = results.filter(({ option }) => option && t(`example${option}`).toLowerCase() === label)
  const groups = Map.groupBy(exact.length ? exact : results, row => row.topic)
  const visible = Array.from(groups, ([key, matches]) => {
    const match = matches[0]!.option
    const saved = choices[key]
    const preferred = !followSearch && selected === key ? saved : match
    return { key, option: preferred ?? saved ?? topics[key][0], match }
  })
  const current = visible.find(row => !followSearch && row.key === selected) ?? visible[0]
  const topic = current?.key
  const option = current?.option
  const question = option && t(`example${option}Text`)
  const alreadyAdded = !!question && question === applied?.question
  const preview = valid && question ? examplePreview({
    t, question, preferences, include, onInclude, alreadyAdded,
  }) : undefined
  const choose = (key: ExampleTopic, condition: AppliedExample['option']) => {
    browse({ query, followSearch: false, selected: key, choices: { ...choices, [key]: condition } })
    collapse(true)
    onInclude(undefined)
  }
  const compact = collapsed && visible.length > 1
  const content = <div className={css.columns}>
    <section className={css.catalog} data-compact={compact || undefined} data-single={visible.length === 1 || undefined}>
      <div className={tab.field}>
        <input className={css.exampleSearch} type="search" aria-label={t('exampleSearch')} value={query} autoComplete="off"
          placeholder={t('exampleSearch')} onChange={event => {
            const value = event.currentTarget.value
            browse({ query: value, followSearch: !!value.trim(), selected, choices })
            if (value.trim()) collapse(false)
            onInclude(undefined)
          }} />
      </div>
      <div className={css.exampleMeta}>
        <span className={css.count} role="status">{t('exampleCount', { count: visible.length })}</span>
        {visible.length > 3 && <span className={css.scrollHint}>{t('exampleScroll')}</span>}
        {topic && visible.length > 1 && <Button className={css.topicToggle} ref={toggle}
          aria-expanded={!compact} aria-controls={listId} onClick={() => { collapse(!compact) }}>
          {compact && <span className={tab.heading}>{t(`example${topic}Problem`)}</span>}
          <span className={css.toggleLabel}>
            {compact ? t('exampleSwitch', { count: visible.length }) : t('exampleCollapse')}
          </span>
        </Button>}
      </div>
      <div className={css.topics} key={query} id={listId}>
        {visible.map(({ key, option: condition, match }) => <Button key={key} className={css.option}
          aria-pressed={key === topic} onClick={() => {
            toggle.current?.focus({ preventScroll: true })
            choose(key, match ?? condition)
          }}>
          <span className={tab.heading}>{t(`example${key}Problem`)}</span>
          {match && <span className={tab.label}>{t('exampleMatch', { condition: t(`example${match}`) })}</span>}
          {!match && <span className={`${tab.label} ${css.topicDetail}`}>{t('preference', {
            label: t(`example${key}Material`), value: t(`example${key}Method`),
          })}</span>}
        </Button>)}
      </div>
    </section>
    {!topic && <span role="status" className={tab.label}>{t('exampleEmpty')}</span>}
    {topic && option && <section className={`${css.summary} ${css.exampleSummary}`}>
      <h3 className={tab.heading}>{t(`example${topic}Context`)}</h3>
      <div className={css.row}>
        {topics[topic].map(key => <Button key={key} className={css.condition} aria-pressed={option === key}
          onClick={() => { choose(topic, key) }}>{t(`example${key}`)}</Button>)}
      </div>
      <div className={css.field} aria-live="polite">
        <div className={css.effect}>
          <span className={css.impact}>{t('exampleImpact')}</span>
          {t(`example${option}Effect`)}
        </div>
        {!valid && <span role="alert">{t('exploreInvalid')}</span>}
        {preview?.content}
      </div>
    </section>}
  </div>
  const addition = preview?.includesQuestion && topic && option && question ? { topic, option, question } : undefined
  return { content, text: preview?.text, applied: addition, alreadyAdded: !!preview && alreadyAdded }
}
