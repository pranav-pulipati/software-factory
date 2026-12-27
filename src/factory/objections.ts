import { posix } from 'node:path'
import type { Blueprint } from '../kernel/types.ts'
import type { Tool } from '../agents/provider.ts'
import { list, obj, str } from '../agents/schema.ts'

export interface Objection {
  why: string
  said: { file: string; text: string }[]
}
const MOST = 6,
  LENGTH = 4000
/**
 * What the engineer of an existing repository says against a finding. The contract was written down once, and the owner goes on
 * committing: a check made from an old line of it can never hold. The engineer sees that in the code, and is a party to
 * it, so their word counts for nothing here. What counts is the owner's own files as they were before the work, which are
 * read from the owner's commit and not from the workspace.
 */
export class Objections {
  #made = new Map<string, Objection>()
  of(p: string, claim: string) {
    return this.#made.get(`${p} ${claim}`)
  }
  settled(p: string, claim: string) {
    this.#made.delete(`${p} ${claim}`)
  }
  tool(p: string, claims: () => { id: string; title: string }[], read: (file: string) => Promise<string>): Tool {
    return {
      name: 'object',
      description:
        'When a finding asks for something that the repository itself says is wrong or no longer so, in files that were there before your work: name those files. An independent judge reads them as the owner had them, and decides. Your own files and tests do not count.',
      input: obj({
        claim: str('the claim of the finding, word for word'),
        why: str('what the finding expects, what the repository says instead, and how you saw it: at most 120 words'),
        files: list(str(), 'up to 6 files that say so, each with its lines: docs/guide.md:40-72'),
      }),
      run: async ({ claim, why, files }) => {
        const plain = (x: string) => x.replace(/\s+/g, ' ').trim(),
          of = claims().find((x) => x.id === claim || plain(x.title) === plain(claim))
        if (!of) return { text: 'There is no such claim. Give its words as the finding has them.' }
        const said: Objection['said'] = [],
          missing: string[] = []
        for (const x of (files as string[]).slice(0, MOST)) {
          const [, path, from, to] = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/.exec(x.trim()) ?? [],
            file = posix.normalize((path ?? '').replace(/^\/work\//, '')),
            text = await read(file).catch(() => null)
          if (text === null || text.includes('\0')) {
            missing.push(file)
            continue
          }
          const lines = text.split('\n'),
            first = from ? Math.max(1, Number(from) - 3) : 1
          said.push({
            file: from ? `${file}, from line ${first}` : file,
            text: lines
              .slice(first - 1, from ? Number(to ?? from) + 3 : undefined)
              .join('\n')
              .slice(0, LENGTH),
          })
        }
        const lost = missing.length ? ` Not there before your work, so not counted: ${missing.join(', ')}.` : ''
        if (!said.length) return { text: `Nothing to judge by.${lost} Name files that the owner had already.` }
        this.#made.set(`${p} ${of.id}`, { why, said })
        return {
          text: `Noted.${lost} Leave right work as it is, put right whatever else was found, and hand in: the judge reads these files then.`,
        }
      },
    }
  }
}
export const objection = (o: Objection | undefined) =>
  o
    ? `The engineer objects. They are a party to this, so what they say proves nothing by itself: ${o.why}\nThe files they point to, from the owner's repository as it was before this work:\n${o.said.map((x) => `### ${x.file}\n\`\`\`\n${x.text}\n\`\`\``).join('\n')}\nWhere these files show plainly that the contract describes an older state of the repository, and the check follows the contract in that, the verdict is outdated: give the passages of the contract that have to change under \`corrections\`, and nothing that these files do not show. Otherwise judge as usual.\n`
    : ''
/** The contract with an outdated passage put right, or what is wrong with that. */
export function correct(b: Blueprint, edits: { find: string; replace: string }[]): { contract: string; problems: string[] } {
  let contract = b.contract
  const problems = edits.length ? [] : ['an outdated contract needs corrections']
  for (const e of edits) {
    const n = e.find ? contract.split(e.find).length - 1 : 0
    if (n !== 1)
      problems.push(`corrections: "${e.find.slice(0, 80)}" occurs ${n} times in the contract; copy text that occurs exactly once`)
    else contract = contract.replace(e.find, () => e.replace)
  }
  return { contract, problems }
}
