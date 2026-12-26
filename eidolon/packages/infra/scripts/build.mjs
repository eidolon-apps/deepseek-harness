/** Build the Host plugins, browser module and embedded Python command. */
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PLATFORM_MODULES, PRELOADED_CLIENT_EXTERNALS } from '@deepseek-ai/dsh-client-web/src/platform.ts'
import { build } from 'esbuild'
import pkg from '../package.json' with { type: 'json' }

const root = resolve(import.meta.dirname, '..')
const run = (program, ...args) => execFileSync(program, args, { cwd: root, stdio: 'inherit' })
rmSync(`${root}/lib`, { recursive: true, force: true })
rmSync(`${root}/python/dist`, { recursive: true, force: true })
run(process.execPath, 'scripts/generate.mjs')
run('node_modules/.bin/tsc', '-b')

// DSH loads one classic script. Its module table supplies React and shared services,
// and its renderer owns the stylesheet for the lifetime of this plugin.
const output = resolve(root, pkg.exports['./client'].default)
const { outputFiles } = await build({
  absWorkingDir: root,
  entryPoints: ['src/client/index.ts'],
  outfile: output,
  tsconfig: 'tsconfig.client.json',
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  external: [...PLATFORM_MODULES, ...PRELOADED_CLIENT_EXTERNALS],
  target: 'es2024',
  minifyWhitespace: true,
})
const js = outputFiles.find(file => file.path === output)
const css = outputFiles.find(file => file.path.endsWith('.css'))
if (!js || !css) throw new Error('Expected a client script and a training stylesheet')
writeFileSync(output, `window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
    const module = { exports: {} }
    ${js.text}
    return module.exports
  },
  meta: () => ({ stylesheets: { 'client.css': { text: () => ${JSON.stringify(css.text)} } } })
});\n`)

run('uv', 'build', '--quiet', '--wheel', '--out-dir', 'python/dist', 'python')
// uv puts an ignore-everything file beside the wheel, which would keep the wheel out of the packed plugin.
rmSync(`${root}/python/dist/.gitignore`, { force: true })
