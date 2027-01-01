/** Create an immutable, relocatable CLI. No live installation or relocatable virtualenv is required. */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { once } from './overlay.mjs'

const work = process.argv[2]
const root = join(work, 'source/eidolon/packages/infra')
const locales = join(root,'src/client/locales.ts')
writeFileSync(locales,once(readFileSync(locales,'utf8'), "openPlayground: '打开训练场',\n  workspace: 'Playground'", "openPlayground: '打开训练场',\n  workspace: '训练场'"))
const source = join(root,'src/cli.ts')
let text = readFileSync(source,'utf8')
text = once(text, "this.environment = join(home, 'cli')", "this.environment = join(packaged, 'studio')\n    void home")
text = once(text, 'async install(signal: AbortSignal): Promise<void> {', `async install(signal: AbortSignal): Promise<void> {
    if (this.environment === join(this.packaged, 'studio')) {
      signal.throwIfAborted()
      if (!this.installed()) throw new Error('Studio CLI is damaged. Reinstall the application.')
      return
    }`)
writeFileSync(source, text)
const main = join(root,'python/eidolon_cli/main.py')
writeFileSync(main,once(readFileSync(main,'utf8'), 'plugin page in DSH.', 'plugin page in Eidolon Studio.'))
execFileSync('pnpm',['run','build'],{cwd:root,stdio:'inherit'})
const python = join(work,'runtime/primary-runtime/dependencies/python/bin/python3')
const folder = join(root,'python')
const wheels = readdirSync(join(folder,'dist')).filter(file => file.endsWith('.whl'))
if (wheels.length !== 1) throw new Error('Expected one Infra wheel')
const wheel = join(folder,'dist',wheels[0])
const lock = join(folder,'requirements.lock')
const out = join(work,'studio')
const bin = join(out,'bin')
const target = join(out,'python')
mkdirSync(out)
mkdirSync(bin)
const install = (...args) => execFileSync('uv',['pip','install','--python',python,'--target',target,'--link-mode','copy','--only-binary',':all:',...args],{stdio:'inherit'})
install('--require-hashes','-r',lock)
install('--no-deps','--no-index',wheel)
const launcher = `#!/bin/sh
set -eu
dir=$(CDPATH="" cd -- "$(dirname -- "$0")" && pwd -P)
exec "$dir/../../../../../../../runtime/primary-runtime/dependencies/python/bin/python3" -IB "$dir/../run.py" "$@"
`
writeFileSync(join(bin,'eidolon'),launcher,{mode:0o755})
writeFileSync(join(out,'run.py'), `import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent / "python"))
from eidolon_cli.main import main
main()
`)
writeFileSync(join(out,'installed'), createHash('sha256').update(readFileSync(wheel)).update(readFileSync(lock)).digest('hex'))
