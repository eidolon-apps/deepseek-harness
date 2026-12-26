/** Compile the plugin and build the wheel of the `eidolon` command that it installs. */
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const run = (program, ...args) => execFileSync(program, args, { cwd: root, stdio: 'inherit' })
rmSync(`${root}/lib`, { recursive: true, force: true })
rmSync(`${root}/python/dist`, { recursive: true, force: true })
run('node_modules/.bin/tsc', '-p', 'tsconfig.json')
run('uv', 'build', '--quiet', '--wheel', '--out-dir', 'python/dist', 'python')
// uv puts an ignore-everything file beside the wheel, which would keep the wheel out of the packed plugin.
rmSync(`${root}/python/dist/.gitignore`, { force: true })
