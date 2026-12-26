/** Reads the training code in the project folder. */

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { TrainingError } from './error.ts'

const MOST_BYTES = 1_000_000
/** The programs every folder with training code has. */
export const PROGRAMS = ['train.py', 'predict.py'] as const

/** The files of one folder. */
export interface Code {
  /** Text of each file by its path with `/`. */
  readonly files: Readonly<Record<string, string>>
  readonly requirements: readonly string[]
  readonly digest: string
}

/**
 * Read a folder with training code. Hidden files, `__pycache__`, and links are left out.
 * @param folder - its absolute path.
 * @param tableDigest - SHA-256 of the unsplit table. Copies must stay outside the code folder.
 * @returns the files and the packages `requirements.txt` names.
 * @throws {TrainingError} when a program is missing or the files are larger than code usually is.
 */
export function readCode(folder: string, tableDigest: string): Code {
  let names: string[]
  try {
    names = readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter(item => item.isFile())
      .map(item => relative(folder, join(item.parentPath, item.name)).split(sep).join('/'))
      .filter(name => !name.split('/').some(part => part.startsWith('.') || part === '__pycache__'))
      .toSorted()
  } catch (error) {
    throw new TrainingError(`cannot read the training code in ${folder}`, 'BRIEF_INVALID', { cause: error })
  }
  const missing = PROGRAMS.filter(name => !names.includes(name))
  if (missing.length > 0) throw new TrainingError(`${folder} has no ${missing.join(' and no ')}`, 'BRIEF_INVALID')
  const contents = names.map(name => [name, readFileSync(join(folder, name))] as const)
  if (contents.some(([, bytes]) => createHash('sha256').update(bytes).digest('hex') === tableDigest)) {
    throw new TrainingError('the training code folder contains the source table; move all copies outside the code folder', 'BRIEF_INVALID')
  }
  if (contents.reduce((sum, [, bytes]) => sum + bytes.length, 0) > MOST_BYTES) {
    throw new TrainingError(`the files in ${folder} are larger than ${String(MOST_BYTES)} bytes; keep only code there`, 'BRIEF_INVALID')
  }
  const files = Object.fromEntries(contents.map(([name, bytes]) => [name, bytes.toString('utf8')]))
  const requirements = (files['requirements.txt'] ?? '').split('\n').map(line => line.replace(/(?:^|\s)#.*$/u, '').trim()).filter(line => line !== '')
  return { files, requirements, digest: createHash('sha256').update(JSON.stringify(files)).digest('hex') }
}
