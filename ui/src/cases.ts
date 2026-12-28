import { CUT, label, mend, stems } from './facts.ts'

/** One of several cases a check tried: what was given, and what came of it. */
export interface Case {
  given: string[]
  /** What came out differently, on each side by its own name. */ apart: { of: string; sides: [string, string][] }[]
  /** Results of which only one kind is known. */ came: [string, string][]
  /** How many results were the same on all sides. */ same: number
}
export interface Cases {
  all: Case[]
  cut: boolean
}
const thing = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v),
  shape = (v: object) => Object.keys(v).sort().join(' '),
  empty = (v: unknown) => v === null || v === undefined || v === '' || (typeof v === 'object' && !Object.keys(v as object).length)
const deep = (v: unknown): string =>
    thing(v)
      ? `{${Object.keys(v)
          .sort()
          .map((k) => k + deep(v[k]))
          .join()}}`
      : '',
  SHORT: Record<string, string> = { err: 'error output', stderr: 'error output', out: 'output', stdout: 'output', opts: 'options', args: 'arguments', argv: 'arguments', code: 'exit code' }, // prettier-ignore
  named = (k: string) => label(SHORT[k] ?? k)
function said(v: unknown): string {
  if (empty(v)) return 'nothing'
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  if (Array.isArray(v)) return v.every((x) => typeof x !== 'object') ? v.join(' ') : JSON.stringify(v)
  if (thing(v))
    return Object.values(v).every((x) => typeof x !== 'object')
      ? Object.entries(v)
          .map(([k, x]) => `${k} ${said(x)}`)
          .join(', ')
      : JSON.stringify(v)
  return String(v).trim()
}
/** A list in which each entry is a case with its results. `about` is what is being shown: the cases that speak of it come first. */
export function cases(text: string, about = ''): Cases | null {
  let x: unknown,
    cut = false
  try {
    x = JSON.parse(text)
  } catch {
    x = mend(text)
    cut = true
  }
  while (thing(x) && Object.keys(x).length === 1) x = Object.values(x)[0]
  if (!Array.isArray(x)) return null
  // Of an answer that was cut, the last entry may lack some of its results: then it is not counted.
  if (cut) {
    if (x.at(-1) === CUT) x = x.slice(0, -1)
    const l = x as unknown[]
    if (deep(l.at(-1)) !== deep(l[0])) x = l.slice(0, -1)
  }
  const list = x as unknown[]
  if (list.length < 2 || !list.every((o) => thing(o) && Object.values(o).some(thing))) return null
  const of = stems(about),
    all = (list as Record<string, unknown>[]).map((o) => {
      const own = Object.entries(o),
        results = own.filter((e): e is [string, Record<string, unknown>] => thing(e[1])),
        given = own.filter(([, v]) => !thing(v) && typeof v !== 'boolean' && !empty(v)).map(([, v]) => said(v)),
        alike = results.length > 1 && results.every(([, v]) => shape(v) === shape(results[0]![1])),
        c: Case = { given, apart: [], came: [], same: 0 }
      if (alike)
        for (const k of Object.keys(results[0]![1])) {
          const sides = results.map(([n, v]): [string, string] => [label(n), said(v[k])])
          if (new Set(results.map(([, v]) => JSON.stringify(v[k]))).size > 1) c.apart.push({ of: named(k), sides })
          else c.same++
        }
      else
        for (const [n, v] of results)
          for (const [k, y] of Object.entries(v)) if (!empty(y)) c.came.push([`${label(n)}, ${named(k).toLowerCase()}`, said(y)])
      return c
    })
  const near = (c: Case) =>
    c.given.filter((g) => about.includes(g)).length * 3 + [...stems(c.given.join(' '))].filter((w) => of.has(w)).length
  return { all: all.map((c, i) => ({ c, i, n: near(c) })).sort((a, b) => b.n - a.n || a.i - b.i).map((e) => e.c), cut } // prettier-ignore
}
