import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** What each module may import from the others. The direction is part of the design, so it is a test. */
const ALLOWED: Record<string, string[]> = {
  kernel: [],
  engine: ['kernel'],
  sandbox: [],
  agents: ['sandbox'],
  ops: ['kernel', 'sandbox'],
  factory: ['kernel', 'engine', 'agents', 'sandbox', 'ops'],
  server: ['kernel', 'engine', 'factory', 'ops', 'sandbox', 'agents'],
}
test('modules depend only on the layers below them', () => {
  const src = join(import.meta.dirname, '../src')
  for (const [m, ok] of Object.entries(ALLOWED))
    for (const f of readdirSync(join(src, m)).filter((f) => f.endsWith('.ts')))
      for (const [, target] of readFileSync(join(src, m, f), 'utf8').matchAll(/from '\.\.\/([\w-]+)\//g))
        assert.ok(ok.includes(target!), `${m}/${f} must not import ${target}`)
})
/** The parts of the factory, each allowed to know only those before it. Nobody but the factory itself knows them all. */
const PARTS = [
  'place',
  'origin',
  'checks',
  'reach',
  'guide',
  'shown',
  'talk',
  'consent',
  'github',
  'linear',
  'tools',
  'commands',
  'orders',
  'own',
  'proving',
  'cases',
  'gates',
  'rehearsal',
  'work',
  'planning',
  'learning',
  'owner',
  'faults',
  'prototype',
  'factory',
]
test('the parts of the factory know only those that come before them', () => {
  const at = (f: string) => readFileSync(join(import.meta.dirname, '../src/factory', f), 'utf8')
  for (const f of readdirSync(join(import.meta.dirname, '../src/factory')).filter((f) => f.endsWith('.ts')))
    for (const [, i] of at(f).matchAll(/from '\.\/([\w-]+)\.ts'/g))
      if (PARTS.includes(i!)) assert.ok(PARTS.indexOf(f.slice(0, -3)) > PARTS.indexOf(i!), `${f} must not import ${i}`)
  for (const p of PARTS.slice(0, -1)) assert.ok(at(`${p}.ts`).split('\n').length < 800, `${p}.ts does too much`)
})
test('every route of the server is in docs/API.md', () => {
  const at = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8'),
    plain = (path: string) => path.replace(/:\w+/g, ':').replace(/\?.*/, ''),
    said = new Set<string>()
  for (const line of at('docs/API.md')
    .split('\n')
    .filter((l) => l.startsWith('| '))) {
    const cell = line.split(' | ')[0]!
    let base = ''
    for (const [, path] of cell.matchAll(/`(\/[^`]*)`/g)) {
      const full = path!.startsWith('/api') ? (base = path!.slice(4)) : base.replace(/\/[^/]*$/, path!)
      for (const [m] of cell.matchAll(/\b(GET|POST|PUT|PATCH|DELETE)\b/g)) said.add(`${m} ${plain(full)}`)
    }
  }
  const routes = [...at('src/server/server.ts').matchAll(/on\('(\w+)', '([^']+)'/g)].map(([, m, path]) => `${m} ${plain(path!)}`)
  assert.ok(routes.length > 60)
  assert.deepEqual(
    routes.filter((r) => !said.has(r)),
    [],
  )
})
test('server code has no third-party imports', () => {
  const src = join(import.meta.dirname, '../src')
  for (const f of readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')))
    for (const [, i] of readFileSync(join(src, f), 'utf8').matchAll(/^import .* from '([^']+)'/gm))
      assert.match(i!, /^(node:|\.)/, `${f} imports ${i}`)
})
test('the interface has one type scale', () => {
  const dir = new URL('../ui/src/styles/', import.meta.url),
    stray = readdirSync(dir).flatMap((f) =>
      (
        readFileSync(new URL(f, dir), 'utf8')
          .replace(/--(?:text|medium|strong|bold|s\d):[^;]*;/g, '')
          .match(/font-weight:\s*\d+|font-size:\s*[\d.]+rem/g) ?? []
      ).map((x) => `${f}: ${x}`),
    )
  assert.deepEqual(stray, [], 'use --text, --medium, --strong, --bold and --s1 to --s8')
})
test('the interface has one scale of corners and of heights', () => {
  const dir = new URL('../ui/src/styles/', import.meta.url),
    css = readdirSync(dir).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')] as const)
  const stray = css.flatMap(([f, x]) => [
    ...[...x.matchAll(/border(?:-[a-z]+)*-radius:([^;}]*)/g)].flatMap(([, v]) =>
      [...v!.matchAll(/([\d.]+)px/g)].filter(([, n]) => Number(n) > 5 && Number(n) < 30).map(([y]) => `${f}: ${y}`),
    ),
    ...(x.match(/min-height: (?:3[3-9]|4[0-2])px/g) ?? []).map((y) => `${f}: ${y}`),
  ])
  assert.deepEqual(stray, [], 'use --r, --r2 and --R for corners, --h for what is pressed')
})
test('no name of a state of one thing is also the name of another thing with a place and size of its own', () => {
  const dir = new URL('../ui/src/styles/', import.meta.url),
    bare = new Map<string, string>(),
    states: [string, string, string][] = []
  for (const f of readdirSync(dir))
    for (const [, sel, body] of readFileSync(new URL(f, dir), 'utf8')
      .replace(/\/\*[^]*?\*\//g, '')
      .matchAll(/(?<=^|[{};])\s*([^{};@]+)\{([^{}]*)\}/g))
      for (const s of sel!.split(',').map((x) => x.trim())) {
        const own = /^\.([\w-]+)$/.exec(s)?.[1]
        if (own && /(^|[;\s])(margin|padding|display|position|(min-|max-)?(width|height)|grid|flex|background)\b/.test(body!))
          bare.set(own, f)
        for (const part of s.split(/[\s>+~]+/)) for (const [, c] of part.matchAll(/(?<=\.[\w-]+)\.([\w-]+)/g)) states.push([c!, part, f])
      }
  assert.deepEqual(
    states.filter(([c, , f]) => bare.has(c) && bare.get(c) !== f).map(([c, part]) => `${part} takes over what .${c} says`),
    [],
  )
})
test('surfaces are graphite; a colour is one of those that mean something (ui/DESIGN.md)', () => {
  const dir = new URL('../ui/src/styles/', import.meta.url),
    meant = [
      /* doubt and breakage */ '#e9c88c',
      '#ff9a8f',
      '#ff6b5e',
      '#ff4d2e',
      '#2a0703',
      '#6d150b',
      /* kinds of work */ '#9a7cf5',
      '#e8488a',
      '#ea7a1c',
      '#1f9fc4',
      '#6ccbe8',
      /* the owner */ '#0a84ff',
      '#4a9eff',
      '#7cbcff',
      '#2f8bff',
      '#1f7df0',
      '#0d63d6',
      '#1673e6',
      '#1668cf',
      /* the window's keys */ '#ff5f57',
      '#febc2e',
      '#28c840',
      /* the parts of a product in its drawing */ '#4f86cf',
      '#cf7430',
      '#8a73d0',
      '#2b8fae',
      /* time somebody worked */ '#54779f',
      '#6b90ba',
    ],
    coloured: string[] = []
  for (const f of readdirSync(dir))
    for (const [hex] of readFileSync(new URL(f, dir), 'utf8').matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi)) {
      const h = hex.length === 4 ? [...hex.slice(1)].map((x) => x + x).join('') : hex.slice(1),
        c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
      if (Math.max(...c) - Math.min(...c) > 24 && !meant.includes(hex.toLowerCase())) coloured.push(`${f}: ${hex}`)
    }
  assert.deepEqual(coloured, [])
})
test('a page moves only what is its own: a class that is placed or shifted on one page is not used by another sheet', () => {
  // `.node` of the Live page once shifted every step of "How we work" by half its width.
  const dir = new URL('../ui/src/styles/', import.meta.url),
    css = readdirSync(dir).map((f) => [f, readFileSync(new URL(f, dir), 'utf8').replace(/\/\*.*?\*\//gs, '')] as const),
    page = css.find(([f]) => f === 'live.css')!
  const moved = [...page[1].matchAll(/(?:^|[}\n;])\s*\.([\w-]+)\s*\{[^}]*(?:position:|transform:|translate:|inset:)/g)].map((m) => m[1]!)
  assert.ok(moved.length > 3)
  assert.deepEqual(
    moved.filter((c) => css.some(([f, text]) => f !== page[0] && new RegExp(`\\.${c}(?![\\w-])`).test(text))),
    [],
  )
})

test("a page never gives another page's class a look by accident", () => {
  const dir = join(import.meta.dirname, '../ui/src/styles'),
    at = new Map<string, Set<string>>()
  for (const f of readdirSync(dir)) {
    const css = readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const m of css.matchAll(/(?:^|[{};])\s*([^{};@]+?)\s*\{/g))
      for (const one of m[1]!.split(',').map((x) => x.trim())) if (/^\.[\w-]+$/.test(one)) at.set(one, (at.get(one) ?? new Set()).add(f))
  }
  // These files belong to one page each, so a name in them has to be theirs alone.
  const twice = [...at].filter(([, fs]) => fs.size > 1 && ['live.css', 'lanes.css', 'anatomy.css', 'home.css'].some((f) => fs.has(f)))
  assert.deepEqual(
    twice.map(([c, fs]) => `${c}: ${[...fs].join(', ')}`),
    [],
  )
})
