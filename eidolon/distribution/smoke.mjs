/** Exercise the mounted, read-only payload with no external runtime or account. */
import { strict as assert } from 'node:assert'
import { join } from 'node:path'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { verifyReceipt } from './receipt.mjs'

const app = process.argv[2]
const resources = join(app,'Contents/Resources')
const dsh = join(resources,'dsh')
const home = mkdtempSync(join(tmpdir(),'studio-offline-'))
const read = file => JSON.parse(readFileSync(file,'utf8'))
verifyReceipt(dsh,read(join(resources,'studio-components.json')))
assert.ok(!existsSync(join(resources,'app-update.yml')))
const packages = join(dsh,'node_modules')
const entry = join(packages,'@eidolon-apps/dsh-infra/python/studio')
const command = join(entry,'bin/eidolon')
const { EidolonCli } = await import(pathToFileURL(join(packages,'@eidolon-apps/dsh-infra/lib/cli.js')))
const cli = new EidolonCli(home, undefined, {
  resolveExecutable() { throw new Error('Bundled CLI must never bootstrap an interpreter') },
}, console)
assert.equal(cli.executable, command)
assert.equal(cli.installed(), true)
await cli.install(new AbortController().signal)
assert.ok(!existsSync(join(home,'cli')))
const env = { PATH:'/usr/bin:/bin', HOME:home, EIDOLON_HOME:home, DSH_HOME:home, LANG:'en_US.UTF-8' }
const run = (program,args) => execFileSync(program,args,{env,encoding:'utf8',timeout:45000})
writeFileSync(join(home,'site.json'),JSON.stringify({server_url:'https://test.invalid'}),{mode:0o600})
assert.match(run(command,['--help']), /Eidolon Infra/)
const blocked = spawnSync(command,['python','-c','print(1)'],{env,encoding:'utf8',timeout:15000})
assert.notEqual(blocked.status,0)
assert.match(blocked.stderr,/nothing was submitted|not signed in/)
const python = join(resources,'runtime/primary-runtime/dependencies/python/bin/python3')
const result = run(python,['-IB','-c',[
  'import sys,platform',
  'sys.path.insert(0,sys.argv[1])',
  'import modal, aiohttp, eidolon_cli.main, numpy',
  'assert platform.machine() == "arm64"',
  'assert numpy.mean([1,2,3]) == 2',
  'print(modal.__version__)',
].join('\n'),join(entry,'python')])
assert.equal(result.trim(),'1.7.1')
assert.equal(run(join(resources,'runtime/primary-runtime/dependencies/node/bin/node'),['-p','process.arch']).trim(),'arm64')
console.log('Verified component paths, arm64 Node and Python, offline CLI, locked Modal imports, local calculation and refusal without approval')
