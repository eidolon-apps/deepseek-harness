/** One verified result, shared between the selected node and the receipt list. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { selectionKey, type Card } from './canvas-layout.ts'
import { deliveryActions, deliveryIcons, type Delivery } from './delivery.ts'
import { pointLabel } from './ResearchMap.tsx'
import type { NS } from './locales.ts'
import css from './Canvas.module.css'

/** @param props - authorized card and optional navigation back from the receipt list.
 * @returns the same detail and citation controls in both locations.
 */
export function Receipt({ card, t, locate, selected, render }: PropsLocale<typeof NS> & {
  card: Card
  locate?: () => void
  selected: boolean
  render(title: string, header?: (action?: Delivery['action']) => ReactNode): ReactNode
}) {
  const id = useId()
  const element = useRef<HTMLElement>(null)
  const [visible, show] = useState(false)
  const list = !!locate
  useEffect(() => {
    const root = element.current
    if (!root || !list || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => show(!!entry?.isIntersecting), { rootMargin: '360px' })
    observer.observe(root)
    return () => observer.disconnect()
  }, [list])
  useEffect(() => {
    if (list && selected) element.current?.scrollIntoView({ block: 'nearest' })
  }, [list, selected])
  const load = selected || !list || visible || typeof IntersectionObserver === 'undefined'
  const key = selectionKey(card)
  const { title } = pointLabel({ key, card }, t)
  const header = (action?: Delivery['action']) => {
    const Icon = action && deliveryIcons[action]
    return <header className={css.header}>
      <h3 id={id} className={css.handle}>{Icon && <Icon size={16} />}{action ? t(deliveryActions[action]) : title}</h3>
      {card.type === 'result' && card.address.runId && <span className={css.metadata}>{t('showRunId', { id: card.address.runId })}</span>}
    </header>
  }
  const delivery = card.address.kind === 'delivery' && load
  return <article ref={element} data-position={key} aria-labelledby={card.address.kind === 'delivery' ? id : undefined}
    aria-label={card.address.kind === 'delivery' ? undefined : title} data-kind={card.address.kind}
    className={css.card} data-selected={list && selected} tabIndex={-1}>
    {!delivery && header()}
    {load && render(title, delivery ? header : undefined)}
    {locate && <Button size="sm" onClick={locate}>{t('locatePoint')}</Button>}
  </article>
}
