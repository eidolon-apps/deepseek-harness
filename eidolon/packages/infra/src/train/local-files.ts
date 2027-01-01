/** Bounded reads of regular files that nobody replaced or linked. */

import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { dirname } from 'node:path'
import { TrainingError } from './error.ts'

/**
 * @param path - a file in its canonical authorized folder.
 * @param maxBytes - maximum size to read.
 * @returns bytes from the verified file descriptor, in the source encoding.
 * @throws {TrainingError} on linked, non-regular, oversized or changing files.
 */
export function readLocalBytes(path: string, maxBytes: number): Buffer {
  const directory = dirname(path)
  if (!lstatSync(directory).isDirectory() || realpathSync.native(directory) !== directory || !lstatSync(path).isFile()) {
    throw new TrainingError('This is not a local file.', 'DATA_UNREADABLE')
  }
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(file)
    const current = lstatSync(path)
    if (!info.isFile() || info.nlink !== 1 || info.dev !== current.dev || info.ino !== current.ino || realpathSync.native(path) !== path) {
      throw new TrainingError('The file is linked or not a regular file.', 'DATA_UNREADABLE')
    }
    if (info.size > maxBytes) throw new TrainingError('The file exceeds the size limit of this workspace.', 'DATA_UNREADABLE')
    const data = Buffer.alloc(info.size + 1)
    if (readSync(file, data) !== info.size) throw new TrainingError('The file changed while it was read.', 'DATA_UNREADABLE')
    return data.subarray(0, info.size)
  } finally { closeSync(file) }
}

/** @param path - a local text file. @param maxBytes - maximum size to read. @returns its text, decoded as UTF-8. */
export function readLocalFile(path: string, maxBytes: number): string {
  return readLocalBytes(path, maxBytes).toString('utf8')
}
