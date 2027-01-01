/** Materialize the production dependency graph from the installed lockfile, with no pnpm links. */
import { createRequire } from 'node:module'
import { join, dirname, relative, sep } from 'node:path'
import { cpSync, realpathSync, readFileSync, writeFileSync, mkdirSync, existsSync, globSync, readdirSync, statSync, copyFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { desktopRuntimeFileExclusion } from '../../apps/desktop/scripts/runtime-file-policy.ts'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../../apps/desktop/src/host-protocol.ts'
import { writeDesktopRuntime, verifyDesktopRuntime } from '../../apps/desktop/src/runtime-tree.ts'
import { once } from './overlay.mjs'
import { readClientBuildRecord } from '../../scripts/client-build-environment.ts'
import { readProduct } from './product.mjs'

const root = process.cwd()
const work = dirname(root)
const dsh = join(work, 'dsh')
const output = join(dsh, 'node_modules')
const require = createRequire(join(root, 'apps/desktop/package.json'))
const glob = require(join(root, 'node_modules/.pnpm/node_modules/picomatch'))
const json = path => JSON.parse(readFileSync(path,'utf8'))
const manifest = dir => json(join(dir, 'package.json'))
const save = (path, data) => writeFileSync(path, JSON.stringify(data,null,2) + '\n')
const release = manifest(join(root, 'apps/cli')).version
readClientBuildRecord(root, {
  DSH_CLIENT_TITLE: readProduct(root).name,
  DSH_CLIENT_COMMIT_HASH: readFileSync(join(work,'revision'),'utf8').trim().slice(0,7),
  DSH_CLIENT_VERSION: release,
})
const primary = json(join(work,'runtime/primary-runtime/runtime.json'))
assert.equal(primary.desktopVersion, release)
assert.equal(primary.platform, 'darwin')
assert.equal(primary.arch, 'arm64')
const workspaces = new Map()
for (const file of globSync(['apps/*/package.json','packages/*/*/package.json','native/system/packages/*/package.json','vendor/*/package.json','eidolon/packages/infra/package.json','eidolon/brand/package.json'])) {
  const dir = join(root, dirname(file))
  workspaces.set(manifest(dir).name,dir)
}
const exclusions = new Set(['@deepseek-ai/dsh-cua-macos','@deepseek-ai/dsh-cua-windows','@deepseek-ai/dsh-cua-animations'])
const top = new Map()
const queue = []
function add(name, src, parent) {
  if (exclusions.has(name)) return
  const pkg = manifest(src)
  if (pkg.os && !pkg.os.includes('darwin') && !pkg.os.every(item => item.startsWith('!'))) return
  if (pkg.cpu && !pkg.cpu.includes('arm64') && !pkg.cpu.every(item => item.startsWith('!'))) return
  const existing = top.get(name)
  if (existing?.src === src) return
  let dst = join(output,name)
  if (existing) {
    for (let item=parent; item; item=item.parent) if (item.src === src) return
    dst = join(parent.dst,'node_modules',name)
  }
  const entry = {name,src,pkg,dst,parent}
  if (!existing) top.set(name,entry)
  queue.push(entry)
}
for (const id of ['@deepseek-ai/dsh','@deepseek-ai/dsh-desktop-host','@eidolon-apps/dsh-infra','@eidolon-apps/dsh-brand']) add(id, workspaces.get(id))
for (const entry of queue) {
  const {src,pkg} = entry
  const optional = pkg.optionalDependencies ?? {}
  const peers = pkg.peerDependencies ?? {}
  const deps = {...peers,...pkg.dependencies,...optional}
  for (const [id,version] of Object.entries(deps)) {
    if (exclusions.has(id) || pkg.peerDependenciesMeta?.[id]?.optional && !pkg.dependencies?.[id]) continue
    let path = workspaces.get(id)
    if (!path) {
      const paths = createRequire(join(src,'package.json')).resolve.paths(id) ?? []
      const hit = paths.filter(dir => dir.startsWith(root + sep)).map(dir => join(dir,id)).find(dir => existsSync(join(dir,'package.json')))
      if (!hit) {
        if (id in optional || id in peers && !pkg.dependencies?.[id]) continue
        throw new Error('Missing dependency ' + id + '@' + version + ' in ' + src)
      }
      path = realpathSync(hit)
    }
    if (!path.startsWith(root + sep)) throw new Error('Dependency outside build tree: ' + id)
    add(id,path,entry)
  }
}
console.log('Resolved', queue.length, 'dependencies including', top.size, 'top-level packages')
mkdirSync(dsh)
mkdirSync(output)
const shared = []
function deploy({pkg,name,src,dst}) {
  const owned = workspaces.get(name) === src
  if (owned) shared.push(name)
  const rules = owned ? pkg.files : undefined
  if (owned) assert.ok(rules,'No declared files in ' + name)
  const match = pattern => {
    const rule = pattern.replace(/\/$/, '')
    return glob([rule,rule + '/**'], { dot:true })
  }
  const include = rules?.filter(rule => !rule.startsWith('!') && rule !== 'src').map(match)
  const exclude = rules?.filter(rule => rule.startsWith('!')).map(rule => match(rule.slice(1)))
  function visit(dir) {
    for (const entry of readdirSync(dir,{withFileTypes:true})) {
      if (['node_modules','.git','.DS_Store','__pycache__'].includes(entry.name)) continue
      const path = join(dir,entry.name)
      const local = relative(src,path)
      if (desktopRuntimeFileExclusion(join(name,local),process,'darwin-arm64') !== undefined) continue
      if (owned && entry.isDirectory() && ['src','tests','test','.venv','python/.venv','python/tests'].includes(local)) continue
      if (entry.isDirectory()) { visit(path); continue }
      if (local === 'package.json') continue
      if (include && !/^license|^notice/i.test(local) && (!include.some(fn => fn(local)) || exclude.some(fn => fn(local)))) continue
      if (!entry.isFile() && !realpathSync(path).startsWith(src + sep)) throw new Error('Unexpected link ' + path)
      if (!statSync(path).isFile()) throw new Error('Not a file ' + path)
      const file = join(dst,local)
      mkdirSync(dirname(file),{recursive:true})
      copyFileSync(path,file)
    }
  }
  mkdirSync(dst,{recursive:true})
  visit(src)
  if (owned) {
    delete pkg.devDependencies
    // Profile resolution uses the dsh installation's declared closure, not the outer resource folder.
    if (name === '@deepseek-ai/dsh') {
      for (const id of ['@eidolon-apps/dsh-infra','@eidolon-apps/dsh-brand']) pkg.dependencies[id] = top.get(id).pkg.version
    }
    for (const section of ['dependencies','optionalDependencies','peerDependencies']) {
      for (const [id,spec] of Object.entries(pkg[section] ?? {})) {
        if (exclusions.has(id)) delete pkg[section][id]
        else if (spec.startsWith('workspace:')) pkg[section][id] = manifest(workspaces.get(id)).version
      }
    }
  }
  save(join(dst,'package.json'),pkg)
}
for (const entry of queue) deploy(entry)
const infra = join(output,'@eidolon-apps/dsh-infra/python')
cpSync(join(work,'studio'),join(infra,'studio'),{recursive:true,filter: path =>
  !path.startsWith(join(work,'studio/python/bin')) && !path.endsWith('/direct_url.json') && !path.endsWith('/uv_cache.json')})
const ua = join(output,'@deepseek-ai/dsh-web-app/cua.patch.yml')
let rows = readFileSync(ua,'utf8')
rows = once(rows, 'disabled: !!js "process.platform !== \'darwin\' && process.platform !== \'win32\'"', 'disabled: true')
rows = once(rows,'- id: cua-runtime','- id: cua-runtime\n      disabled: true')
writeFileSync(ua,rows)
const bundles = ['@deepseek-ai/dsh-web-app','@deepseek-ai/dsh-desktop-host','@eidolon-apps/dsh-infra','@eidolon-apps/dsh-brand']
for (const id of bundles) assert.ok(shared.includes(id), id)
for (const key of exclusions) assert.ok(!existsSync(join(output,key)))
for (const file of [
  '@deepseek-ai/dsh-credentials-local/lib/types/document-recovery.js',
  '@deepseek-ai/node-addon-system/lib/flock.js',
  '@deepseek-ai/libreoffice-kit-darwin-arm64/prebuilds.json',
  '@eidolon-apps/dsh-infra/lib/train/playgrounds/index.js',
  '@eidolon-apps/dsh-infra/python/studio/bin/eidolon',
  '@eidolon-apps/dsh-brand/client.js',
]) assert.ok(existsSync(join(output,file)), 'Missing required runtime file: ' + file)
save(join(dsh,'package.json'),{name:'@eidolon-apps/studio-runtime',version:release,private:true,type:'module',
  dependencies:Object.fromEntries(shared.map(id=>[id,top.get(id).pkg.version]))})
const nodeVersion = execFileSync(join(work,'electron/Electron.app/Contents/MacOS/Electron'),['-p','process.versions.node'],
  {encoding:'utf8',env:{ELECTRON_RUN_AS_NODE:'1'}}).trim()
writeDesktopRuntime(dsh,{ schemaVersion:1,version:release,hostProtocolVersion:DESKTOP_HOST_PROTOCOL_VERSION,
  nodeVersion,pnpmVersion:primary.pnpm },shared)
await verifyDesktopRuntime(dsh,release)
console.log('Verified Studio runtime', release)
