import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Tool } from '../agents/provider.ts'
import type { StepInfo } from '../engine/engine.ts'
import { clear, readInside, writeInside } from '../sandbox/confine.ts'
import { safeName } from './git.ts'
import type { Place } from './place.ts'
import { layBeside } from './proving.ts'
import { obj } from '../agents/schema.ts'
import type { Tools } from './tools.ts'

const AT = 'cases',
  START = 'run.sh',
  FILES = 20,
  BYTES = 300_000

/**
 * What the reader of a change wrote to compare the versions with. It used to be lost with each look: the reader wrote it
 * anew, and its author could only guess whether a correction had changed something else, which cost up to three more
 * rounds. Now the author runs it before handing in again, and the reader begins from it.
 */
export class Cases {
  readonly #place: Place
  readonly #tools: Tools
  #of = new Map<string, { base: string; files: Map<string, Buffer> }>()
  constructor(place: Place, tools: Tools) {
    this.#place = place
    this.#tools = tools
  }
  forget(p: string, id: string) {
    this.#of.delete(`${p} ${id}`)
  }
  /** After a look. Its files are hostile like everything that ran there: only ordinary ones are taken, few and small. */
  keep(p: string, id: string, base: string, dir: string) {
    const files = new Map<string, Buffer>()
    let left = BYTES
    try {
      if (!lstatSync(join(dir, AT)).isDirectory()) return
      for (const f of readdirSync(join(dir, AT), { withFileTypes: true })) {
        if (!f.isFile() || files.size === FILES) continue
        const text = readInside(dir, `${AT}/${f.name}`, BYTES)
        if (text.length > left) continue
        left -= text.length
        files.set(f.name, text)
      }
    } catch {
      return // without them the next look works as it always did
    }
    if (files.has(START)) this.#of.set(`${p} ${id}`, { base, files })
  }
  /** Puts them into a new copy. */
  lay(p: string, id: string, dir: string) {
    for (const [f, text] of this.#of.get(`${p} ${id}`)?.files ?? []) writeInside(dir, `${AT}/${f}`, text)
  }
  /** What an author is told who gets work back. */
  told(p: string, id: string) {
    return this.#of.has(`${p} ${id}`)
      ? '\n\nThe cases with which your reviewer compared the versions are yours now. When you have put this right, call `compare`: it runs them on the repository as it was and on your work as it is, in seconds. Hand in when only what was asked for differs.'
      : ''
  }
  tool(p: string, id: string, info: StepInfo): Tool {
    return {
      name: 'compare',
      description:
        "Runs your reviewer's cases on the repository as it was and on your work as it is now, and shows where they differ. For after a review sent work back.",
      input: obj({}),
      run: async (_, signal) => {
        const mine = this.#of.get(`${p} ${id}`)
        if (!mine) return { text: 'Your reviewer has left no cases. Try it yourself.' }
        const name = safeName(id),
          dir = this.#place.dir(p, 'agents', `again-${name}`)
        try {
          const sha = await this.#place.repo(p).commit(name, 'As it stood when its maker compared it')
          await layBeside(this.#place, p, mine.base, sha, dir)
          this.lay(p, id, dir)
          const r = await this.#tools.runTool(p, dir, info, 30).run({ command: `bash ${AT}/${START}`, timeout_seconds: 300 }, signal)
          return { text: `before is the repository as it was, now is your work.\n${r.text}` }
        } finally {
          clear(dir)
        }
      },
    }
  }
}
