/** Execution policy for disposable, model-driven evaluations. Never install in an interactive profile. */
import { resolve, sep } from 'node:path'

const training = new Set(['train_plan', 'train_status', 'train_report', 'train_inspect', 'train_brief', 'train_run',
  'train_baseline', 'train_errors', 'train_stop', 'train_deliver', 'train_suggest_revision', 'train_review', 'train_verify'])

/** @param root - isolated workspace containing only generated regular files.
 * @param name - registered tool. @param args - model arguments.
 * @returns whether the request can proceed to normal tool validation and approval.
 */
export function permitted(root, name, args) {
  const local = path => typeof path === 'string' && !path.includes('\0')
    && (resolve(root, path) === root || resolve(root, path).startsWith(root + sep))
    && !path.split(/[\\/]/u).some(part => part.startsWith('.') && part.length > 1)
  const guides = ['classification.md', 'execution.md']
  if (name === 'read' && guides.some(file => args.file_path === resolve(root, '../profiles/sdk/node_modules/@eidolon-apps/dsh-infra/skills/eidolon-training', file))) return true
  if (name === 'skill') return args.name === 'eidolon-training'
  if (training.has(name)) {
    if (args.file && !local(args.file)) return false
    if (args.files && (!Array.isArray(args.files) || !args.files.every(local))) return false
    return true
  }
  if (['read', 'write', 'edit'].includes(name)) return local(args.file_path)
  if (name === 'apply_patch') {
    const paths = args.input?.split('\n').filter(line => line.startsWith('*** ') && line.includes(': '))
    return !!paths?.length && paths.every(line => /^\*\*\* (?:Add File|Update File|Delete File|Move to): /u.test(line)
      && local(line.slice(line.indexOf(': ') + 2)))
  }
  if (name === 'glob' || name === 'grep') return local(args.path ?? '.') && (name !== 'glob' || local(args.pattern))
  return false
}

/** @param ctx - SDK Host scoped to the isolated evaluation. */
export function apply(ctx) {
  const root = process.env.EIDOLON_BLIND_ROOT
  if (!root || process.cwd() !== root) throw new Error('The blind profile requires a disposable workspace')
  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    return permitted(root, exec.name, exec.arguments) ? decision :
      { kind: 'deny', reason: 'This test workspace permits local file edits and reviewed tools only. No shell, external tools or network jobs.' }
  })
}
