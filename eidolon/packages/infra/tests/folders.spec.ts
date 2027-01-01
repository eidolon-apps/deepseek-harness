/** A named folder becomes the explicit files a program receives. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { filesBelow, MOST_FILES } from '../src/train/folders.ts'

let root: string
beforeEach(() => { root = realpathSync.native(mkdtempSync(join(tmpdir(), 'eidolon-folders-'))) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const write = (...paths: string[]): void => {
  for (const path of paths) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), path)
  }
}

it('lists every file below a folder without hidden ones and caches', () => {
  write('repo/train.py', 'repo/src/__init__.py', 'repo/src/net.py', 'repo/.git/config', 'repo/.env', 'repo/src/__pycache__/net.pyc', 'other.py')
  const files = ['repo/src/__init__.py', 'repo/src/net.py', 'repo/train.py']
  expect(filesBelow(root, 'repo/')).toEqual(files)
  expect(filesBelow(root, 'repo')).toEqual(files)
})

it('leaves files, missing names and places outside the working directory to the ordinary check', () => {
  write('data.csv')
  for (const name of ['data.csv', 'missing/', '', '/', '.', '..', '../', '.hidden/', '/etc/']) expect(filesBelow(root, name), name).toBeUndefined()
  symlinkSync(tmpdir(), join(root, 'linked'))
  expect(filesBelow(root, 'linked/')).toBeUndefined()
})

it('names what it cannot send instead of leaving it out silently', () => {
  write('set/a.png', 'set/a (1).png')
  expect(() => filesBelow(root, 'set/')).toThrow('"set/a (1).png"')
  write('code/main.py')
  symlinkSync(join(root, 'set'), join(root, 'code/set'))
  expect(() => filesBelow(root, 'code')).toThrow('"code/set"')
  mkdirSync(join(root, 'empty'))
  expect(() => filesBelow(root, 'empty')).toThrow('holds no files')
})

it('refuses a folder with more files than one trial may name', () => {
  write(...Array.from({ length: MOST_FILES + 1 }, (_, index) => `many/${String(index)}.txt`))
  expect(() => filesBelow(root, 'many/')).toThrow('pack the data into one archive')
})
