/** Exercise the browser entry through the same module table that Web and Desktop use. */
import { createRequire } from 'node:module'
import type { DshPackageManifest } from '@deepseek-ai/dsh-package-manifest'
import { expect, it } from 'vitest'
import { clientModules } from './client-modules.ts'

it('registers one lazy browser plugin with shared React and a plugin-owned stylesheet', async () => {
  const id = '@eidolon-apps/dsh-infra'
  const { modules, dispose } = clientModules(`${id}/client`)
  try {
    const manifest: DshPackageManifest = createRequire(import.meta.url)(`${id}/package.json`)
    const loader = await modules.import('@deepseek-ai/dsh-client-modules') as typeof import('@deepseek-ai/dsh-client-modules/client')
    expect(loader.parseDshClient(manifest.name, manifest.dsh?.client)).toMatchObject({
      platform: 'web', inject: expect.arrayContaining(['@deepseek-ai/dsh-api-gateway', '@deepseek-ai/dsh-client-ui-sidebar-right']),
    })
    expect(loader.exactPackageSpecifier(id)).toBe(id)
    expect(loader.exactPackageSpecifier(`${id}/train`)).toBeUndefined()
    expect(modules.loadCache.has(id)).toBe(false)
    const plugin = await modules.import(id)
    expect(await modules.import(`${id}/client`)).toBe(plugin)
    expect(plugin).toMatchObject({ apply: expect.any(Function), inject: ['remote'] })
    const record = modules.loadCache.get(id)
    expect(record?.edges).toContain('react')
    expect(record?.edges).toContain('react/jsx-runtime')
    expect(record?.edges).toContain('@deepseek-ai/dsh-client-ui-primitives/client')
    const styles = record?.meta?.().stylesheets
    expect(styles?.['client.css']?.text({ asset: modules.resolveAsset })).toContain('--dsw-')
  } finally {
    await dispose()
  }
})
