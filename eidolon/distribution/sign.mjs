/** Local Developer ID distribution. No provisioning, publication, or notarization commands. */
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { strict as assert } from 'node:assert'
import { signMacOSRuntime } from '../../apps/desktop/scripts/macos-runtime.ts'
import { verifyMacOSSignature, verifyMacOSRuntimeCode } from '../../apps/desktop/scripts/verify-macos-signature.mjs'
import { readDesktopRuntime, writeDesktopRuntime, verifyDesktopRuntime } from '../../apps/desktop/src/runtime-tree.ts'
import { readProduct } from './product.mjs'
import { verifyReceipt } from './receipt.mjs'

const root = process.cwd()
const work = dirname(root)
assert.ok(!existsSync(join(work, 'local-update-test')), 'A local test feed must never enter a release')
const p = readProduct(root)
const app = join(work,'out/mac-arm64',p.fileName + '.app')
assert.equal(realpathSync(app),app)
const resources = join(app,'Contents/Resources')
const dsh = join(resources,'dsh')
const security = (...args) => execFileSync('/usr/bin/security',args,{encoding:'utf8'})
const ids = [...security('find-identity','-v','-p','codesigning').matchAll(/([A-F0-9]{40}) "Developer ID Application: (.+ \(([A-Z0-9]{10})\))"/g)]
  .filter(match => !process.env.STUDIO_CERTIFICATE || match[1] === process.env.STUDIO_CERTIFICATE)
assert.equal(ids.length,1,'Select one valid Developer ID Application with STUDIO_CERTIFICATE')
const [,identity,signingIdentity,teamId] = ids[0]
const expected = {signingIdentity,teamId}
const keychain = security('default-keychain','-d','user').trim().replaceAll('"','')
process.env.CSC_KEYCHAIN = keychain
const require = createRequire(import.meta.url)
const { signAsync } = require(join(root,'node_modules/.pnpm/node_modules/@electron/osx-sign'))
const entitlements = join(root,'apps/desktop/scripts/macos-entitlements.plist')
if (process.argv[2] === 'image') {
  const dmg = process.argv[3]
  assert.equal(dmg,join(work,p.fileName + '-' + p.version + '-arm64.dmg'))
  execFileSync('codesign',['--force','--sign',identity,'--timestamp',dmg])
  execFileSync('codesign',['--verify','--strict',dmg])
  console.log('Signed disk image')
} else if (process.argv[2] === 'runtime') {
  assert.ok(!existsSync(join(resources,'app-update.yml')))
  const record = readDesktopRuntime(dsh)
  const counts = []
  for (const [path, kind] of [[join(resources,'runtime/primary-runtime'),'primary'],[dsh,'desktop']]) {
    console.log('Signing',kind)
    counts.push(await signMacOSRuntime(path,p.appId,expected,'arm64',undefined,kind))
  }
  writeDesktopRuntime(dsh,record.release,record.sharedPackages.map(row=>row.name))
  writeFileSync(join(work,'runtime-counts.json'),JSON.stringify(counts))
  console.log('Runtime signatures',counts)
} else if (process.argv[2] === 'shell') {
  const record = readDesktopRuntime(dsh)
  const counts = JSON.parse(readFileSync(join(work,'runtime-counts.json'),'utf8'))
  verifyMacOSRuntimeCode(join(resources,'runtime/primary-runtime/dependencies/node/bin/node'),expected)
  verifyMacOSRuntimeCode(join(resources,'runtime/primary-runtime/dependencies/python/bin/python3.12'),expected)
  await signAsync({app, platform:'darwin', type:'distribution', identity,
    preAutoEntitlements:false, preEmbedProvisioningProfile:false, strictVerify:true,
    ignore:path=>path.startsWith(dsh + '/') || path.startsWith(join(resources,'runtime') + '/') || path.endsWith('.pak') || path.includes('.app/Contents/MacOS/'),
    optionsForFile:()=>({hardenedRuntime:true,entitlements})})
  verifyMacOSSignature(app,expected)
  await verifyDesktopRuntime(dsh,record.release.version)
  verifyReceipt(dsh,JSON.parse(readFileSync(join(resources,'studio-components.json'),'utf8')))
  writeFileSync(join(work,'signed.json'),JSON.stringify({id:p.appId,version:p.version,counts}) + '\n')
  console.log('Verified Developer ID, team and packaged runtime')
} else throw new Error('Select runtime, shell or image signing')
