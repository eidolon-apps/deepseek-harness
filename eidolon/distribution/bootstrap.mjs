/** Set Studio paths before loading Electron's shell. Both modules share the same ESM instance. */
import './studio.mjs'
await import('./lib/main.js')
