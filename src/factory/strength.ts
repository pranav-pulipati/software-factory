import { readInside, writeInside } from '../sandbox/confine.ts'
import { extname } from 'node:path'
import { hash } from './verify.ts'

/** A deliberate fault: one small edit that would be a bug. */
export interface Fault {
  file: string
  line: number
  before: string
  after: string
  what: string
}

const SOURCE = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.mts',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.cc',
  '.cpp',
  '.h',
  '.rb',
  '.php',
  '.sh',
])
const NOT_PRODUCT =
  /(^|\/)(tests?|__tests__|spec|fixtures?|examples?|docs?|design|dist|build|vendor|node_modules|scripts)\/|[._-](test|spec)(-d)?\.|(^|\/)\.[^/]+|(^|\/)(test_|conftest|setup\.py$)|\.(config|d)\.[a-z]+$/i
export const isProductSource = (f: string) => (SOURCE.has(extname(f)) || !/\.|^[A-Z]/.test(f.split('/').at(-1)!)) && !NOT_PRODUCT.test(f)

const RULES: [RegExp, (m: string) => string, string][] = [
  [/ (===?) /g, (m) => m.replace(/===?/, (x) => (x === '===' ? '!==' : '!=')), 'equality reversed'],
  [/ (!==?) /g, (m) => m.replace(/!==?/, (x) => (x === '!==' ? '===' : '==')), 'inequality reversed'],
  [/ <= /g, () => ' < ', 'boundary moved'],
  [/ >= /g, () => ' > ', 'boundary moved'],
  [/ < (?=[\w(])/g, () => ' >= ', 'comparison reversed'],
  [/(?<![=-]) > (?=[\w(])/g, () => ' <= ', 'comparison reversed'],
  [/ \+ (?=[\w(])/g, () => ' - ', 'plus became minus'],
  [/ - (?=[\w(])/g, () => ' + ', 'minus became plus'],
  [/ \* (?=[\w(])/g, () => ' + ', 'times became plus'],
  [/ && /g, () => ' || ', 'and became or'],
  [/ \|\| /g, () => ' && ', 'or became and'],
  [/ and /g, () => ' or ', 'and became or'],
  [/ or /g, () => ' and ', 'or became and'],
  [/\btrue\b/g, () => 'false', 'true became false'],
  [/\bfalse\b/g, () => 'true', 'false became true'],
  [/\bTrue\b/g, () => 'False', 'true became false'],
  [/\bFalse\b/g, () => 'True', 'false became true'],
  [/\bif not /g, () => 'if ', 'condition reversed'],
  [/\bif \(!/g, () => 'if (', 'condition reversed'],
  [
    /\breturn (?=[A-Za-z_(\d])(?!(?:None|null|undefined|nil)\b)[^;{}]*$/g,
    (m) => (/;\s*$/.test(m) ? 'return;' : 'return'),
    'result dropped',
  ],
]
/** Blanks out text and comments on a line, so that only code is changed. Lengths stay the same. */
const code = (l: string) =>
  /^\s*(\/\/|#|\*|\/\*|--|import\b|from\b|"""|''')/.test(l)
    ? ''
    : l.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, (m) => '\u0000'.repeat(m.length)).replace(/(\s\/\/|\s#\s).*$/, '')

/** Picks faults spread over the product's own files. The same code always gets the same faults. */
export function plantable(dir: string, files: string[], count: number): Fault[] {
  const all: (Fault & { order: string })[] = []
  for (const file of files.filter(isProductSource)) {
    let text: string
    try {
      text = readInside(dir, file).toString()
    } catch {
      continue
    }
    if (text.length > 400000 || text.includes('\0')) continue
    if (!extname(file) && !/^#!.*(python|node|sh|ruby)/.test(text)) continue
    text.split('\n').forEach((l, i) => {
      if (l.length > 400) return
      const bare = code(l)
      if (!bare.trim()) return
      for (const [re, change, what] of RULES)
        for (const m of bare.matchAll(re)) {
          const after = l.slice(0, m.index) + change(l.slice(m.index, m.index + m[0].length)) + l.slice(m.index + m[0].length)
          if (after !== l) all.push({ file, line: i + 1, before: l, after, what, order: hash(`${file}:${i}:${m.index}:${what}:${l}`) })
        }
    })
  }
  // At most one per line, and no kind of fault or file dominates.
  const chosen: Fault[] = [],
    lines = new Set<string>(),
    used = new Map<string, number>(),
    load = (f: Fault) => (used.get(f.file) ?? 0) + (used.get(f.what) ?? 0)
  const pool = all.sort((a, b) => a.order.localeCompare(b.order))
  while (chosen.length < count && pool.length) {
    let best = 0
    for (let i = 1; i < pool.length; i++) if (load(pool[i]!) < load(pool[best]!)) best = i
    const { order: _, ...f } = pool.splice(best, 1)[0]!,
      at = `${f.file}:${f.line}`
    if (lines.has(at)) continue
    lines.add(at)
    for (const k of [f.file, f.what]) used.set(k, (used.get(k) ?? 0) + 1)
    chosen.push(f)
  }
  return chosen
}
export function plant(dir: string, f: Fault) {
  const lines = readInside(dir, f.file).toString().split('\n')
  if (lines[f.line - 1] !== f.before) throw new Error(`${f.file} is not what was examined`)
  lines[f.line - 1] = f.after
  writeInside(dir, f.file, lines.join('\n'))
}
