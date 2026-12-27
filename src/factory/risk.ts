import { extname } from 'node:path'
import type { Harm, Level, ReadFirst, RiskArea } from '../kernel/types.ts'
import { isTest } from './pack.ts'
import { linesOf, spansOf, type Ran } from './spans.ts'

/** A file as a change left it: the lines it brought that are still there, and what it took away. */
export interface Touched {
  path: string
  lines: { n: number; text: string }[]
  removed: string[]
}
export interface Fault {
  file: string
  line: number
  noticed: boolean
}

/**
 * What a line can do harm to, by what it does and not by what its author says of it. The order is the order of
 * harm: a line that touches sign-in and stored data counts for sign-in.
 */
const TOUCHES: [Harm, RegExp][] = [
  [
    'access',
    /passw|credential|\bsession|cookie|\bauthori[sz]|\bauthenticat|\bsign(ed)?[-_ ]?(in|out)\b|\blog(in|out)\b|\bis_?admin|\bpermission|\bcsrf|\bscrypt|\bapi[_-]?key|\bbearer\b|\btokens?\b/i,
  ],
  [
    'stored',
    /\b(ALTER|CREATE|DROP)\s+(TABLE|INDEX)|\bDELETE\s+FROM\b|\bUPDATE\s+[\w"`]+\s+SET\b|\bINSERT\s+(OR\s+\w+\s+)?INTO\b|user_version|\bmigrat|\b(writeFile|appendFile|unlink|rm|rename|truncate|fsync)(Sync)?\(|\bos\.(remove|replace|rename)\(/i,
  ],
  [
    'outside',
    /child_process|\bspawn(Sync)?\(|\bexec(File)?(Sync)?\(|\beval\(|new Function\(|innerHTML|dangerouslySet|insertAdjacentHTML|document\.write|\bpickle\b|yaml\.load|subprocess|os\.system|JSON\.parse\(|\breadBody|content-length/i,
  ],
  [
    'relied',
    /\b(app|router|server|api)\.(get|post|put|patch|delete)\(|['"`](GET|POST|PUT|PATCH|DELETE)(['"`]|\s+\/)|\badd_argument\(|['"`]--[a-z][\w-]+/,
  ],
]
const MANIFEST =
  /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|requirements[^/]*\.txt|pyproject\.toml|go\.(mod|sum)|cargo\.(toml|lock)|dockerfile[^/]*|openapi[^/]*)$|\.d\.[cm]?ts$/i
const LOOKS = new Set(['.css', '.scss', '.html', '.svg']),
  WORDS = new Set(['.md', '.txt', '.rst']),
  CODE = new Set([
    '.js',
    '.mjs',
    '.cjs',
    '.ts',
    '.mts',
    '.cts',
    '.tsx',
    '.jsx',
    '.py',
    '.go',
    '.rs',
    '.java',
    '.rb',
    '.php',
    '.c',
    '.cc',
    '.cpp',
    '.h',
    '.sh',
    '.sql',
    '',
  ])
/** Written by the factory itself, or drawn before anything was built. */
const NOT_THEIRS = /^docs\/(PRODUCT|ARCHITECTURE|RUNBOOK)\.md$|^design\//
/** A line that does something: not empty, no comment, no lone bracket, no import. */
const does = (l: string) =>
  /\w/.test(l) &&
  !/^\s*(\/\/|#|\*|\/\*|--|"""|'''|import\b|from\b.*\bimport\b|export\s+(type|interface)\b|interface\b|type\s+\w+\s*=)/.test(l)
/** How bad it is when it goes wrong. */
const WEIGHT: Record<Harm, number> = { access: 3, stored: 3, outside: 3, relied: 2, behaviour: 2, looks: 1, words: 0 }
const RANK: Level[] = ['low', 'medium', 'high'],
  worst = (l: Level[]) => l.reduce<Level>((a, b) => (RANK.indexOf(b) > RANK.indexOf(a) ? b : a), 'low')

export function harmOf(path: string, line: string): Harm {
  if (isTest(path) || /[._-]test-d\.\w+$/.test(path) || WORDS.has(extname(path))) return 'words'
  if (MANIFEST.test(path)) return 'relied'
  if (LOOKS.has(extname(path)) || !CODE.has(extname(path))) return 'looks'
  return TOUCHES.find(([, re]) => re.test(line))?.[0] ?? 'behaviour'
}
/** What can go wrong, against how much of it was seen to work. A fault that no check noticed there outweighs any count. */
function level(harm: Harm, tried: number | null, lines: number, missed: number): Level {
  const share = tried === null ? null : lines ? tried / lines : 1,
    w = WEIGHT[harm]
  if (w === 3) return share !== null && share >= 0.95 && !missed ? 'medium' : 'high'
  if (w === 2) return missed || (share !== null && share < 0.5) ? 'high' : share !== null && share >= 0.85 ? 'low' : 'medium'
  return 'low'
}

/**
 * The risk of a change, from what can be counted: what its lines touch, which of them ran while a promise was tried, and
 * which planted faults were missed there. It is the same for everyone who looks, and can be followed line by line. A line can also do
 * harm by its effect alone, such as a number that decides when data is deleted. Its reviewer says so (`said`), which only ever adds.
 */
export function riskOf(
  files: Touched[],
  claims: Record<string, Ran> | null,
  faults: Fault[],
  said: { harm: Harm; file: string; how: string }[] = [],
): { level: Level; areas: RiskArea[]; reading: ReadFirst[] } {
  const ran = new Map<string, { lines: Set<number>; by: Map<string, Set<number>> }>()
  for (const [claim, r] of Object.entries(claims ?? {}))
    for (const [f, spans] of Object.entries(r)) {
      const x = ran.get(f) ?? ran.set(f, { lines: new Set(), by: new Map() }).get(f)!,
        l = linesOf(spans)
      x.by.set(claim, l)
      for (const n of l) x.lines.add(n)
    }
  const folders = new Set([...ran.keys()].map((f) => f.split('/').slice(0, -1).join('/')))
  /** Code that is translated before it runs cannot be followed. A file that nobody loaded, among others that were, simply never ran. */
  const seen = (f: string) =>
    claims !== null && (ran.has(f) || (/\.([cm]?[jt]s|py)$/.test(f) && folders.has(f.split('/').slice(0, -1).join('/'))))
  const areas = new Map<
      Harm,
      { lines: number; removed: number; tried: number | null; files: Set<string>; by: Set<string>; missed: number }
    >(),
    reading: ReadFirst[] = []
  for (const f of files) {
    if (NOT_THEIRS.test(f.path)) continue
    let marks = ''
    const at = ran.get(f.path),
      known = seen(f.path),
      mine = new Map<Harm, { lines: number[]; tried: number[]; removed: number; by: Set<string>; missed: number }>()
    const slot = (h: Harm) => mine.get(h) ?? mine.set(h, { lines: [], tried: [], removed: 0, by: new Set(), missed: 0 }).get(h)!
    const more = said.filter((x) => x.file === f.path).sort((a, b) => WEIGHT[b.harm] - WEIGHT[a.harm])[0]?.harm,
      touches = (text: string) => {
        const h = harmOf(f.path, text)
        return more && (h === 'behaviour' || (h === 'relied' && WEIGHT[more] > WEIGHT[h])) ? more : h
      }
    for (const { n, text } of f.lines)
      if (does(text)) {
        const s = slot(touches(text))
        s.lines.push(n)
        if (at?.lines.has(n)) s.tried.push(n)
        marks += !known || MANIFEST.test(f.path) || WEIGHT[touches(text)] < 2 ? 'u' : at?.lines.has(n) ? 'r' : 'n'
        for (const [c, l] of at?.by ?? []) if (l.has(n)) s.by.add(c)
        if (faults.some((x) => !x.noticed && x.file === f.path && x.line === n)) s.missed++
      }
    for (const text of f.removed) if (does(text)) slot(touches(text)).removed++
    if (!mine.size) continue
    const levels: Level[] = []
    let lines = 0,
      tried: number | null = known ? 0 : null
    const untried: number[] = []
    for (const [h, s] of mine) {
      const a = areas.get(h) ?? areas.set(h, { lines: 0, removed: 0, tried: 0, files: new Set(), by: new Set(), missed: 0 }).get(h)!,
        measured = WEIGHT[h] >= 2 && !MANIFEST.test(f.path)
      a.lines += s.lines.length
      a.removed += s.removed
      a.files.add(f.path)
      a.missed += s.missed
      for (const c of s.by) a.by.add(c)
      if (!known || !measured) {
        if (s.lines.length) a.tried = null
      } else if (a.tried !== null) a.tried += s.tried.length
      levels.push(level(h, known && measured ? s.tried.length : null, s.lines.length, s.missed))
      lines += s.lines.length
      if (known && measured) {
        tried = (tried ?? 0) + s.tried.length
        const did = new Set(s.tried)
        untried.push(...s.lines.filter((n) => !did.has(n)))
      } else tried = null
    }
    reading.push({
      file: f.path,
      added: f.lines.length,
      removed: f.removed.length,
      level: worst(levels),
      harms: [...mine.keys()].sort((a, b) => WEIGHT[b] - WEIGHT[a]),
      lines,
      tried,
      untried: spansOf(untried),
      marks,
      missed: [...mine.values()].reduce((n, s) => n + s.missed, 0),
    })
  }
  const out = [...areas]
    .map(([harm, a]): RiskArea => ({
      harm,
      level: level(harm, a.tried, a.lines, a.missed),
      lines: a.lines,
      removed: a.removed,
      tried: a.tried,
      files: [...a.files],
      promises: [...a.by],
      missed: a.missed,
      how: said.filter((x) => x.harm === harm && a.files.has(x.file)).map((x) => x.how),
    }))
    .sort((a, b) => RANK.indexOf(b.level) - RANK.indexOf(a.level) || WEIGHT[b.harm] - WEIGHT[a.harm] || b.lines - a.lines)
  const gap = (x: ReadFirst) => (x.tried === null ? x.lines : x.lines - x.tried)
  return {
    level: worst(out.map((x) => x.level)),
    areas: out,
    reading: reading.sort(
      (a, b) => RANK.indexOf(b.level) - RANK.indexOf(a.level) || WEIGHT[b.harms[0]!] - WEIGHT[a.harms[0]!] || gap(b) - gap(a),
    ),
  }
}

/** What a patch takes away, by file. */
export function removedIn(patch: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  let file = '',
    inside = false
  for (const l of patch.split('\n')) {
    const m = /^diff --git a\/.* b\/(.*)$/.exec(l)
    if (m) {
      file = m[1]!
      inside = false
      if (!out.has(file)) out.set(file, [])
      continue
    }
    if (l.startsWith('@@ ')) inside = true
    else if (inside && l[0] === '-') out.get(file)?.push(l.slice(1))
  }
  return out
}
