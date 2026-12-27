import { rmSync } from 'node:fs'
import { confine, readInside, writeInside } from '../sandbox/confine.ts'

export interface Edit {
  file: string
  find?: string
  replace?: string
  all?: boolean
  content?: string
  remove?: boolean
}

/**
 * Makes many edits in one step. Each round trip of an agent sends everything it knows again and waits for an answer,
 * so ten edits in one step are cheaper and faster than ten steps. What fits is kept; what does not is named.
 */
export function applyFileEdits(root: string, edits: Edit[]): { done: string[]; problems: string[] } {
  const done = new Set<string>(),
    problems: string[] = []
  for (const [i, e] of edits.entries()) {
    const file = inside(root, e.file),
      at = `Edit ${i + 1}, ${file}`
    try {
      if (e.remove) {
        rmSync(confine(root, file))
        done.add(file)
        continue
      }
      if (e.content !== undefined) {
        writeInside(root, file, e.content)
        done.add(file)
        continue
      }
      if (!e.find || e.replace === undefined) {
        problems.push(`${at}: give find and replace, or content for a whole file`)
        continue
      }
      const old = readInside(root, file).toString('utf8'),
        n = old.split(e.find).length - 1
      if (!n) {
        problems.push(`${at}: the text to find is not in the file${near(old, e.find)}`)
        continue
      }
      if (n > 1 && !e.all) {
        problems.push(`${at}: the text to find is there ${n} times. Take more of the lines around it, or set all`)
        continue
      }
      writeInside(root, file, old.split(e.find).join(e.replace))
      done.add(file)
    } catch (x: any) {
      problems.push(`${at}: ${x?.code === 'ENOENT' ? 'there is no such file' : (x?.message ?? x)}`)
    }
  }
  return { done: [...done], problems }
}
/** Agents name files relative to the workspace, as /work, or by the full path. */
export const inside = (root: string, file: string) =>
  (file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file).replace(/^\/work\//, '').replace(/^(\.\/)+/, '')
const near = (text: string, find: string) => {
  const line = find
      .split('\n')
      .map((x) => x.trim())
      .find((x) => x.length > 8),
    lines = text.split('\n'),
    i = line ? lines.findIndex((x) => x.trim() === line) : -1
  return i < 0 ? '' : `. The nearest place reads:\n${lines.slice(Math.max(0, i - 2), i + 8).join('\n')}`
}
