/** An Eidolon Infra that follows a script: it "trains" a nearest-centroid classifier at once, or fails as told. */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { EidolonInfra, ProgramOutcome } from '../../src/service.ts'

interface Order {
  train: { id: number; input: string; answer: string }[]
  dev: { id: number; input: string }[]
  test: { id: number; input: string }[]
}

const pairs = (text: string): string[] => Array.from({ length: Math.max(text.length - 1, 0) }, (_, index) => text.slice(index, index + 2))

/** Answer rows by the class whose training rows share the most character pairs with them. */
function classify(order: Order, rows: Order['dev']): { id: number; output: string; confidence: number }[] {
  const classes = new Map<string, Map<string, number>>()
  for (const { input, answer } of order.train) {
    const counts = classes.get(answer) ?? new Map<string, number>()
    classes.set(answer, counts)
    for (const pair of pairs(input)) counts.set(pair, (counts.get(pair) ?? 0) + 1)
  }
  return rows.map(({ id, input }) => {
    const scores = [...classes].map(([answer, counts]) => {
      const size = Math.sqrt([...counts.values()].reduce((sum, count) => sum + count * count, 0))
      return [answer, pairs(input).reduce((sum, pair) => sum + (counts.get(pair) ?? 0), 0) / size] as const
    }).toSorted((a, b) => b[1] - a[1])
    const [best, second] = scores
    const total = (best?.[1] ?? 0) + (second?.[1] ?? 0)
    return { id, output: best?.[0] ?? '', confidence: total === 0 ? 0.5 : Math.round(1000 * (best?.[1] ?? 0) / total) / 1000 }
  })
}

/** What the scripted site does with the commands it receives. */
export class ScriptedInfra implements Pick<EidolonInfra, 'available' | 'python'> {
  /** `start`, `follow`, and `stop` commands so far, with the order file's name. */
  readonly commands: string[] = []
  /** Non-secret identity advertised by the CLI to approval and dispatch. */
  readonly identity = { site: 'https://test.invalid', workspace: 'team', user: 'test-user', environment: 'dev' }
  /** Errors of the next runs, in order; a run without one succeeds. */
  faults: string[] = []
  /** While set, a submitted run waits; calling it lets the run finish. */
  release: (() => void) | undefined
  private cancel: (() => void) | undefined
  /** Makes results worse: this many rows answered `from` get `to` instead, in the self-test and the acceptance rows each. */
  spoil: { from: string; to: string; count: number } | undefined
  /** Answers rows instead of the classifier, for a model that is right where the table is not. */
  oracle: ((input: string) => string | undefined) | undefined
  /** Whether submitted runs wait for {@link release}. */
  hold = false
  installed = true
  /** How long a run trains, in milliseconds. */
  duration = 0

  available(): boolean { return this.installed }

  async python(argv: readonly [string, ...string[]], options: { onLine: (line: string) => void; signal: AbortSignal }): Promise<ProgramOutcome> {
    const [, command = '', path = ''] = argv
    if (argv[0].endsWith('identity.py')) {
      options.onLine(JSON.stringify(this.identity))
      return { exitCode: 0, stderr: '' }
    }
    this.commands.push(`${command} ${path.split('/').at(-1) ?? ''}`)
    const say = (stage: string, more: object = {}): void => { options.onLine(JSON.stringify({ stage, ...more })) }
    const call = path.replace(/\.json$/u, '.call')
    const result = path.replace(/\.json$/u, '.result.json')
    const released = () => writeFileSync(path.replace(/\.json$/u, '.release.json'), JSON.stringify({
      app: 'ap-test', call: 'fc-scripted', state: 'STOPPED', tasks: 0,
    }))
    if (command === 'stop') {
      released()
      this.cancel?.()
      say('stopped')
      return { exitCode: 0, stderr: '' }
    }
    if (command === 'start') {
      say('preparing')
      writeFileSync(call, 'fc-scripted')
      say('submitted')
    } else if (!existsSync(call)) {
      writeFileSync(result, JSON.stringify({ error: 'interrupted', detail: '' }))
      say('finished')
      return { exitCode: 0, stderr: '' }
    }
    say('training', { seconds: 12, line: 'epoch 1 of 3' })
    const stopped = await new Promise<boolean>((resolve) => {
      this.cancel = () => { resolve(true) }
      this.release = () => { resolve(false) }
      options.signal.addEventListener('abort', () => { resolve(true) }, { once: true })
      if (!this.hold) setTimeout(() => { resolve(false) }, this.duration)
    })
    this.cancel = undefined
    this.release = undefined
    if (stopped) return { exitCode: options.signal.aborted ? null : 1, stderr: 'the run was cancelled' }
    if (options.signal.aborted) return { exitCode: null, stderr: '' }
    const fault = this.faults.shift()
    const order = JSON.parse(readFileSync(path, 'utf8')) as Order
    writeFileSync(result, JSON.stringify(fault === undefined
      ? { seconds: 40, dev: this.answers(order, order.dev), test: this.answers(order, order.test) }
      : { seconds: 20, error: 'code', detail: fault }))
    released()
    say('finished')
    return { exitCode: 0, stderr: '' }
  }

  private answers(order: Order, asked: Order['dev']): ReturnType<typeof classify> {
    let left = this.spoil?.count ?? 0
    return classify(order, asked).map((row, index) => {
      const known = this.oracle?.(asked[index]?.input ?? '')
      const answer = known === undefined ? row : { ...row, output: known, confidence: 0.95 }
      if (left === 0 || answer.output !== this.spoil?.from) return answer
      left -= 1
      return { ...answer, output: this.spoil.to }
    })
  }
}
