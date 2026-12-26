/** Generate the Host reflection and browser Remote descriptors from one TypeScript program. */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FaceModelEmitter, WorkspaceAnalyzer, writePackageArtifacts } from '@deepseek-ai/dsh-typert-generator'
import pkg from '../package.json' with { type: 'json' }

const root = resolve(import.meta.dirname, '..')
const workspace = resolve(root, '../..')
const protocol = '@deepseek-ai/dsh-typert-protocol'
const installed = dirname(fileURLToPath(import.meta.resolve(`${protocol}/package.json`)))

// Typert identifies decorators by their workspace project. Give it the matching published
// protocol source under packages/ for this analysis only. Normal tsc reads the npm declarations.
mkdirSync(join(root, 'lib'), { recursive: true })
const temp = mkdtempSync(join(root, 'lib/.typert-'))
try {
  const hostConfig = join(temp, 'tsconfig.json')
  for (const part of ['package.json', 'src']) cpSync(join(installed, part), join(temp, 'protocol', part), { recursive: true })
  writeFileSync(hostConfig, JSON.stringify({
    extends: join(workspace, 'tsconfig.base.json'),
    files: [],
    references: [{ path: join(root, 'tsconfig.host.json') }, { path: './protocol' }],
    compilerOptions: { paths: { [protocol]: ['./protocol/src/index.ts'] } },
  }))
  const analyzer = new WorkspaceAnalyzer({ root: workspace, hostConfig, faces: ['host'], packages: [pkg.name] })
  const [host] = analyzer.analyze().faces
  const artifact = new FaceModelEmitter(host).emit(pkg.name)
  if (!artifact.remote) throw new Error(`No Remote methods found in ${pkg.name}`)
  writePackageArtifacts(root, [artifact])
} finally {
  rmSync(temp, { recursive: true, force: true })
}
