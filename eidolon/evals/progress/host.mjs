/**
 * In-process part of one attempt: keep the agent inside its workspace and copy its published training record.
 * Never install it in an interactive profile.
 */
import { appendFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

export const name = 'eidolon-progress-host'
export const inject = ['tools']

const POLL_MS = 1000
const local = new Set(['read', 'write', 'edit', 'glob', 'grep', 'apply_patch', 'read_image'])
const plain = /^(?:train_\w+|skill|ask_user_question|todo\w*|job_\w+|update_progress|present\w*)$/u

/**
 * @param roots - folders the agent may use, with the workspace first.
 * @param tool - registered tool name.
 * @param args - model arguments.
 * @returns whether the call stays inside the case.
 */
export function permitted(roots, tool, args = {}) {
  const [workspace] = roots
  const inside = (path, allowed) => typeof path === 'string' && !path.includes('\0')
    && allowed.some(root => resolve(workspace, path) === root || resolve(workspace, path).startsWith(root + sep))
  if (plain.test(tool)) return true
  if (!local.has(tool)) return false
  if (tool === 'apply_patch') {
    const targets = String(args.input ?? '').split('\n').filter(line => /^\*\*\* (?:Add File|Update File|Delete File|Move to): /u.test(line))
    return targets.length > 0 && targets.every(line => inside(line.slice(line.indexOf(': ') + 2), [workspace]))
  }
  const path = args.file_path ?? args.path ?? '.'
  if (tool === 'glob' && String(args.pattern ?? '').split('/').includes('..')) return false
  return inside(path, tool === 'write' || tool === 'edit' ? [workspace] : roots)
}

/** @param ctx - SDK Host of one disposable attempt. */
export function apply(ctx) {
  const { EIDOLON_PROGRESS_ROOTS: list, EIDOLON_PROGRESS_FACTS: folder } = process.env
  if (!list || !folder) throw new Error('This plugin runs only inside a progress test')
  const roots = JSON.parse(list)
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (!permitted(roots, exec.name, exec.arguments)) {
      appendFileSync(join(folder, 'denied.jsonl'), JSON.stringify({ tool: exec.name, command: exec.arguments?.command, args: JSON.stringify(exec.arguments ?? null).slice(0, 2000) }) + '\n')
      return { kind: 'deny', reason: 'This workspace has no command line and no access outside its folder. Use the file tools and the training tools.' }
    }
    return next()
  })
  ctx.inject(['eidolonPlaygrounds'], scope => {
    const store = scope.get('eidolonPlaygrounds')
    let saved = -1
    const copy = () => {
      const record = store.get(process.env.EIDOLON_PROGRESS_SESSION)
      if (!record || record.revision === saved) return
      const path = join(folder, 'record.json')
      writeFileSync(path + '.next', JSON.stringify(record))
      renameSync(path + '.next', path)
      saved = record.revision
    }
    scope.effect(() => {
      const timer = setInterval(copy, POLL_MS)
      return () => { clearInterval(timer); copy() }
    }, 'progress: copy the training record')
  })
}
