/** Timed rereads while a page is open. A hidden page makes no requests. */

/** How often an open page rereads work that is still running. */
export const RUNNING_INTERVAL = 5_000

/**
 * Call once after the interval, or as soon as a hidden page is shown again.
 * @param interval - milliseconds between reads.
 * @param refresh - starts the next read.
 * @returns cancel the pending read.
 */
export function rereadLater(interval: number, refresh: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let hidden = document.hidden
  const start = () => { timer = setTimeout(refresh, interval) }
  const change = () => {
    clearTimeout(timer)
    if (document.hidden) hidden = true
    else if (hidden) refresh()
  }
  document.addEventListener('visibilitychange', change)
  if (!hidden) start()
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', change)
  }
}
