/** Run the published DSH bootstrap and browser bundles in a fresh page with no network transport. */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInContext } from 'node:vm'
import { JSDOM } from 'jsdom'
import { bootInjections } from '@deepseek-ai/dsh-client-modules'
import type { DshWindow } from '@deepseek-ai/dsh-client-modules/client'

const require = createRequire(import.meta.url)

/**
 * Load the actual module table and React primitives with optional local client exports.
 * @param entries - additional client subpaths to evaluate before first import.
 * @returns the DSH module system and a disposer for its scripts and document.
 */
export function clientModules(...entries: string[]) {
  const page = new JSDOM('<!doctype html>', { runScripts: 'outside-only', pretendToBeVisual: true })
  const context = page.getInternalVMContext()
  // JSDOM has no layout, so observed sizes never change.
  runInContext('window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }', context)
  const boot = { rev: 'test', entries: [], batches: [] }
  const [bootstrap] = bootInjections(boot)
  if (bootstrap?.kind !== 'script') throw new Error('Missing DSH module loader')
  runInContext(bootstrap.text, context)
  for (const entry of ['@deepseek-ai/dsh-client-modules/client', '@deepseek-ai/dsh-client-ui-primitives/client', ...entries]) {
    const filename = require.resolve(entry)
    runInContext(readFileSync(filename, 'utf8'), context, { filename })
  }
  const target = (page.window as DshWindow).__ModuleLoader__
  if (!target) throw new Error('Missing DSH module table')
  const modules = target.create({
    boot,
    staticModules: ['react', 'react/jsx-runtime', 'react-dom', 'zod', '@deepseek-ai/cordis', '@deepseek-ai/dsh-client-store']
      .map(id => ({ id, factory: () => require(id) })),
  })
  return {
    document: page.window.document,
    modules,
    async dispose() {
      try { await modules.dispose() } finally { page.window.close() }
    },
  }
}
