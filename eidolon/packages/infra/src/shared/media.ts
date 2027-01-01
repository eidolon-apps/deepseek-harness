/** Pictures, sound and video that the page can show from a trial's results. */

/** Media type of each supported file ending. The worker accepts the same endings. */
export const MEDIA_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  mp4: 'video/mp4', webm: 'video/webm',
  wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4',
} as const
export type MediaType = typeof MEDIA_TYPES[keyof typeof MEDIA_TYPES]

/** One saved file that a sample shows. */
export interface TrialMedia {
  /** Relative to the outputs of the run. */
  readonly path: string
  readonly type: MediaType
  /** Whether this Host holds a copy. A file over the limit stays on the site. */
  readonly stored: boolean
}

/** @param path - saved file. @returns its media type, or nothing for a file the page cannot show. */
export function mediaType(path: string): MediaType | undefined {
  const ending = /\.([a-z0-9]+)$/iu.exec(path)?.[1]?.toLowerCase()
  return ending && Object.hasOwn(MEDIA_TYPES, ending) ? MEDIA_TYPES[ending as keyof typeof MEDIA_TYPES] : undefined
}
