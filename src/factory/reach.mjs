// Runs inside the sandbox beside the harness: which lines of the product ran while a check tried it. The JavaScript engine
// keeps count, in the server and in the page, so the product is neither changed nor rewritten for it. What the product
// writes here can only describe the product; no promise and no release depends on it.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// The product finds /scratch as its /tmp.
const HERE = '/scratch/.ran',
  THERE = '/tmp/.ran',
  MAX = 12e6
/** Loaded into every process of the product. Counts are written when it ends; one that is about to be killed is asked first. */
const ASKED = `import v8 from 'node:v8'; import { statSync, writeFileSync } from 'node:fs'
let was = 0; const at = () => { try { return statSync('${THERE}/now').mtimeMs } catch { return 0 } }
was = at(); setInterval(() => { const now = at(); if (now !== was) { was = now; try { v8.takeCoverage(); writeFileSync('${THERE}/said-' + process.pid + '-' + now, '') } catch {} } }, 40).unref()
process.on('SIGTERM', () => { if (process.listenerCount('SIGTERM') === 1) process.exit(143) })`

/** What the product's processes need in their environment to be counted. */
export function counted() {
  mkdirSync(`${HERE}/v8`, { recursive: true })
  writeFileSync(`${HERE}/asked.mjs`, ASKED)
  writeFileSync(`${HERE}/sitecustomize.py`, PYTHON)
  return { NODE_V8_COVERAGE: `${THERE}/v8`, NODE_OPTIONS: `--import=${THERE}/asked.mjs`, PYTHONPATH: THERE }
}
/** Has the running processes write down what they counted so far. */
export async function ask() {
  const said = () => readdirSync(HERE).filter((f) => f.startsWith('said-')).length,
    before = said(),
    end = Date.now() + 700
  writeFileSync(`${HERE}/now`, String(end))
  while (said() === before && Date.now() < end) await new Promise((r) => setTimeout(r, 25))
  await new Promise((r) => setTimeout(r, 60))
}
/** The same for Python, whose interpreter tells of each line once and is then left alone. A statement over several lines counts as a whole. */
const PYTHON = `import atexit, json, os, sys, threading, time
at, ran, m = '${THERE}', {}, getattr(sys, 'monitoring', None)
def line(code, n):
    if code.co_filename.startswith('/work/'): ran.setdefault(code.co_filename, set()).add(n)
    return m.DISABLE
def whole(f, lines):
    import ast
    out = set(lines)
    for x in ast.walk(ast.parse(open(f, encoding='utf-8').read())):
        if isinstance(x, ast.stmt) and x.lineno in lines:
            body = getattr(x, 'body', None); out.update(range(x.lineno, body[0].lineno if body else x.end_lineno + 1))
    return sorted(out)
def tell(*_):
    out = {}
    for f, lines in list(ran.items()):
        try: out[f] = whole(f, set(lines))
        except Exception: pass
    if out:
        name = f'{at}/py-{os.getpid()}-{time.time_ns()}'
        with open(name + '.part', 'w') as o: json.dump(out, o)
        os.replace(name + '.part', name + '.json')
def listen():
    was = 0
    while True:
        time.sleep(.04)
        try: now = os.stat(at + '/now').st_mtime_ns
        except OSError: continue
        if now != was:
            was = now; tell(); open(f'{at}/said-{os.getpid()}-{now}', 'w').close()
if m:
    try:
        m.use_tool_id(m.COVERAGE_ID, 'factory'); m.register_callback(m.COVERAGE_ID, m.events.LINE, line); m.set_events(m.COVERAGE_ID, m.events.LINE)
        atexit.register(tell); threading.Thread(target=listen, daemon=True).start()
    except ValueError: pass
`
const pages = new Set()
export async function countPage(page) {
  try {
    await page.coverage.startJSCoverage({ resetOnNavigation: false })
    pages.add(page)
  } catch {}
}

/** The product's own files, by path from /work. */
const own = []
const walk = (dir, depth = 0) => {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (f.name === 'node_modules' || f.name === '.git' || own.length > 20000) continue
    const p = join(dir, f.name)
    if (f.isDirectory()) {
      if (depth < 12) walk(p, depth + 1)
    } else if (/\.[cm]?[jt]sx?$/.test(f.name)) own.push(p)
  }
}

/** For each file the characters that ran, as one mark per character. */
const marks = new Map(),
  texts = new Map(),
  lines = new Map()
