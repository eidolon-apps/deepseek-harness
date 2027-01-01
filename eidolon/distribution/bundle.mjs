/** Assemble the Developer ID staging directory. Signing and DMG creation are separate local steps. */
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { strict as assert } from 'node:assert'
import { createElectronBuilderConfig } from '../../apps/desktop/scripts/electron-builder-config.mjs'
import { localUnsignedPackageEnvironment } from '../../apps/desktop/scripts/desktop-package-environment.mjs'
import { verifySharedTextureAddons } from '../../apps/desktop/scripts/verify-shared-texture.mjs'
import { readProduct } from './product.mjs'
import { receipt } from './receipt.mjs'
import { policy } from './updates/release.mjs'

const root = process.cwd()
const work = dirname(root)
const projectDir = join(root, 'apps/desktop')
const require = createRequire(join(projectDir,'package.json'))
const { build, Platform, Arch } = require('electron-builder')
const p = readProduct(root)
const lab = process.argv[2] === '--lab'
assert.ok(process.argv.length === (lab ? 3 : 2))
const policyFile = lab ? join(work,'lab-policy.json') : process.env.STUDIO_INFRA_POLICY_FILE
const infraUpdates = policyFile ? policy(JSON.parse(readFileSync(policyFile, 'utf8')), p, lab) : null
if (lab) {
  assert.equal(p.channel, 'preview')
  writeFileSync(join(work, 'local-update-test'), 'Temporary update test only\n')
}
const upstream = createElectronBuilderConfig(localUnsignedPackageEnvironment({}))
const out = join(work, 'out')
const application = join(out,'mac-arm64',p.fileName + '.app')
const resources = join(application,'Contents/Resources')
const { icon, category, extendInfo } = upstream.mac
const { CFBundleLocalizations } = extendInfo
const env = JSON.parse(readFileSync(join(root,'.dsh-build/client-build-environment.json'),'utf8')).environment
assert.equal(env.DSH_CLIENT_TITLE,p.name)
assert.equal(env.DSH_CLIENT_COMMIT_HASH,readFileSync(join(work,'revision'),'utf8').trim().slice(0,7))
assert.ok(!env.DSH_CLIENT_BUILD_PROFILE)
assert.equal(process.arch,'arm64')
assert.equal(process.platform,'darwin')
await verifySharedTextureAddons(projectDir,process)
for (const file of ['bootstrap.mjs','studio.mjs']) copyFileSync(join(root,'eidolon/distribution',file),join(projectDir,file))
copyFileSync(join(root,'eidolon/distribution/receipt.mjs'),join(projectDir,'receipt.mjs'))
mkdirSync(join(projectDir,'updates'), { recursive: true })
for (const name of ['release.mjs','layout.mjs','manager.mjs']) {
  copyFileSync(join(root,'eidolon/distribution/updates',name),join(projectDir,'updates',name))
}
await build({
  projectDir, publish:'never', targets:Platform.MAC.createTarget(['dir'],Arch.arm64),
  config: {
    appId:p.appId, productName:p.fileName,
    copyright:'Copyright © Eidolon', directories:{output:out},
    asar:true, asarUnpack:['lib/native/**/*'],
    extraMetadata:{
      name:'eidolon-studio-' + p.channel, version:p.version, main:'bootstrap.mjs', productName:p.fileName,
      author:{name:'Eidolon'}, description:p.slogan.en,
      dshDesktopAppId:p.appId, dshDesktopUpdateChannel:'stable', studio:p, infraUpdates,
      ...(lab ? { studioLab: join(work, 'lab-profile') } : {}),
    },
    files:[...upstream.files.filter(f=>typeof f === 'string'),'bootstrap.mjs','studio.mjs','receipt.mjs','updates/*.mjs'],
    electronDist:join(work,'electron'), electronFuses:upstream.electronFuses,
    npmRebuild:false, publish:null, detectUpdateChannel:false,
    mac:{ icon, category, identity:null, notarize:false, hardenedRuntime:true,
      extendInfo:{CFBundleLocalizations, NSMicrophoneUsageDescription:p.name + ' uses your microphone to transcribe speech into message drafts.'} },
  }
})
for (const dir of ['runtime','dsh']) execFileSync('cp',['-cR',join(work,dir),resources])
copyFileSync(icon,join(resources,'icon.png'))
writeFileSync(join(resources,'studio-components.json'),JSON.stringify(receipt(join(resources,'dsh')),null,2) + '\n')
copyFileSync(join(root,'LICENSE'),join(resources,'DeepSeek-Harness-LICENSE.txt'))
copyFileSync(join(root,'THIRD_PARTY_NOTICES.md'),join(resources,'THIRD_PARTY_NOTICES.md'))
assert.ok(!existsSync(join(resources,'app-update.yml')))
writeFileSync(join(work,'app-path'),application + '\n')
console.log(lab ? 'Ready for local update tests:' : 'Ready for local signing:', application)
