/** Strict file and result protocol for user programs on Infra. Host code never imports them. */
import { z } from 'zod'
import { TRIAL_ID } from '../shared/links.ts'
import type { TrialId } from '../shared/trials.ts'

const path = z.string().max(240).regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*(?:\/[\p{L}\p{N}_-][\p{L}\p{N}_. -]*)*$/u)
  .refine(value => value.split('/').every(segment => !/[. ]$/u.test(segment)))
/** A declared result or an earlier one. A trailing slash names a whole directory. */
const location = z.string().max(240).refine(value => path.safeParse(value.replace(/\/$/u, '')).success)
const distinct = (values: string[]) => new Set(values).size === values.length
/** @returns whether no name repeats another or lies below it. */
function separate(paths: string[]): boolean {
  const names = new Set(paths)
  return names.size === paths.length
    && paths.every(name => !name.split('/').some((_, index, parts) => index && names.has(parts.slice(0, index).join('/'))))
}
/** @param paths - explicit, relative names. @returns whether no file shadows another or a directory. */
export function validPaths(paths: string[]): boolean {
  return paths.every(name => path.safeParse(name).success) && separate(paths)
}

/** Names the program's own measurements use below outputs/. */
const MEASURED = ['metrics.json', 'metrics.jsonl', 'samples.jsonl']

/**
 * @param entry - Python entry relative to the workspace.
 * @param files - complete list staged for the program.
 * @param outputs - declared results. Without them no file may come from outputs/.
 * @returns the field to correct, without reflecting path contents.
 */
export function inputIssue(entry: string, files: readonly string[], outputs?: readonly string[]): string | undefined {
  const results = outputs && [...MEASURED, ...outputs.map(name => name.replace(/\/$/u, ''))]
  // A staged file in the place of a result would be accepted as if the program had written it.
  const taken = (file: string) => file === 'outputs' || (file.startsWith('outputs/')
    && (!results || results.some(name => `outputs/${name}/`.startsWith(file + '/') || file.startsWith(`outputs/${name}/`))))
  if (taken(entry)) return 'Move entry out of the place of a result in outputs/ and list its new path in files.'
  const reserved = files.findIndex(taken)
  if (reserved >= 0) return `Move files[${reserved}] out of the place of a result in outputs/. Declare results in outputs relative to outputs/.`
  if (!files.includes(entry)) return 'Include the exact entry path in files, relative to the workspace.'
}

/**
 * Installed for every program without a GPU. One shared set lets a site build and store its environment once.
 * PyTorch is left out because it alone takes most of that first build, and work on tables does not need it.
 */
export const CPU_PACKAGES: readonly string[] = ['numpy==2.2.6', 'pandas==2.3.3', 'scikit-learn==1.7.2']
/** Installed for every program with a GPU. */
export const GPU_PACKAGES: readonly string[] = [
  ...CPU_PACKAGES, 'torch==2.9.1', 'transformers==4.57.3', 'peft==0.18.0', 'accelerate==1.16.0', 'datasets==4.4.1',
]
const packageName = (requirement: string): string => requirement.toLowerCase().replace(/[-_.]+(?=.*==)/gu, '-')

/** Python of every trusted step, and of programs that ask for no other. */
export const PYTHON = '3.13'
/** Other versions a program can ask for. The preinstalled packages have ready-made wheels for each of them. */
export const OTHER_PYTHONS = ['3.10', '3.11', '3.12'] as const

/**
 * @param environment - preinstalled packages.
 * @param requested - packages the trial names.
 * @returns those outside the environment. They are installed in a second step, which leaves the stored environment as it is.
 */
export function addedPackages(environment: readonly string[], requested: readonly string[] = []): string[] {
  const installed = new Set(environment.map(packageName))
  return requested.filter(name => !installed.has(packageName(name)))
}

