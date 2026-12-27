import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Blueprint } from '../kernel/types.ts'
import type { StepInfo } from '../engine/engine.ts'
import type { Tool } from '../agents/provider.ts'
import { obj, str } from '../agents/schema.ts'
import { clear } from '../sandbox/confine.ts'
import type { Trial } from './allocation.ts'
import type { Fault } from './strength.ts'
import type { Workforce } from './workforce.ts'
import * as C from './contracts.ts'
import { HARNESS_GUIDE, systemFor } from './roles.ts'

/** A promise of a real product, and planted faults that the check in use is known to notice. */
export interface ExamQuestion {
  id: string
  statement: string
  faults: Fault[]
}

/**
 * The exam for writing checks. A model gets what QA gets: the specification and no code. Its check is then tried: against
 * nothing at all, against the product as it is, and against copies with one fault each. No model marks the answers.
 */
export async function examineChecks(o: {
  project: string
  info: StepInfo
  spec: string
  dir: string
  plan: Blueprint
  idea: string
  questions: ExamQuestion[]
  workforce: Workforce
  /** What is wrong with a check that has to fail where there is no product, or null. */
  vacuous(source: string): Promise<string | null>
  holds(source: string): Promise<boolean>
  notices(source: string, fault: Fault): Promise<boolean>
  cost(): { costUsd: number; seconds: number }
}): Promise<Trial[]> {
  const file = (id: string) => join(o.dir, 'checks', `${id}.mjs`),
    read = (id: string) => (existsSync(file(id)) ? readFileSync(file(id), 'utf8') : null)
  clear(o.dir)
  mkdirSync(join(o.dir, 'checks'), { recursive: true })
  writeFileSync(join(o.dir, 'HARNESS.md'), HARNESS_GUIDE)
  writeFileSync(
    join(o.dir, 'SPECIFICATION.md'),
    `# ${o.plan.name}\n${o.plan.summary}\n\nSurface: ${o.plan.runtime.surface}\n\n# What the owner asked for, in their own words\n${o.idea}\n\n# Contract\n${o.plan.contract}\n`,
  )
  const tool: Tool = {
    name: 'try_check',
    description: 'Run one check against the null product. It should fail there, for the right reason.',
    input: obj({ claim: str('claim id') }),
    run: async (a) => {
      if (!o.questions.some((q) => q.id === a.claim)) throw new Error('unknown claim')
      const source = read(a.claim)
      if (source === null) return { text: 'Not acceptable: the file does not exist' }
      const problem = await o.vacuous(source)
      return { text: problem ? `Not acceptable: ${problem}` : 'Loads, and fails against the null product.' }
    },
  }
  try {
    let gone = ''
    await o.workforce
      .run({
        project: o.project,
        role: 'qa',
        spec: o.spec,
        info: o.info,
        cwd: o.dir,
        files: 'write',
        tools: [tool],
        schema: C.CHECKS,
        system: systemFor('qa'),
        prompt: `Read SPECIFICATION.md and HARNESS.md, then write one check for each of these claims:\n${o.questions.map((q) => `- ${q.id}: ${q.statement}`).join('\n')}`,
      })
      .catch((e) => {
        if (o.info.signal.aborted || e.name === 'Parked') throw e
        gone = String(e.message).slice(0, 200)
      })
    const spent = o.cost(),
      out: Trial[] = []
    for (const q of o.questions) {
      const source = read(q.id),
        mark = async (): Promise<[boolean, string]> => {
          if (source === null) return [false, gone ? `The session failed: ${gone}` : 'Wrote no check']
          const empty = await o.vacuous(source)
          if (empty) return [false, `Proves nothing: ${empty.slice(0, 200)}`]
          if (!(await o.holds(source))) return [false, 'Raises a false alarm: it fails on the product that keeps the promise']
          let seen = 0
          for (const f of q.faults) if (await o.notices(source, f)) seen++
          return [seen * 2 >= q.faults.length, `Noticed ${seen} of ${q.faults.length} faults`]
        }
      const [pass, detail] = await mark()
      out.push({
        need: 'qa',
        spec: o.spec,
        item: `${o.project}/${q.id}`,
        pass,
        detail,
        costUsd: spent.costUsd / o.questions.length,
        seconds: spent.seconds / o.questions.length,
        at: Date.now(),
      })
    }
    return out
  } finally {
    clear(o.dir)
  }
}
