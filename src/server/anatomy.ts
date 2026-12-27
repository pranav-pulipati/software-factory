import { posix } from 'node:path'
import type { Anatomy, Guide } from '../kernel/types.ts'
import { linesOf } from '../factory/spans.ts'
import { partOf, productCode } from '../factory/guide.ts'
import type { Deps } from './views.ts'

const MOST = 26,
  ROWS = 6
const said = (name: string) => {
  const s = name
    .replace(/\.[^.]+$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .trim()
    .toLowerCase()
  return s === 'cli'
    ? 'Command line'
    : (s.charAt(0).toUpperCase() + s.slice(1)).replace(/\b(api|cli|csv|css|db|html|http|id|io|json|pdf|sql|ui|url|xml)\b/gi, (x) =>
        x.toUpperCase(),
      )
}

/** What a file says about itself in its first comment: its first sentence. */
export function purpose(text: string): string | null {
  const head = text.replace(/^\uFEFF?(#!.*\n)?(\s*(['"])use \w+\3;?\s*\n|<!doctype[^>]*>\s*)?/i, '').trimStart()
  const c =
    /^(?:\/\*+([\s\S]*?)\*\/|((?:\/\/.*\n?)+)|((?:#(?!include|define|\[).*\n?)+)|(?:"""|''')([\s\S]*?)(?:"""|''')|<!--([\s\S]*?)-->)/.exec(
      head,
    )
  if (!c) return null
  const t = c
      .slice(1)
      .find((x) => x !== undefined)!
      .replace(/^\s*(?:\*|\/\/+|#+)\s?/gm, '')
      .replace(/\s+/g, ' ')
      .trim(),
    one = /^.{8,}?[.!?](?=\s|$)/.exec(t)?.[0] ?? t
  return one.length < 8 || one.length > 170 || /copyright|licen[cs]e|eslint|@ts-|generated/i.test(one) ? null : one.replace(/[:.]$/, '')
}
/** The files of the product that one of its files names, as far as they can be found. */
export function names(file: string, text: string, all: Set<string>): string[] {
  const out = new Set<string>(),
    add = (x: string | undefined) => {
      if (x && x !== file) out.add(x)
    }
  if (/\.py$/i.test(file)) {
    for (const m of text.matchAll(/^\s*(?:from\s+(\.*)([\w.]*)\s+import\s+(\([^)]*\)|[\w ,]*)|import\s+([\w.]+))/gm)) {
      const dots = m[1]?.length ?? 0,
        base = (m[2] ?? m[4] ?? '').replaceAll('.', '/'),
        from = dots ? posix.join(posix.dirname(file), ...Array<string>(dots - 1).fill('..'), base) : base
      const at = (x: string) =>
        dots
          ? [`${x}.py`, `${x}/__init__.py`].find((y) => all.has(y))
          : [...all].find((y) => [`${x}.py`, `${x}/__init__.py`].some((z) => y === z || y.endsWith(`/${z}`)))
      const parts = (m[3] ?? '')
        .replace(/[()]/g, '')
        .split(',')
        .map((x) => at(posix.join(from, x.trim().split(/\s/)[0] || '-')))
        .filter(Boolean)
      if (parts.length) parts.forEach(add)
      else if (from) add(at(from))
    }
  } else
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*|\bsrc=|\bhref=|@import\s+)['"](\.{0,2}\/[^'"?#]+)/g)) {
      const at = posix.normalize(m[1]!.startsWith('/') ? m[1]!.slice(1) : posix.join(posix.dirname(file), m[1]!))
      add(
        [
          at,
          ...['ts', 'tsx', 'js', 'jsx', 'mjs', 'vue', 'svelte'].flatMap((e) => [
            `${at}.${e}`,
            at.replace(/\.[cm]?jsx?$/, `.${e}`),
            `${at}/index.${e}`,
          ]),
        ].find((x) => all.has(x)),
      )
    }
  return [...out]
}
/** How deep each part lies: below everything that uses it. Parts that use each other lie side by side. */
export function layers(n: number, ties: [number, number][]): number[] {
  const to = Array.from({ length: n }, () => [] as number[])
  for (const [a, b] of ties) to[a]!.push(b)
  const seen = Array<number>(n).fill(-1),
    low = Array<number>(n).fill(0),
    group = Array<number>(n).fill(-1),
    stack: number[] = []
  let time = 0,
    groups = 0
  const visit = (v: number) => {
    seen[v] = low[v] = time++
    stack.push(v)
    for (const w of to[v]!)
      if (seen[w] === -1) {
        visit(w)
        low[v] = Math.min(low[v]!, low[w]!)
      } else if (group[w] === -1) low[v] = Math.min(low[v]!, seen[w]!)
    if (low[v] === seen[v]) {
      for (;;) {
        const w = stack.pop()!
        group[w] = groups
        if (w === v) break
      }
      groups++
    }
  }
  for (let v = 0; v < n; v++) if (seen[v] === -1) visit(v)
  // Groups are numbered from the bottom up, so that whoever uses something always comes later.
  const depth = Array<number>(groups).fill(0)
  for (let g = groups - 1; g >= 0; g--)
    for (const [a, b] of ties) if (group[a] === g && group[b] !== g) depth[group[b]!] = Math.max(depth[group[b]!]!, depth[g]! + 1)
  const most = Math.max(0, ...depth)
  return group.map((g) => (most < ROWS ? depth[g]! : Math.round((depth[g]! * (ROWS - 1)) / most)))
}

const sum = (fs: { size: number }[]) => fs.reduce((n, f) => n + f.size, 0)
/** Folders are opened, the largest first, as long as there is room to show what is in them. */
export function parted<F extends { path: string; size: number }>(files: F[], most = MOST): Map<string, F[]> {
  const inside = (at: string, fs: F[]) =>
      Map.groupBy(fs, (f) => {
        const rest = f.path.slice(at.length),
          n = rest.indexOf('/')
        return n < 0 ? f.path : at + rest.slice(0, n + 1)
      }),
    out = inside('', files),
    shut = new Set<string>()
  for (;;) {
    const next = [...out].filter(([k]) => k.endsWith('/') && !shut.has(k)).sort((a, b) => sum(b[1]) - sum(a[1]))[0]
    if (!next) return out
    const its = inside(next[0], next[1])
    if (out.size - 1 + its.size > most) shut.add(next[0])
    else {
      out.delete(next[0])
      for (const [k, v] of its) out.set(k, v)
    }
  }
}

/** The explained parts with who uses whom, counted from the files that each of them has. */
function guided(g: Guide | null, links: [string, string][], lines: Map<string, number>): Anatomy['guide'] {
  if (!g) return null
  const ties = new Map<string, [number, number]>(),
    at = (f: string) => partOf(g.parts, f)
  for (const [a, b] of links) {
    const x = at(a),
      y = at(b)
    if (x >= 0 && y >= 0 && x !== y) ties.set(`${x} ${y}`, [x, y])
  }
  const all = [...ties.values()],
    layer = layers(g.parts.length, all)
  return {
    ties: all,
    tours: g.tours,
    parts: g.parts.map((x, n) => ({
      name: x.name,
      does: x.does,
      layer: layer[n]!,
      files: [...lines]
        .filter(([f]) => at(f) === n)
        .map(([path, lines]) => ({ path, lines }))
        .sort((a, b) => b.lines - a.lines),
    })),
  }
}
const known = new Map<
  string,
  {
    key: string
    body: Omit<Anatomy, 'ways' | 'every' | 'followed' | 'guide'>
    of: Map<string, number>
    links: [string, string][]
    lines: Map<string, number>
  }
>()
/** The product as it is built, read from its code and not from what anybody says about it. */
export async function anatomy({ factory, store }: Deps, p: string): Promise<Anatomy | null> {
  const repo = factory.repo(p),
    sha = await repo.head().catch(() => '')
  if (!sha) return null
  let it = known.get(p)
  if (it?.key !== sha) {
    const files = productCode(await repo.sizes(sha)),
      all = new Set(files.map((f) => f.path)),
      texts = new Map<string, string>()
    // Enough to know how a product hangs together. The rest of a very large one is counted by size.
    const queue = files.slice(0, 400).map((f) => f.path)
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (let f = queue.shift(); f; f = queue.shift()) texts.set(f, await repo.read(sha, f).catch(() => ''))
      }),
    )
    const by = parted(files),
      few = [...by].sort((a, b) => sum(b[1]) - sum(a[1])).slice(0, MOST)
    const of = new Map(few.flatMap(([, fs], n) => fs.map((f) => [f.path, n] as const))),
      seen = new Set<string>(),
      ties: [number, number][] = [],
      links: [string, string][] = []
    for (const [f, text] of texts)
      for (const g of names(f, text, all)) {
        links.push([f, g])
        const a = of.get(f),
          b = of.get(g)
        if (a !== undefined && b !== undefined && a !== b && !seen.has(`${a} ${b}`)) {
          seen.add(`${a} ${b}`)
          ties.push([a, b])
        }
      }
    const layer = layers(few.length, ties),
      lines = (f: { path: string; size: number }) => (texts.has(f.path) ? texts.get(f.path)!.split('\n').length : Math.round(f.size / 36))
    const parts = few.map(([path, fs], n) => {
      const x = path.replace(/\/$/, '').split('/'),
        last = x.at(-1)!,
        lead = fs.length === 1 ? fs[0]! : fs.find((f) => /\/(index|main|mod|__init__)\.\w+$/.test(f.path))
      return {
        path,
        name: said(/^(index|mod|__init__)\./.test(last) && x.length > 1 ? x.at(-2)! : last),
        does: lead ? purpose(texts.get(lead.path) ?? '') : null,
        files: fs.length,
        lines: fs.reduce((s, f) => s + lines(f), 0),
        sizes: fs.map(lines).sort((a, b) => b - a),
        layer: layer[n]!,
      }
    })
    // Two files of one name are told apart by where they lie.
    for (const x of parts)
      if (parts.some((y) => y !== x && y.name === x.name)) {
        const w = x.path.replace(/\/$/, '').split('/')
        if (w.length > 1 && !/^(src|lib|app)$/.test(w.at(-2)!)) x.name = `${x.name} in ${w.at(-2)}`
      }
    it = {
      key: sha,
      body: { sha, parts, ties, left: by.size - few.length },
      of,
      links,
      lines: new Map(files.map((f) => [f.path, lines(f)])),
    }
    known.set(p, it)
  }
  const reached = factory.reached(p),
    current = new Set(
      store
        .nodes(p, 'claim')
        .filter((c) => c.status === 'active')
        .map((c) => c.id),
    ),
    ways: Anatomy['ways'] = {}
  // What runs in every promise says nothing about one of them: mostly it is the product starting up.
  const mine = Object.entries(reached?.claims ?? {}).filter(([claim, ran]) => current.has(claim) && Object.keys(ran).length),
    always = new Map<string, Set<number>>()
  // Pages run in a promise about pages only, so a file is compared among the promises that touch it, if those are many.
  for (const f of new Set(mine.flatMap(([, ran]) => Object.keys(ran)))) {
    const by = mine.flatMap(([, ran]) => (ran[f] ? [linesOf(ran[f])] : []))
    if (by.length > 2 && by.length > mine.length / 2)
      always.set(
        f,
        by.reduce((a, b) => a.intersection(b)),
      )
  }
  for (const [claim, ran] of mine) {
    const through = new Map<number, number>()
    for (const [f, spans] of Object.entries(ran)) {
      const n = it.of.get(f),
        own = linesOf(spans).difference(always.get(f) ?? new Set()).size
      if (n !== undefined && own) through.set(n, (through.get(n) ?? 0) + own)
    }
    ways[claim] = [...through].sort((a, b) => it.body.parts[a[0]]!.layer - it.body.parts[b[0]]!.layer || b[1] - a[1])
  }
  const every = [
    ...new Set(
      [...always].flatMap(([f, l]) => {
        const n = it.of.get(f)
        return n !== undefined && l.size ? [n] : []
      }),
    ),
  ]
  return { ...it.body, guide: guided(factory.guide(p), it.links, it.lines), ways, every, followed: reached ? reached.sha === sha : null }
}
