/** Tells the agent, before every request, what the project has decided. */

import type { Brief, Measure } from './brief.ts'
import type { Project, Run } from './record.ts'

const SHARE = { miss: 'missed', false_alarm: 'falsely reported', wrong: 'wrong', manual: 'handed to a person' } as const
const SIGN = { from: '>=', before: '<', is: '=', not: '!=' } as const
const named = ({ metric, of }: Measure): string => of === undefined ? SHARE[metric] : `"${of}" ${SHARE[metric]}`

/**
 * Describe one version.
 * @param brief - the version.
 * @returns one line per part, without the table's contents.
 */
export function describe({ version, standardVersion, draft, facts }: Brief): string[] {
  const { data, standard, method } = draft
  const filters = data.filters.map(({ column, op, value }) => `${column} ${SIGN[op]} ${value}`)
  return [
    `Brief version ${String(version)}, standard version ${String(standardVersion)}.`,
    `Goal, in the user's words: ${draft.goal}`,
    `Data: ${data.file}; input ${data.input.join(', ')}; answer ${data.answer}`
    + (filters.length === 0 ? '' : `; only rows with ${filters.join(' and ')}`)
    + (data.current === undefined ? '' : `; ${data.current} holds what is used today`)
    + `. Rows: ${String(facts.train)} training, ${String(facts.dev)} self-test, ${String(facts.test)} acceptance, ${String(facts.filtered)} left out.`,
    ...facts.comparison ? [`Teacher disagrees on ${String(facts.comparison.disagreements)} of ${String(facts.comparison.compared)} training rows with a reference. Differences do not establish which label is right.`] : [],
    `Limits: ${standard.limits.map(limit => `${named(limit)} at most ${String(limit.max)}%`).join('; ')}. Versions are compared by ${named(standard.main)}.`,
    ...draft.rules.map(rule => `Requirement: ${rule}`),
    method === undefined
      ? 'Method: not chosen.'
      : `Method: ${method.summary}; code in ${method.code}; ${method.gpus === 0 ? 'CPU only' : `${String(method.gpus)} GPU`}${method.memory_gib === undefined ? '' : `, ${String(method.memory_gib)} GiB of memory`}; parameters ${JSON.stringify(method.params)}.`,
    ...draft.minutes === undefined ? [] : [`Time limit: ${String(draft.minutes)} minutes for training and acceptance together.`],
    ...draft.suggested.length === 0 ? [] : [`Chosen by you, not by the user: ${draft.suggested.join(', ')}.`],
  ]
}

/**
 * Describe a run in one line.
 * @param run - the run.
 * @returns its state and, when it was judged, the outcome of the acceptance.
 */
export function describeRun({ id, version, end }: Run): string {
  if (end === undefined) return `${id} (version ${String(version)}) has not ended.`
  if (end.result === undefined) return `${id} (version ${String(version)}) ${end.status}.`
  const { verdict, limits } = end.result.acceptance
  const scores = limits.map(({ name, value, max }) => `${name} ${String(value)}% of at most ${String(max)}%`).join(', ')
  return `${id} (version ${String(version)}) done; acceptance ${verdict}: ${scores}.`
}

/**
 * Describe the project for the next request.
 * @param project - the project.
 * @returns the newest version and the last run, or nothing before the first version.
 */
export function describeProject(project: Project): string {
  const { brief, work } = project
  const scope = work.revision
    ? [`Work plan revision ${String(work.revision)} in this folder. Read the current scope before acting. No prior approval carries over.`]
    : []
  if (brief === undefined) return scope.join('\n')
  const last = project.runs.at(-1)
  return [
    ...scope,
    'Training project in this folder. What follows is recorded and holds in every conversation here; the user can change any of it. The table was already checked for this version, so inspect it again only when the user changed it or asks about it. Load the eidolon-training skill before you act on it.',
    ...describe(brief), last === undefined ? 'No run yet.' : describeRun(last),
  ].join('\n')
}
