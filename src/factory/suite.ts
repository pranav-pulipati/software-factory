/**
 * Test suites of real projects contain tests that depend on speed or luck. Blaming a change for them sends honest work
 * back; ignoring them hides real faults. So failures are told apart by name, across repeats and against the version before.
 */
const ANSI = /\x1b\[[0-9;]*m/g
const FORMS: RegExp[] = [
  /^\s*(?:✖|✕|✗|×)\s+(.+)$/, // node, mocha, jest, vitest
  /^\s*not ok \d+\s*-?\s*(.+)$/, // TAP
  /^(?:FAILED|ERROR)\s+(\S+::.+?)(?: - .*)?$/, // pytest
  /^(?:FAIL|ERROR):\s+(.+)$/, // unittest
  /^\s*--- FAIL:\s+(.+)$/, // go
  /^test (.+) \.\.\. FAILED$/, // cargo
  /^\s*FAIL\s+(\S+\.\w+.*)$/, // jest and vitest files
]
/** The names of the tests that failed, or none when the output has no form that is known. */
export function failedTests(output: string): Set<string> {
  const out = new Set<string>()
  for (const l of output.replace(ANSI, '').split('\n'))
    for (const f of FORMS) {
      const name = f
        .exec(l)?.[1]
        ?.replace(/\s*[([]?[\d.]+\s*m?s[)\]]?\s*$/, '')
        .replace(/\s+# .*$/, '')
        .trim()
      if (name && !/^failing tests:?$/i.test(name)) {
        out.add(name)
        break
      }
    }
  return out
}
/**
 * How to run only some tests again, for suites that Node runs, whatever command starts them. Null for others: they are run
 * whole. A name is a pattern there, so what has a meaning in a pattern stands for any character.
 */
export function onlyThese(names: string[], output: string): Record<string, string> | null {
  if (!names.length || names.length > 20 || names.some((n) => n.length > 300) || !/^(?:ℹ|#) tests \d+$/m.test(output.replace(ANSI, '')))
    return null
  return { NODE_OPTIONS: `"--test-name-pattern=/^(?:${names.map((n) => n.replace(/[^\p{L}\p{N} ,_-]/gu, '.')).join('|')})$/u"` }
}
/** Whether tests of all these names were really run, rather than none of them found. */
export const ran = (names: string[], output: string) => {
  const lines = output
    .replace(ANSI, '')
    .split('\n')
    .map((l) => l.trim())
  return names.every((n) => lines.some((l) => /^(?:✔|✖|ok |not ok )/.test(l) && l.includes(n) && !/# SKIP/i.test(l)))
}
export interface Tried {
  code: number
  failed: Set<string>
}
/**
 * Which tests this commit has to answer for: those that failed in every try, and not also on the version before.
 * Null when that cannot be told, because a failure had no name; then the exit code decides.
 */
export function answersFor(tries: Tried[], before?: Tried): Set<string> | null {
  if (tries.some((t) => !t.code)) return new Set()
  if (tries.some((t) => !t.failed.size)) return null
  return new Set([...tries[0]!.failed].filter((x) => tries.every((t) => t.failed.has(x)) && !before?.failed.has(x)))
}
