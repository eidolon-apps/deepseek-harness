/** Strict file and result protocol for user programs on Infra. Host code never imports them. */
import { createHash } from 'node:crypto'
import { z } from 'zod'

const path = z.string().max(240).regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*(?:\/[\p{L}\p{N}_-][\p{L}\p{N}_. -]*)*$/u)
  .refine(value => value.split('/').every(segment => !/[. ]$/u.test(segment)))
const distinct = (values: string[]) => new Set(values).size === values.length
/** @param paths - explicit, relative names. @returns whether no file shadows another or a directory. */
export function validPaths(paths: string[]): boolean {
  const names = new Set(paths)
  return names.size === paths.length && paths.every(name => path.safeParse(name).success
    && !name.split('/').some((_, index, parts) => index && names.has(parts.slice(0, index).join('/'))))
}

/**
 * @param entry - Python entry relative to the workspace.
 * @param files - complete list staged for the program.
 * @returns the field to correct, without reflecting path contents.
 */
export function inputIssue(entry: string, files: readonly string[]): string | undefined {
  if (entry.startsWith('outputs/')) return 'Move experiment.entry outside outputs/ and list its new path in files. Only results go in outputs/.'
  const reserved = files.findIndex(file => file === 'outputs' || file.startsWith('outputs/'))
  if (reserved >= 0) return `Move files[${reserved}] outside outputs/. Declare results in experiment.outputs relative to outputs/.`
  if (!files.includes(entry)) return 'Include the exact experiment.entry path in files, relative to the workspace.'
}

/** Only named files enter the job. Packages use exact registry versions, without shell or index options. */
export const experimentSpec = z.strictObject({
  entry: path.refine(name => name.endsWith('.py')),
  outputs: z.array(path).min(1).refine(validPaths),
  packages: z.array(z.string().max(160).regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*==[0-9][A-Za-z0-9.+!_-]*$/u)).refine(distinct).optional(),
  seconds: z.int().positive().max(86400), gpus: z.int().nonnegative(),
})
const digest = z.string().regex(/^[0-9a-f]{64}$/u)
const artifact = z.strictObject({ path, bytes: z.int().positive(), digest })
const metric = z.strictObject({ name: z.string().min(1).max(120).regex(/^[^\p{Cc}\p{Cf}]+$/u), value: z.number().finite() })
/** A verified readback covers all declared paths, including missing or empty outputs. */
export const manifest = z.strictObject({
  files: z.array(artifact), missing: z.array(path), metrics: z.array(metric), reloaded: z.literal(true),
}).refine(value => distinct(value.metrics.map(row => row.name))
  && validPaths([...value.files.map(file => file.path), ...value.missing])
  && (!value.metrics.length || value.files.some(file => file.path === 'metrics.json')))

/** @param spec - approved output names. @param data - verified files and missing results.
 * @returns whether every approved path appears exactly once, with no unexpected additions.
 */
export function matchesOutputs(spec: z.infer<typeof experimentSpec>, data: z.infer<typeof manifest>): boolean {
  const names = new Set([...data.files.map(file => file.path), ...data.missing])
  return names.size === spec.outputs.length && spec.outputs.every(name => names.has(name))
}

/** @param value - normalized readback. @returns stable id for the immutable output set. */
export function manifestDigest(value: z.infer<typeof manifest>): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
