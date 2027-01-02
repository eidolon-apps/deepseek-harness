/** Construct one private installation anchor for the lifetime of the host. All shared code stays in Resources. */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PLUGIN, check } from './release.mjs'

const engine = '@deepseek-ai/dsh'
const metadata = path => JSON.parse(readFileSync(join(path,'package.json'), 'utf8'))
const ensure = dir => mkdirSync(dir, { recursive: true, mode: 0o700 })
const write = (file, value) => writeFileSync(file, value, { flag: 'wx', mode: 0o400 })

/** Create a fresh directory only from verified bytes. Never import code from a previous extracted directory.
 * @param {string} home Private updater data.
 * @param {string} resources Application Resources.
 * @param {object} release Verified metadata.
 * @param {Array} files Verified release contents.
 * @returns {string} Private resolution root, never the Electron or DSH entry point.
 */
export function materialize(home, resources, release, files) {
  const base = join(resources, 'dsh/node_modules')
  const runtime = mkdtempSync(join(home, 'runtime-'))
  const modules = join(runtime, 'node_modules')
  const link = relative => symlinkSync(join(base, relative), join(modules, relative))
  try {
    // Only the two manifests change. Node and the profile resolver see the same installation.
    ensure(join(modules, engine))
    ensure(join(modules, PLUGIN, 'lib'))
    for (const name of readdirSync(base)) {
      if (name === '@deepseek-ai' || name === '@eidolon-apps') {
        for (const child of readdirSync(join(base, name))) {
          const id = name + '/' + child
          if (id !== engine && id !== PLUGIN) link(id)
        }
      } else if (!name.startsWith('.')) link(name)
    }
    const app = metadata(join(base, engine))
    const plugin = metadata(join(base, PLUGIN))
    check(app.dependencies[PLUGIN] === plugin.version, 'invalid-baseline')
    app.dependencies[PLUGIN] = release.version
    plugin.version = release.version
    for (const [id, manifest] of [[engine, app], [PLUGIN, plugin]]) {
      write(join(modules, id, 'package.json'), JSON.stringify(manifest))
      for (const file of readdirSync(join(base, id))) {
        if (file === 'package.json' || (id === PLUGIN && ['lib','train','locale','skills'].includes(file))) continue
        link(id + '/' + file)
      }
    }
    link(PLUGIN + '/lib/cli.js')
    for (const [path, text] of files) {
      const target = join(modules, PLUGIN, path)
      ensure(dirname(target))
      write(target, text)
    }
    return runtime
  } catch (error) {
    rmSync(runtime, { recursive: true, force: true })
    throw error
  }
}
