/** Turns a named folder into the explicit files a program receives, so that the record and the card still name each one. */

import { lstatSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { TrainingError } from './error.ts'
import { validPaths } from './program.ts'

/** Most files of one trial. Each is named in the record and checked by its digest. */
export const MOST_FILES = 500
/** Folders that tools create again by themselves. */
const CACHES: ReadonlySet<string> = new Set(['__pycache__', 'node_modules'])
const SHOWN = 5

/**
 * @param root - working directory.
 * @param name - path of a folder below it, with or without a trailing slash.
 * @returns the regular files below the folder, relative to the working directory, or nothing when the name is no folder. Hidden files and caches are left out.
 * @throws {TrainingError} when the folder holds links, names that cannot be sent, or more than {@link MOST_FILES} files.
 */
export function filesBelow(root: string, name: string): string[] | undefined {
  const folder = name.replace(/\/+$/u, '')
  if (!folder || !validPaths([folder]) || !lstatSync(resolve(root, folder), { throwIfNoEntry: false })?.isDirectory()) return
  const files: string[] = []
  const refused: string[] = []
  const walk = (place: string): void => {
    for (const entry of readdirSync(join(root, place), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const path = `${place}/${entry.name}`
      if (entry.name.startsWith('.') || CACHES.has(entry.name)) continue
      if (!validPaths([path]) || !(entry.isDirectory() || entry.isFile())) refused.push(path)
      else if (entry.isDirectory()) walk(path)
      else files.push(path)
      if (files.length > MOST_FILES) {
        throw new TrainingError(`Nothing was saved. "${folder}" holds more than ${String(MOST_FILES)} files. Name only the folders the program needs, or pack the data into one archive that the program unpacks.`, 'TRIAL_INVALID')
      }
    }
  }
  walk(folder)
  if (refused.length) {
    throw new TrainingError(`Nothing was saved. These entries of "${folder}" are links or have names that cannot be sent: ${refused.slice(0, SHOWN).map(path => JSON.stringify(path)).join(', ')}${refused.length > SHOWN ? ` and ${String(refused.length - SHOWN)} more` : ''}. Name the folders and files without them.`, 'TRIAL_INVALID')
  }
  if (!files.length) throw new TrainingError(`Nothing was saved. "${folder}" holds no files to send.`, 'TRIAL_INVALID')
  return files
}
