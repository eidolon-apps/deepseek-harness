/** Desktop Connect registration shares the lifetime of Studio's bundled plugin. */
import { installConnections } from './connect.js'

/** @param {object} ctx - Studio host context. */
export function apply(ctx) {
  ctx.inject(['piAiProviders'], installConnections)
}
