/** A picture, sound or video that a program saved, shown where its answer belongs. */
import { useEffect, useState } from 'react'
import { ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TrialMedia } from '../shared/media.ts'
import type { NS } from './locales.ts'
import css from './Trials.module.css'

type Copy = PropsLocale<typeof NS>

/** @returns an address of the bytes for as long as they are on screen. */
function useObjectUrl(data: Uint8Array | undefined, type: string): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!data) return
    const made = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type }))
    setUrl(made)
    return () => {
      setUrl(undefined)
      URL.revokeObjectURL(made)
    }
  }, [data, type])
  return url
}

/**
 * @param props - the saved file, the address of its content and whose answer it is.
 * @returns the picture or a player, or the file name with the reason why it is not shown here.
 */
export function Media({ t, useResource, address, media: { path, type, stored }, label }: Copy & {
  useResource: UseResource; address: string; media: TrialMedia; label: string
}) {
  const name = path.split('/').at(-1)!
  const note = (text: string) => <div className={css.media}><span className={css.mediaName}>{name}</span><span className={css.quiet}>{text}</span></div>
  return stored
    ? <Loaded key={address} t={t} useResource={useResource} address={address} type={type} title={t('mediaNamed', { label, name })} note={note} />
    : note(t('mediaLarge'))
}

function Loaded({ t, useResource, address, type, title, note }: Copy & {
  useResource: UseResource; address: string; type: TrialMedia['type']; title: string; note(text: string): React.ReactNode
}) {
  const { status, value } = useResource<'eidolon-media'>(address)
  const [open, show] = useState(false)
  const [broken, fail] = useState(false)
  const url = useObjectUrl(value?.state === 'ready' ? value.data : undefined, type)
  if (broken) return note(t('mediaBroken'))
  if (status === 'failed' || (value && value.state !== 'ready')) return note(t('detailUnavailable'))
  if (!url) return <div className={css.mediaWait} role="status" data-sound={type.startsWith('audio/')}>{t('loading')}</div>
  const failed = () => { fail(true) }
  if (type.startsWith('audio/')) return <audio className={css.sound} controls src={url} aria-label={title} onError={failed} />
  if (type.startsWith('video/')) return <video className={css.picture} controls playsInline src={url} aria-label={title} onError={failed} />
  return <>
    <button type="button" className={css.enlarge} aria-label={t('mediaEnlarge', { title })} onClick={() => { show(true) }}>
      <img className={css.picture} src={url} alt={title} onError={failed} />
    </button>
    {open && <ImageLightbox src={url} alt={title} labels={{ dialog: title, close: t('mediaClose') }} onClose={() => { show(false) }} />}
  </>
}
