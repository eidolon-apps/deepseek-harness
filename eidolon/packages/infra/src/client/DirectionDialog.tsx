/** Review a question tied to one authorized publication or inspection. */
import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DirectionSet } from './directions.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import css from './DirectionDialog.module.css'
import tab from './TrainingTab.module.css'

type Draft = ReturnType<PrepareDraft>
type Props = PropsLocale<typeof NS> & {
  source: string
  directions: DirectionSet
  /** Capture a preview without changing the input until the user confirms. */
  prepare(prompt: string): Draft
  close(): void
} & (
  | { verify(signal: AbortSignal): Promise<boolean>; expired(): void }
  | { verify?: never; expired?: never }
)

/**
 * @param props - The source, its scope and optional cross-chat access check.
 * @returns A single preview. Its owner remounts it when the source or editor changes.
 */
export function DirectionDialog({ t, source, directions, prepare, close, verify, expired }: Props) {
  const [selection, select] = useState<{ prompt: string; draft: Draft }>()
  const [checking, pending] = useState(false)
  const request = useRef<AbortController>(undefined)
  // Revoke the pending confirmation as soon as the selected source leaves the screen.
  useLayoutEffect(() => () => { request.current?.abort() }, [])
  const cancel = () => {
    request.current?.abort()
    close()
  }
  const draft = selection?.draft
  const preview = typeof draft === 'object' ? draft : undefined
  const replace = preview?.replace
  const confirm = async (apply: () => Extract<Draft, string>) => {
    if (!selection || request.current) return
    if (verify) {
      const controller = new AbortController()
      request.current = controller
      pending(true)
      const valid = await verify(controller.signal).catch(() => false)
      if (controller.signal.aborted) return
      request.current = undefined
      pending(false)
      if (!valid) return expired()
    }
    const result = apply()
    if (result === 'added') close()
    else select({ prompt: selection.prompt, draft: result })
  }
  const hint = preview?.reference ? t('directionCite', { name: preview.reference }) : t('directionKeep')
  return <Modal open title={t('directionTitle')} closeLabel={t('cancel')} onClose={cancel}
    className={tab.assetDialog!} contentClassName={tab.assetContent!}
    footer={<div className={replace ? css.replaceActions : tab.assetActions}>
      <Button onClick={cancel}>{t('cancel')}</Button>
      <Button variant={replace ? 'outline' : 'primary'} disabled={!preview || checking}
        onClick={() => { if (preview) void confirm(preview.confirm) }}>
        {t(replace ? 'materialKeepBoth' : 'exampleAppend')}
      </Button>
      {replace && <Button variant="primary" disabled={checking}
        onClick={() => { void confirm(replace.confirm) }}>{t('materialReplace')}</Button>}
    </div>}>
    <section className={css.record}>
      <span className={css.source}>{source}</span>
      <strong>{directions.evidence.split(' · ').map((fact, index) =>
        <span className={css.fact} key={index}>{index > 0 && ' · '}{fact}</span>)}</strong>
      <span>{directions.limit}</span>
    </section>
    <div className={css.prompts} role="group" aria-label={t('questionIdeas')}>
      {directions.choices.map(({ label, prompt }) =>
        <Button key={label} className={css.choice} aria-pressed={selection?.prompt === prompt}
          disabled={checking} onClick={() => { select({ prompt, draft: prepare(prompt) }) }}>
          <span className={css.title}>{label}</span>
          <span>{prompt}</span>
        </Button>)}
    </div>
    {replace && <div className={css.previous}>
      <span className={tab.label}>{t('materialPrevious')}</span>
      <div>{replace.previous}</div>
    </div>}
    <div role="status" className={css.hint}>
      {checking && t('directionVerifying')}
      {!checking && !draft && t('directionChoose')}
      {!checking && typeof draft === 'string' && t(draft)}
      {!checking && preview && (replace ? t('materialReplaceHint') : hint)}
    </div>
  </Modal>
}
