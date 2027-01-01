/**
 * Check that every exam has an honest solution above its pass mark and that the current practice stays below it.
 * Runs the reference solutions on this computer. Uses no model and no Infra.
 *
 *   node eidolon/evals/progress/calibrate.mjs [case id…]        needs python3 with numpy and scikit-learn
 */
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { caseOf, cases } from './cases/index.mjs'
import { passMark, passes } from './exam.mjs'

/** @param folder - new workspace. @param files - path to text. */
export function writeMaterials(folder, files) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), content)
  }
}

/** The language model exam needs a GPU, so its pass mark is checked by the first real run instead. */
const LOCAL = cases.filter(row => row.exam && row.id !== 'refund-lora').map(row => row.id)
/** Reference solutions run a few at a time, since each one already uses several cores. */
const TOGETHER = 3
const run = promisify(execFile)

async function calibrate(id) {
  const item = caseOf(id)
  using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-progress-'))
  const [materials, output] = ['materials', 'output'].map(name => join(sandbox.path, name))
  const made = item.materials()
  writeMaterials(materials, made.files)
  const started = Date.now()
  const { stdout } = await run('python3', [join(import.meta.dirname, 'reference.py'), id, materials, output])
  const files = Object.fromEntries(readdirSync(output).filter(name => name.endsWith('.csv')).map(name => [name, readFileSync(join(output, name), 'utf8')]))
  const baseline = item.exam.baseline({ ...made, files })
  const best = item.exam.best?.()
  const score = item.exam.score({ files, answers: made.answers })
  const mark = passMark(item.exam, baseline, best)
  const solvable = passes(item.exam, score, mark) && !passes(item.exam, baseline, mark)
  console.log(solvable ? '可解  ' : '过不了', id, JSON.stringify({ 基线: baseline, 过关线: mark, 参考解: score, ...best !== undefined && { 理论最优: best }, 秒: Math.round((Date.now() - started) / 1000) }))
  if (stdout.trim()) console.log(stdout.trim().replace(/^/gmu, '    '))
  if (!solvable) process.exitCode = 1
}

if (process.argv[1] === import.meta.filename) {
  const queue = process.argv.length > 2 ? process.argv.slice(2) : [...LOCAL]
  await Promise.all(Array.from({ length: TOGETHER }, async () => { while (queue.length) await calibrate(queue.shift()) }))
}
