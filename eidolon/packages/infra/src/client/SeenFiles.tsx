/** Files the AI has looked at. One closed line stands for all of them, because a look decides nothing. */
import { IconDataOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DataLook } from '../shared/training.ts'
import { FileName } from './FileName.tsx'
import type { NS } from './locales.ts'
import type { Figures } from './trial-view.ts'
import css from './Trials.module.css'

/**
 * @param props - recorded looks, newest first. `open` lists the files at once, before any trial exists or when a link names one of them.
 * @returns a disclosure, or nothing before the first look.
 */
export function SeenFiles({ t, looks, open, figures }: PropsLocale<typeof NS> & { looks: readonly DataLook[]; open: boolean; figures: Figures }) {
  const files = [...Map.groupBy(looks, look => look.file)]
  const names = files.map(([file]) => file)
  const [first] = names
  if (!first) return null
  return <details className={css.seen} open={open}>
    <summary><IconDataOutlineRegular size={16} /><span>{t('seenTitle')}</span>
      <span className={css.quiet}>{files.length === 1 ? <FileName path={first} among={names} /> : t('seenCount', { count: files.length })}</span></summary>
    <ul className={css.seenFiles}>{files.map(([file, of]) => {
      // Each look checks other columns, so the newest count of each kind applies as long as the file is the same. A filtered look counts only part of it.
      const same = of.filter(look => look.digest === of[0]!.digest)
      const whole = same.filter(look => !look.filters)
      const counts = (whole.length ? whole : same).flatMap(look => look.measurements)
      const measured = (name: string) => counts.find(row => row.name === name)?.value
      const rows = measured('rows')
      const empty = measured('emptyCells')
      const conflicts = measured('conflicts')
      const shared = measured('sharedRows')
      const { at } = of[0]!
      return <li key={file} data-file={file} tabIndex={-1}>
        <FileName path={file} among={names} />
        <span className={css.quiet}>{[
          rows !== undefined && t('seenRows', { count: figures.value(rows) }),
          !!empty && t('seenEmpty', { count: figures.value(empty) }),
          !!conflicts && t('seenConflicts', { count: figures.value(conflicts) }),
          !!shared && t('seenShared', { count: figures.value(shared) }),
        ].filter(Boolean).join(' · ')}</span>
        <time className={css.quiet} dateTime={at}>{figures.time(at)}</time>
      </li>
    })}</ul>
  </details>
}
