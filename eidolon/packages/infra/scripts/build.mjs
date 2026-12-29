/** Build the Host plugins, browser module and embedded Python command. */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const { outputFiles, metafile } = await build({
  absWorkingDir: root,
  entryPoints: ['src/client/index.ts'],
  outfile: output,
  tsconfig: 'tsconfig.client.json',
  bundle: true,
  write: false,
  metafile: true,
  format: 'cjs',
  platform: 'browser',
  external: [...PLATFORM_MODULES, ...PRELOADED_CLIENT_EXTERNALS],
  target: 'es2024',
  minifyWhitespace: true,
})
// Ship the notices for the bundled client dependencies, including transitive layout and viewport modules.
const libraries = new Map()
for (const input of Object.keys(metafile.inputs)) {
  const path = input.split('/node_modules/').at(-1)
  if (path === input) continue
  const name = path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/')
  if (libraries.has(name)) continue
  const dir = resolve(root, input.slice(0, -path.length), name)
  const file = readdirSync(dir).find(entry => /^license(?:\.(?:txt|md))?$/iu.test(entry))
  if (!file) throw new Error('Missing client license for ' + name)
  const license = readFileSync(resolve(dir, file), 'utf8')
  libraries.set(name, license.trim())
}
writeFileSync(resolve(root, 'lib/client-notices.txt'), [...libraries].map(([name, content]) => name + '\n' + content).join('\n\n') + '\n')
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
