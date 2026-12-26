/** The packaged `eidolon-infra` skill, listed while the `eidolon` command it describes is installed. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import z from 'zod'
import { BUNDLED_SKILL_RANK, isSkillName } from '@deepseek-ai/dsh-skill'
import type { SkillCandidate, SkillDefinition, SkillProvider } from '@deepseek-ai/dsh-skill'

const ENTRY = fileURLToPath(new URL('../skills/eidolon-infra/SKILL.md', import.meta.url))
const Frontmatter = z.object({ name: z.string().refine(isSkillName), description: z.string().min(1) })
const DOCUMENT = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/u

/** Lists the skill once the command is there; {@link relist} refreshes a listing made before that. */
export class InfraSkillProvider implements SkillProvider {
  readonly name = 'eidolon-infra'
  private readonly candidate: SkillCandidate
  private readonly content: string
  private unlisted = false

  /**
   * @param installed - whether the command is in place.
   * @param invalidate - makes the catalog list this provider again.
   */
  constructor(private readonly installed: () => boolean, private readonly invalidate: () => void) {
    const [, head = '', body = ''] = DOCUMENT.exec(readFileSync(ENTRY, 'utf8')) ?? []
    this.content = body.trim()
    this.candidate = {
      ...Frontmatter.parse(parseYaml(head)),
      invocation: { modelInvocable: true, userInvocable: true },
      provider: this.name,
      source: 'bundled',
      rank: BUNDLED_SKILL_RANK,
      locator: ENTRY,
      resourceBase: { kind: 'opaque', description: 'The skill has no further files.' },
    }
  }

  list(): Promise<SkillCandidate[]> {
    if (this.installed()) return Promise.resolve([this.candidate])
    this.unlisted = true
    return Promise.resolve([])
  }

  /** List the skill again when the command appeared after the last listing. */
  relist(): void {
    if (!this.unlisted || !this.installed()) return
    this.unlisted = false
    this.invalidate()
  }

  get(): Promise<SkillDefinition> {
    const { rank: _rank, locator: _locator, ...summary } = this.candidate
    return Promise.resolve({ ...summary, content: this.content })
  }
}
