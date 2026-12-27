import type { HarnessResult } from './verify.ts'

/** Which lines of which files ran while each promise was tried, as "3-9,12". */
export type Ran = Record<string, string>

export const linesOf = (spans: string) => {
  const out = new Set<number>()
  for (const x of spans.split(',')) {
    const [a, b = a] = x.split('-').map(Number)
    if (a && b && b - a < 1e5) for (let n = a; n <= b; n++) out.add(n)
  }
  return out
}
export function spansOf(lines: Iterable<number>): string {
  const spans: [number, number][] = []
  for (const n of [...lines].sort((a, b) => a - b)) {
    const last = spans.at(-1)
    if (last && last[1] >= n - 1) last[1] = n
    else spans.push([n, n])
  }
  return spans.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(',')
}
/** The sandbox wrote this, so only what has the right form is kept. */
export function keepRan(r: Pick<HarnessResult, 'data'>): Ran {
  const v = r.data['ran']
  if (!v || typeof v !== 'object') return {}
  return Object.fromEntries(
    Object.entries(v)
      .filter(
        (x): x is [string, string] =>
          typeof x[1] === 'string' &&
          x[1].length < 60_000 &&
          /^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(x[1]) &&
          x[0].length < 300 &&
          !/(^|\/)\.\.(\/|$)|[\0\n]/.test(x[0]),
      )
      .slice(0, 2000),
  )
}