const textOf = (f) => {
  if (!texts.has(f)) {
    let t = null
    try {
      if (statSync(f).size <= MAX) t = readFileSync(f, 'utf8')
    } catch {}
    texts.set(f, t)
  }
  return texts.get(f)
}
function paint(file, functions) {
  const text = textOf(file)
  if (text === null || !Array.isArray(functions)) return
  // Types are blanked out, and a line with the file's address is added. A file translated in any other way has other positions than the one people read.
  let end = 0
  for (const f of functions) for (const r of f.ranges) if (r.endOffset > end) end = r.endOffset
  if (end > text.length + file.length + 40) return
  const mine = new Uint8Array(text.length)
  // The outer range comes before what is inside it, so the innermost has the last word.
  for (const f of functions) for (const r of f.ranges) mine.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset)
  const all = marks.get(file) ?? marks.set(file, new Uint8Array(text.length)).get(file)
  for (let i = 0; i < mine.length; i++) all[i] |= mine[i]
}
/** Positions in a bundle, as numbers in base 64. */
const DIGITS = new Map([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]))
function numbers(s) {
  const out = []
  let n = 0,
    by = 0
  for (const c of s) {
    const d = DIGITS.get(c)
    n += (d & 31) << by
    if (d & 32) by += 5
    else {
      out.push(n & 1 ? -(n >> 1) : n >> 1)
      n = by = 0
    }
  }
  return out
}
/** A bundle is followed back to the files it was made of, where it says how: a line of theirs ran when any part of it did. */
function through(script, map, folder, functions) {
  const did = new Uint8Array(script.length)
  for (const f of functions) for (const r of f.ranges) did.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset)
  const rows = script.split('\n'),
    names = map.sources.map((x) => {
      const p = join(folder, map.sourceRoot ?? '', x)
      return own.includes(p) ? p : null
    })
  let file = 0,
    line = 0,
    at = 0
  map.mappings.split(';').forEach((row, n) => {
    let col = 0
    for (const part of row ? row.split(',') : []) {
      const v = numbers(part)
      col += v[0]
      if (v.length < 4) continue
      file += v[1]
      line += v[2]
      const f = names[file]
      if (f) {
        const all = lines.get(f) ?? lines.set(f, new Set()).get(f)
        if (did[at + col]) all.add(line + 1)
      }
    }
    at += (rows[n]?.length ?? 0) + 1
  })
}
/** The map that lies beside a bundle, or in it. */
function mapOf(f, script) {
  const at = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(script)?.[1]
  if (!at) return null
  const text = at.startsWith('data:') ? Buffer.from(at.slice(at.indexOf(',') + 1), 'base64').toString() : textOf(join(f, '..', at))
  try {
    const m = JSON.parse(text)
    return Array.isArray(m.sources) && typeof m.mappings === 'string' ? m : null
  } catch {
    return null
  }
}
/** Lines that ran, as "3-9,12", for every file of the product that was loaded. */
export async function ran() {
  walk('/work')
  if (existsSync(`${HERE}/v8`))
    for (const f of readdirSync(`${HERE}/v8`))
      try {
        for (const s of JSON.parse(readFileSync(`${HERE}/v8/${f}`, 'utf8')).result)
          if (s.url.startsWith('file:///work/') && !s.url.includes('/node_modules/'))
            paint(decodeURIComponent(new URL(s.url).pathname), s.functions)
      } catch {}
  for (const f of existsSync(HERE) ? readdirSync(HERE) : [])
    if (/^py-.*\.json$/.test(f))
      try {
        for (const [file, n] of Object.entries(JSON.parse(readFileSync(`${HERE}/${f}`, 'utf8'))))
          for (const x of n) (lines.get(file) ?? lines.set(file, new Set()).get(file)).add(x)
      } catch {}
  for (const p of pages)
    try {
      for (const s of await p.coverage.stopJSCoverage())
        if (s.source)
          for (const f of own)
            if (textOf(f) === s.source) {
              const m = mapOf(f, s.source)
              if (m) through(s.source, m, join(f, '..'), s.functions)
              else paint(f, s.functions)
            }
    } catch {}
  for (const [file, all] of marks) {
    const did = new Set()
    let at = 0
    lines.set(file, did)
    textOf(file)
      .split('\n')
      .forEach((l, n) => {
        let ran = 0,
          of = 0
        for (let i = 0; i < l.length; i++)
          if (l.charCodeAt(i) > 32) {
            of++
            ran += all[at + i]
          }
        if (of && ran * 2 >= of) did.add(n + 1)
        at += l.length + 1
      })
  }
  const out = {}
  for (const [file, did] of lines) {
    const spans = []
    for (const n of [...did].sort((a, b) => a - b)) {
      const last = spans.at(-1)
      if (last && last[1] === n - 1) last[1] = n
      else spans.push([n, n])
    }
    out[file.slice('/work/'.length)] = spans.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(',')
  }
  return out
}