const requirement = z.string().max(160).regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*==[0-9][A-Za-z0-9.+!_-]*$/u)
/** A public repository at one full commit. A branch or tag could change after the approval, and a login would end up in the record. */
const repository = z.string().max(400)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]* @ git\+https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9_.~-]+)+@[0-9a-f]{40}(?:#subdirectory=[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)?$/u)
/** Name of a Debian package. It reaches the build as one argument, never as an option. */
const debian = z.string().max(100).regex(/^[a-z0-9][a-z0-9+.-]+$/u)

/** @param value - configured package. @returns whether it names one exact registry version. */
export function exactPackage(value: string): boolean { return requirement.safeParse(value).success }

/** @param value - one entry of packages. @returns the host and path of the repository it is installed from, or nothing for a registry version. */
export function repositoryOf(value: string): string | undefined {
  return repository.safeParse(value).success ? / @ git\+https:\/\/(.+)@/u.exec(value)?.[1]?.replace(/\.git$/u, '') : undefined
}

/** Name that the agent or the user gave a trial. */
export const trialId = z.string().regex(TRIAL_ID).transform(value => value as TrialId)
/** Name of one attempt. It is also the name of its folder on the volume. */
export const runId = z.string().regex(/^trial-[a-f0-9-]{36}$/u)

/** Results of an earlier run, pinned to one receipt. */
const input = z.strictObject({
  id: trialId, version: z.int().positive(), run: runId, path: location, as: path,
})

/** Only named files enter the job. Packages are exact registry versions or commits, without shell or index options. */
export const programSpec = z.strictObject({
  entry: path.refine(name => name.endsWith('.py')),
  outputs: z.array(location).min(1).refine(values => validPaths(values.map(value => value.replace(/\/$/u, '')))),
  packages: z.array(z.union([requirement, repository])).refine(distinct).optional(),
  python: z.enum(OTHER_PYTHONS).optional(), system: z.array(debian).min(1).max(40).refine(distinct).optional(),
  seconds: z.int().positive().max(86400), gpus: z.int().nonnegative(),
  cpus: z.int().positive().optional(), memoryGiB: z.int().positive().optional(),
  network: z.literal(true).optional(),
  uses: z.array(input).min(1).refine(rows => validPaths(rows.map(row => row.as))).optional(),
})
const digest = z.string().regex(/^[0-9a-f]{64}$/u)
/** Programs name their files freely below a declared folder. The worker lists no hidden, invisible or reserved names. */
const saved = z.string().max(480).refine(name => name.split('/')
  .every(part => /^(?![. ])[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\/:*?"<>|]+(?<![. ])$/u.test(part)))
const artifact = z.strictObject({ path: saved, bytes: z.int().positive(), digest })
const metric = z.strictObject({ name: z.string().min(1).max(120).regex(/^[^\p{Cc}\p{Cf}]+$/u), value: z.number().finite() })
/** Curves reported while the program runs and in its receipt. */
export const series = z.array(z.strictObject({
  name: metric.shape.name,
  points: z.array(z.strictObject({ step: z.number().finite(), value: z.number().finite() })).min(1).max(200),
})).min(1).max(12).refine(rows => distinct(rows.map(row => row.name)))
/** Why an attempt was not accepted. Program output never enters the record. */
export const failure = z.strictObject({
  reason: z.enum(['program', 'timeout', 'memory', 'setup', 'output', 'lost', 'platform', 'denied', 'interrupted']), exitCode: z.int().optional(),
})
/** A verified readback covers all declared paths, including missing or empty outputs. */
export const manifest = z.strictObject({
  files: z.array(artifact), missing: z.array(location), metrics: z.array(metric), reloaded: z.literal(true),
  series: series.optional(), samples: z.int().positive().optional(),
}).refine(value => distinct(value.metrics.map(row => row.name))
  && separate([...value.files.map(file => file.path), ...value.missing.map(name => name.replace(/\/$/u, ''))])
  && (!value.metrics.length || value.files.some(file => file.path === 'metrics.json')))

/** @param name - a declared file, or a folder with a trailing slash. @param file - saved path. @returns whether the name includes the file. */
export function covers(name: string, file: string): boolean { return name.endsWith('/') ? file.startsWith(name) : file === name }

/** @param spec - approved output names. @param data - verified files and missing results.
 * @returns whether every approved file or directory is either present or reported missing. Only the measurements may be saved undeclared.
 */
export function matchesOutputs(spec: z.infer<typeof programSpec>, data: z.infer<typeof manifest>): boolean {
  const missing = new Set(data.missing)
  return data.missing.every(name => spec.outputs.includes(name))
    && spec.outputs.every(name => data.files.some(file => covers(name, file.path)) !== missing.has(name))
    && data.files.every(file => file.path === 'metrics.json' || spec.outputs.some(name => covers(name, file.path)))
}
