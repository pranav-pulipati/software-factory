// Runs inside the sandbox. Starts the product exactly as a release would, exercises it from outside
// and prints one result line. Mounted read-only; imports nothing from the factory.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual, inspect } from 'node:util'
import { jail } from './jail.mjs'
/** Zero that was worked out as minus zero is zero to everybody who reads it. */
const unsigned = (x) =>
  x === 0
    ? 0
    : Array.isArray(x)
      ? x.map(unsigned)
      : x && Object.getPrototypeOf(x) === Object.prototype
        ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, unsigned(v)]))
        : x
const same = (a, b) => isDeepStrictEqual(a, b) || isDeepStrictEqual(unsigned(a), unsigned(b))

const job = JSON.parse(process.env.JOB)
delete process.env.JOB
const { mode, nullProduct } = job
// The version under test, or for a while the one released before it.
let runtime = job.runtime,
  from
const PORT = 8080,
  base = `http://127.0.0.1:${PORT}`
const notes = [],
  pageErrors = []
let productLog = '',
  proc,
  nullServer,
  browser,
  page,
  screenshot = false
// Everything that belongs to the product runs in the jail, with its own PATH; the harness never resolves names in /work.
const env = {
  ...process.env,
  PATH: '/work/node_modules/.bin:/opt/node/bin:/usr/bin',
  PORT: String(PORT),
  HOST: '127.0.0.1',
  DATA_DIR: '/data',
}
/** Which lines of the product run is counted only when that is asked for: counting costs a little speed. */
const reach = job.reach && !nullProduct ? await import('/opt/factory/reach.mjs') : null
if (reach) Object.assign(env, reach.counted())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const show = (v) => (typeof v === 'string' ? v : inspect(v, { depth: 5, breakLength: 120 })).slice(0, 1500)
class CheckFailed extends Error {}

/**
 * The recording of a check: what it did, what came back and what it held the product to, so that a person can
 * watch the promise being tried. It only watches. Nothing it does may change a result, so every step of it may
 * fail in silence, and it stops for good once it has used its share of time.
 */
const answers = [],
  reel = [],
  WHOLE = 240,
  MOST = 1200,
  seen = new Map(),
  filled = new Set()
let spent = 0,
  acting = 0,
  taken = 0,
  different = 0
const recording = () => job.record && different < WHOLE && reel.length < MOST && !result
/** Repeatable chance. Early cases are small, so that the first one to fail is easy to read. */
const chance = (seed, size) => {
  let a = (seed * 0x9e3779b1) >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let x = Math.imul(a ^ (a >>> 15), 1 | a)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  const g = {
    size,
    int: (from, to) => {
      const r = next()
      return r < 0.08 ? from : r > 0.92 ? to : from + Math.floor(next() * (to - from + 1))
    },
    pick: (list) => list[Math.floor(next() * list.length)],
    bool: () => next() < 0.5,
    list: (make, most = size, least = 0) => Array.from({ length: g.int(least, Math.max(least, most)) }, () => make(g)),
    text: (most = 4 * size) =>
      Array.from({ length: g.int(1, Math.max(1, most)) }, () =>
        g.pick(['a', 'b', 'Z', '0', '9', ' ', '-', '_', '.', ',', '"', "'", '<', '&', '%', '\\', 'ü', 'ß', '漢', '😀']),
      ).join(''),
  }
  return g
}
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
/** Two texts that both hold a JSON object or list are compared by what they hold. */
const held = (a, e) => {
  if (typeof a === 'string' && typeof e === 'string' && /^\s*[[{]/.test(a) && /^\s*[[{]/.test(e))
    try {
      return [JSON.parse(a), JSON.parse(e)]
    } catch {}
  return [a, e]
}
/** Where something expected is missing or different, or nothing. Lists have to match item by item, and in length. */
const lacks = (a, e, at = 'the value') => {
  ;[a, e] = held(a, e)
  if (Array.isArray(e)) {
    if (!Array.isArray(a) || a.length !== e.length)
      return `${at} has ${Array.isArray(a) ? `${a.length} items` : 'no list'}, not ${e.length}`
    for (let i = 0; i < e.length; i++) {
      const x = lacks(a[i], e[i], `${at}[${i}]`)
      if (x) return x
    }
    return ''
  }
  if (plain(e) && plain(a) && Object.getPrototypeOf(e) === Object.prototype) {
    for (const k of Object.keys(e)) {
      const x = !(k in a) && e[k] !== undefined ? `${at}.${k} is missing` : lacks(a[k], e[k], `${at}.${k}`)
      if (x) return x
    }
    return ''
  }
  return same(a, e) ? '' : `${at} is different`
}
/** The names of fields that were not asked for. */
const surplus = (a, e, names = new Set()) => {
  ;[a, e] = held(a, e)
  if (Array.isArray(e)) e.forEach((x, i) => surplus(a[i], x, names))
  else if (plain(e))
    for (const k of Object.keys(a)) {
      if (k in e) surplus(a[k], e[k], names)
      else names.add(k)
    }
  return names
}
const brief = (v, n = 1200) => {
  const x = show(v)
  return x.length > n ? `${x.slice(0, n)}\n(shortened)` : x
}
/** What a statement rests on is taken twice as sharp, because it is looked at closely. */
async function sharp(p) {
  const c = await p.context().newCDPSession(p)
  try {
    const { cssVisualViewport: v } = await c.send('Page.getLayoutMetrics')
    return Buffer.from(
      (
        await c.send('Page.captureScreenshot', {
          format: 'jpeg',
          quality: 78,
          clip: { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight, scale: 2 },
        })
      ).data,
      'base64',
    )
  } finally {
    await c.detach().catch(() => {})
  }
}
async function frame(p, proof = false) {
  // The time for pictures is limited, and half of it is kept for what proves something. A step without its own shows the one before.
  if (spent > (proof ? 7000 : 3500) || taken >= (proof ? 90 : 50) || !p || p.isClosed?.()) return undefined
  const began = Date.now()
  try {
    const jpg = proof
        ? await sharp(p)
        : await p.screenshot({ type: 'jpeg', quality: 62, timeout: 1500, animations: 'disabled', caret: 'initial' }),
      key = createHash('sha1').update(jpg).digest('hex'),
      same = seen.get(key)
    if (same) return same
    const name = `f${taken++}.jpg`
    writeFileSync(`/out/${name}`, jpg)
    seen.set(key, name)
    return name
  } catch {
    return undefined
  } finally {
    spent += Date.now() - began
  }
}
// What a check read last is what its next statement rests on, so the recording can point at it.
let looked,
  look,
  polling = 0
const shapes = new Map()
const mark = (step) => {
  if (step.kind !== 'hold') looked = look = undefined
  if (!recording()) return
  // Requests that differ only in a number are one crowd: they take no room from the steps after them, and their answers are kept short.
  const shape = `${step.kind} ${step.what ?? ''}`.replace(/[0-9a-f]{8}-[0-9a-f-]{20,}|\d+/g, '#'),
    like = (shapes.get(shape) ?? 0) + 1
  shapes.set(shape, like)
  if (like > 5) for (const k of ['value', 'output']) if (step[k]?.length > 160) step[k] = step[k].slice(0, 160)
  if (like <= 5) different++
  reel.push({ at: Date.now() - zero, ...step, ...(step.kind === 'hold' ? look : {}) })
}
async function see() {
  if (!looked || acting || !recording()) return
  acting++
  const began = Date.now(),
    before = spent
  let back
  try {
    const all = looked,
      pg = all.page?.() ?? all
    if (pg === all) {
      look = { frame: look?.frame ?? (await frame(pg, true)) }
      return
    }
    const many = await all.count(),
      one = many ? all.first() : null
    // Something below the fold is brought into the picture and the page is put back where it was.
    if (one)
      back = await one
        .evaluate(
          (e) => {
            const r = e.getBoundingClientRect()
            if (!r.width || (r.top >= 0 && r.bottom <= innerHeight)) return null
            const at = [scrollX, scrollY]
            e.scrollIntoView({ block: 'center', behavior: 'instant' })
            return at
          },
          null,
          { timeout: 400 },
        )
        .catch(() => null)
    // Several things read at once are one piece of evidence: the ring goes round all of them, or round nothing if they fill the page.
    const place = one ? (many > 1 ? await around(all, pg) : await where(one, pg)) : {},
      [x, y, w, h] = place.box ?? []
    look = {
      ...(w && h && x >= -0.01 && y >= -0.01 && x + w <= 1.01 && y + h <= 1.01 ? place : {}),
      frame: back || !look?.frame ? await frame(pg, true) : look.frame,
    }
    if (back) await pg.evaluate(([x, y]) => scrollTo({ left: x, top: y, behavior: 'instant' }), back)
  } catch {
  } finally {
    acting--
    spent = Math.max(spent, before + Date.now() - began)
  }
}
const where = async (l, pg) => {
  const box = l.boundingBox ? await l.boundingBox({ timeout: 400 }).catch(() => null) : null,
    size = pg.viewportSize?.()
  return box && size
    ? {
        box: [box.x / size.width, box.y / size.height, box.width / size.width, box.height / size.height].map(
          (n) => Math.round(n * 1e4) / 1e4,
        ),
      }
    : {}
}
const around = async (l, pg) => {
  const size = pg.viewportSize?.(),
    r =
      size &&
      (await l
        .evaluateAll((es) => {
          const b = es.map((e) => e.getBoundingClientRect()).filter((x) => x.width && x.height)
          if (!b.length) return null
          const l = Math.min(...b.map((x) => x.left)),
            t = Math.min(...b.map((x) => x.top))
          return [l, t, Math.max(...b.map((x) => x.right)) - l, Math.min(innerHeight, Math.max(...b.map((x) => x.bottom))) - t]
        })
        .catch(() => null))
  return r
    ? { box: [r[0] / size.width, r[1] / size.height, r[2] / size.width, r[3] / size.height].map((n) => Math.round(n * 1e4) / 1e4) }
    : {}
}
/** "Save" out of getByRole('button', { name: 'Save' }): what a person would call it. */
const called = (l) => {
  const s = String(l),
    all = [
      ...s.matchAll(
        /getBy(Role|Label|Text|Placeholder|Title|TestId|AltText)\((?:'([^']*)'|\/(.*?)\/\w*)(?:, \{ name: (?:'([^']*)'|\/(.*?)\/\w*))?/g,
      ),
    ].at(-1)
  if (!all) return ''
  const [, by, a, b, name, rx] = all
  return by === 'Role' ? (name ?? rx ?? '') : (a ?? b ?? '')
}
function watch(p) {
  const L = Object.getPrototypeOf(p.locator('html')),
    P = Object.getPrototypeOf(p)
  if (L.watched) return
  Object.defineProperty(L, 'watched', { value: true })
  for (const n of [
    'textContent',
    'innerText',
    'inputValue',
    'isVisible',
    'isChecked',
    'isEnabled',
    'isDisabled',
    'getAttribute',
    'allTextContents',
    'allInnerTexts',
    'count',
    'waitFor',
    'evaluate',
    'evaluateAll',
  ]) {
    const real = L[n]
    if (typeof real !== 'function') continue
    L[n] = async function (...a) {
      const out = await real.apply(this, a)
      if (!acting && recording()) {
        looked = this
        if (!polling) await see()
      }
      return out
    }
  }
  // A check that only waits for things to appear states that they are there.
  if (!/\bt\.(assert|equal|includes|always|until)\(/.test(job.source ?? '')) {
    const wait = L.waitFor
    L.waitFor = async function (o) {
      const out = await wait.call(this, o),
        name = called(this)
      if (!acting && name && (o?.state ?? 'visible') === 'visible')
        mark({ kind: 'hold', what: `\u201c${name}\u201d is on the page`, failed: false })
      return out
    }
  }
  // A page that is read as a whole is evidence as a whole.
  for (const n of ['evaluate', 'content', 'title', 'textContent', 'innerText', '$$eval', '$eval']) {
    const real = P[n]
    if (typeof real !== 'function') continue
    P[n] = async function (...a) {
      const out = await real.apply(this, a)
      if (!acting && recording()) {
        looked = this
        if (!polling) await see()
      }
      return out
    }
  }
  const wrap = (proto, name, kind, tell) => {
    const real = proto[name]
    if (typeof real !== 'function') return
    proto[name] = async function (...a) {
      if (acting || !recording()) return real.apply(this, a)
      acting++
      let step
      try {
        const began = Date.now(),
          pg = this.page?.() ?? this
        // The browser would scroll there before pressing anyway. Doing it first lets the picture show it.
        if (kind === 'click') await this.scrollIntoViewIfNeeded({ timeout: 400 }).catch(() => {})
        try {
          step = { kind, ...tell.call(this, a), ...(await where(this, pg)) }
        } catch {}
        spent += Date.now() - began
        // A click is seen before it lands, everything else once it is there.
        if (step && kind === 'click') step.frame = await frame(pg)
        const out = await real.apply(this, a)
        // Typing can move the page, so the place is taken again together with the picture.
        if (step) {
          if (kind !== 'click') {
            Object.assign(step, await where(this, pg))
            if (kind !== 'type' || !filled.has(step.what)) step.frame = await frame(pg)
            if (kind === 'type') filled.add(step.what)
          }
          mark(step)
        }
        return out
      } catch (e) {
        if (step) mark({ ...step, failed: true })
        throw e
      } finally {
        acting--
      }
    }
  }
  wrap(P, 'goto', 'open', (a) => ({ what: String(a[0]).replace(base, '') || '/' }))
  wrap(P, 'reload', 'open', () => ({ what: 'the page again' }))
  for (const n of ['click', 'dblclick', 'check', 'uncheck'])
    wrap(L, n, 'click', function () {
      return { what: called(this) }
    })
  for (const n of ['fill', 'pressSequentially', 'type'])
    wrap(L, n, 'type', function (a) {
      return { what: called(this), value: brief(a[0], 200) }
    })
  wrap(L, 'selectOption', 'choose', function (a) {
    return { what: called(this), value: brief(typeof a[0] === 'object' ? (a[0].label ?? a[0].value ?? a[0]) : a[0], 200) }
  })
  wrap(L, 'press', 'press', function (a) {
    return { what: String(a[0]) }
  })
}

function run(command, { stdin = '', timeoutMs = 30000, env: extra = {} } = {}) {
  if (nullProduct) return Promise.resolve({ code: 0, stdout: '', stderr: '' })
  return new Promise((ok) => {
    const c = spawn(...jail(command, from), { cwd: '/work', env: { ...env, ...extra }, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = '',
      stderr = ''
    c.stdout.on('data', (b) => {
      stdout += b
    })
    c.stderr.on('data', (b) => {
      stderr += b
    })
    c.stdin.on('error', () => {})
    c.stdin.end(stdin)
    const t = setTimeout(() => {
      stderr += `\n[stopped after ${timeoutMs} ms]`
      c.kill('SIGKILL')
    }, timeoutMs)
    c.on('close', (code) => {
      clearTimeout(t)
      ok({ code: code ?? 137, stdout, stderr })
    })
  })
}
const zero = Date.now()
/** What the check adds to the product's environment, such as another date. It stays until the next t.restart(). */
let given = {}
async function start() {
  if (runtime.surface !== 'web' && runtime.surface !== 'service') return 0
  const began = Date.now()
  if (nullProduct) {
    if (!nullServer) {
      nullServer = http.createServer((_, s) =>
        s.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title></title><body></body>'),
      )
      await new Promise((r) => nullServer.listen(PORT, '127.0.0.1', r))
    }
    return 0
  }
  proc = spawn(...jail(`exec ${runtime.start}`, from), {
    cwd: '/work',
    env: { ...env, ...Object.fromEntries(Object.entries(given).filter(([k]) => !['PATH', 'PORT', 'HOST', 'DATA_DIR'].includes(k))) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  })
  let exited = null
  proc.on('exit', (c, s) => {
    exited = c ?? s
  })
  for (const s of [proc.stdout, proc.stderr])
    s.on('data', (b) => {
      productLog = (productLog + b).slice(-6000)
    })
  while (Date.now() - began < 30000) {
    if (exited !== null) throw new CheckFailed(`The product stopped during start-up (${exited}).`)
    try {
      const r = await fetch(base + runtime.health, { signal: AbortSignal.timeout(2000) })
      await r.arrayBuffer()
      if (r.ok) return Date.now() - began
    } catch {}
    await sleep(60)
  }
  throw new CheckFailed(`The product did not answer ${runtime.health} on $PORT within 30 seconds.`)
}
async function stop(gently = true) {
  if (!proc || proc.exitCode !== null || proc.signalCode) return 0
  const began = Date.now(),
    gone = new Promise((r) => proc.once('exit', r))
  const kill = (s) => {
    try {
      process.kill(-proc.pid, s)
    } catch {}
  }
  await reach?.ask()
  if (!gently) {
    kill('SIGKILL')
    await gone
    return 0
  }
  kill('SIGTERM')
  await Promise.race([gone, sleep(5000)])
  const ms = Date.now() - began
  if (proc.exitCode === null && !proc.signalCode) {
    kill('SIGKILL')
    await gone
    return 5000
  }
  return ms
}
/** Holds the open page to the rules of accessibility and adds what is new to `found`. */
async function examine(p, path, width, found) {
  const axe = createRequire('/opt/factory/').resolve('axe-core/axe.min.js')
  await sleep(300)
  await p.addScriptTag({ path: axe }).catch(() => p.evaluate(readFileSync(axe, 'utf8')))
  const r = await p.evaluate(() => globalThis.axe.run(document, { resultTypes: ['violations'] }))
  for (const v of r.violations)
    if (!found.some((f) => f.id === v.id))
      found.push({ id: v.id, impact: v.impact, help: v.help, path, nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 200)) })
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  if (over > 1 && !found.some((f) => f.id === 'horizontal-scroll'))
    found.push({ id: 'horizontal-scroll', impact: 'serious', help: `The page scrolls sideways at ${width}px`, path, nodes: [] })
}
/** What is wrong with a page for certain, by measuring it: what scrolls sideways, is cut off, lies over something else, or is too small to press or read. */
export const flaws = () => {
  const out = [],
    W = innerWidth,
    top = document.querySelector('dialog[open], [aria-modal="true"]') ?? document.body,
    short = (s) => {
      const x = s.replace(/\s+/g, ' ').trim()
      return `"${x.length > 44 ? `${x.slice(0, 43)}\u2026` : x}"`
    }
  const seen = (e) => e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) !== false,
    floats = (e) => {
      for (let x = e; x && x !== top; x = x.parentElement) if (/fixed|sticky/.test(getComputedStyle(x).position)) return true
      return false
    }
  const over = document.documentElement.scrollWidth - W
  if (over > 1) {
    const wide = [...document.body.querySelectorAll('*')].filter(
      (e) => seen(e) && e.getBoundingClientRect().right > W + 1 && ![...e.children].some((c) => c.getBoundingClientRect().right > W + 1),
    )[0]
    out.push(
      `it scrolls sideways by ${over}px${wide ? `, because of <${wide.tagName.toLowerCase()}${typeof wide.className === 'string' && wide.className ? ` class="${wide.className.slice(0, 40)}"` : ''}> ${short(wide.textContent ?? '')}` : ''}`,
    )
  }
  const texts = [],
    walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT)
  while (walk.nextNode() && texts.length < 700) {
    const n = walk.currentNode,
      e = n.parentElement
    if (!n.data.trim() || !e || /^(SCRIPT|STYLE|NOSCRIPT|OPTION|TITLE)$/.test(e.tagName) || !seen(e)) continue
    const r = document.createRange()
    r.selectNodeContents(n)
    const boxes = [...r.getClientRects()].filter((b) => b.width > 1 && b.height > 1)
    if (!boxes.length) continue
    const s = getComputedStyle(e)
    if (s.clipPath !== 'none' || e.clientWidth === 1) continue
    // What an ancestor hides is not there to be covered; what it hides in part is cut off.
    let shown = boxes,
      cut = ''
    for (let x = e; x && x !== document.documentElement; x = x.parentElement) {
      const c = getComputedStyle(x),
        b = x.getBoundingClientRect()
      if (c.display === 'inline' || !/hidden|clip|auto|scroll/.test(c.overflowX + c.overflowY)) continue
      if (b.width < 3 || b.height < 3) {
        shown = []
        break
      }
      if (/hidden|clip/.test(c.overflowX) && shown.some((k) => k.right > b.right + 2 && k.left < b.right - 2)) cut = 'at its side'
      else if (/hidden|clip/.test(c.overflowY) && shown.some((k) => k.bottom > b.bottom + 4 && k.top < b.bottom - 4))
        cut ||= 'at its lower edge'
      shown = shown.filter((k) => k.left < b.right - 1 && k.right > b.left + 1 && k.top < b.bottom - 1 && k.bottom > b.top + 1)
    }
    if (!shown.length) continue
    if (cut) out.push(`${short(n.data)} is cut off ${cut}`)
    if (parseFloat(s.fontSize) < 11) out.push(`${short(n.data)} is only ${parseFloat(s.fontSize)}px large`)
    if (!floats(e)) texts.push({ e, text: n.data, boxes: shown })
  }
  let hits = 0
  for (let i = 0; i < texts.length && hits < 4; i++)
    for (let j = i + 1; j < texts.length && hits < 4; j++) {
      const a = texts[i],
        b = texts[j]
      if (a.e === b.e) continue
      if (
        a.boxes.some((p) =>
          b.boxes.some((q) => {
            const w = Math.min(p.right, q.right) - Math.max(p.left, q.left),
              h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)
            return w > 3 && h > 0.34 * Math.min(p.height, q.height)
          }),
        )
      ) {
        hits++
        out.push(`${short(a.text)} and ${short(b.text)} lie over each other`)
      }
    }
  if (W < 500) {
    const small = [...top.querySelectorAll('button, select, input:not([type=hidden]), [role=button], nav a, summary')].filter((e) => {
      if (!seen(e)) return false
      const own = e.closest('label') ?? e,
        b = own.getBoundingClientRect()
      return b.width > 2 && b.height > 2 && b.height < 36
    })
    if (small.length)
      out.push(
        `${small.length === 1 ? 'one control is' : `${small.length} controls are`} under 36px high on a phone: ${small
          .slice(0, 4)
          .map((e) =>
            short(e.getAttribute('aria-label') || e.textContent.trim() || e.name || `a ${e.tagName.toLowerCase()} without a name`),
          )
          .join(', ')}`,
      )
  }
  return [...new Set(out)].slice(0, 9)
}
/** "/expenses/17" and "/expenses/42" are one kind of page, and so are two invitations. */
const kindOf = (path) =>
  path
    .split('?')[0]
    .split('/')
    .map((x) => (/^\d+$/.test(x) || (/^[\w-]{16,}$/.test(x) && /\d/.test(x)) ? '*' : x))
    .join('/')
const visited = new Map()
/**
 * A check that held leaves a browser that is signed in and has something to show, which nobody else has. The kinds of
 * page it went through, and no other check has looked at yet, are examined before it is closed. Never part of the result.
 */
async function lookAround() {
  const found = [],
    pages = [],
    until = Date.now() + 15000
  for (const [kind, { p, path }] of [...visited]) {
    if (Date.now() > until || pages.length >= 6) break
    if (job.examined.includes(kind) || p.isClosed()) continue
    try {
      for (const width of [1280, 390]) {
        await p.setViewportSize({ width, height: 800 })
        const went = await p.goto(path, { timeout: 5000 })
        if (!went?.ok() || !/html/.test(went.headers()['content-type'] ?? '')) throw 0
        await examine(p, path, width, found)
      }
      pages.push(kind)
    } catch {}
  }
  return { pages, violations: found }
}
/**
 * After a walk the browser is signed in and the product has something in it. Every kind of page that can be reached from
 * there is photographed once, so that two versions which were walked the same way can be laid over each other.
 */
async function goRound() {
  const p = page,
    first = p.url().startsWith(base) ? p.url().slice(base.length) || '/' : '/',
    queue = [first, ...[...visited.values()].map((x) => x.path), '/'],
    done = new Set(),
    out = [],
    until = Date.now() + 20000
  while (queue.length && out.length < 12 && Date.now() < until) {
    const path = queue.shift().split('#')[0] || '/',
      kind = kindOf(path)
    if (done.has(kind) || /log-?out|sign-?out|download|export/i.test(path)) continue
    done.add(kind)
    try {
      const went = await p.goto(path, { timeout: 4000 })
      if (!went?.ok() || !/html/.test(went.headers()['content-type'] ?? '') || kindOf(p.url().slice(base.length) || '/') !== kind) continue
      await sleep(250)
      const name = `t${out.length}.jpg`
      writeFileSync(`/out/${name}`, await sharp(p))
      out.push({
        path,
        frame: name,
        title: await p.evaluate(() => (document.querySelector('h1')?.innerText || document.title || '').trim().slice(0, 80)),
        lines: await p.evaluate(() =>
          [
            ...(document.body.innerText ?? '').split('\n'),
            ...[...document.querySelectorAll('input:not([type=password]), select, textarea')].map((x) =>
              x.matches('select') ? (x.selectedOptions[0]?.text ?? '') : x.value,
            ),
          ]
            .map((x) => x.trim().slice(0, 300))
            .filter(Boolean)
            .slice(0, 600),
        ),
      })
      queue.push(
        ...(await p.$$eval('a[href]:not([download])', (a) =>
          a.filter((x) => x.origin === location.origin).map((x) => x.pathname + x.search),
        )),
      )
    } catch {}
  }
  return out
}
async function openPage(opts = {}) {
  if (!browser) {
    const { chromium } = createRequire('/opt/factory/')('playwright-core')
    browser = await chromium.launch({
      executablePath: '/opt/brave.com/brave/brave',
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars'],
    })
  }
  const c = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', ...opts })
  page = await c.newPage()
  page.setDefaultTimeout(6000)
  await reach?.countPage(page)
  if (job.record) {
    try {
      watch(page)
    } catch {}
  }
  page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 300)))
  if (job.examined || job.round) {
    const p = page
    p.on('framenavigated', (f) => {
      if (f === p.mainFrame() && f.url().startsWith(base)) {
        const path = f.url().slice(base.length) || '/'
        visited.set(kindOf(path), { p, path })
      }
    })
  }
  return page
}
const t = {
  baseUrl: base,
  note: (x) => {
    notes.push(show(x))
  },
  sleep,
  run: async (command, o) => {
    const r = await run(command, o)
    mark({
      kind: 'run',
      what: brief(command, 400),
      ...(o?.stdin ? { value: brief(o.stdin, 600) } : {}),
      code: r.code,
      output: brief(r.stdout + (r.stderr ? `\n${r.stderr}` : '')),
    })
    return r
  },
  cli: (args, o) => t.run(`${runtime.start} ${args}`, o),
  page: async (o) => {
    const p = await openPage(o)
    await p.goto('/')
    return p
  },
  http: async (method, path, { json, body, headers = {} } = {}) => {
    const r = await fetch(base + path, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : body,
    })
    const text = await r.text()
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {}
    mark({
      kind: 'ask',
      what: `${method} ${path}`,
      ...(json !== undefined || body !== undefined ? { value: brief(json ?? String(body), 600) } : {}),
      code: r.status,
      output: brief(text),
    })
    // An answer can set several cookies, each in a line of its own. An object holds one value for each name, so they are joined there and given apart as well.
    const set = r.headers.getSetCookie(),
      all = { ...Object.fromEntries(r.headers), ...(set.length ? { 'set-cookie': set.join(', ') } : {}) }
    const cookies = Object.fromEntries(
      set.map((x) => {
        const pair = x.split(';')[0],
          at = pair.indexOf('=')
        return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()]
      }),
    )
    answers.push(
      [
        `${method} ${path}`,
        `${r.status} ${r.statusText}`.trim(),
        ...[...r.headers]
          .filter(([k]) => /^(set-cookie|content-type|location|retry-after|cache-control)$/.test(k))
          .map(([k, v]) => `${k}: ${v.slice(0, 300)}`),
        text.slice(0, 300),
      ].join('\n'),
    )
    if (answers.length > 4) answers.shift()
    return { status: r.status, headers: all, cookies, setCookies: set, text, json: parsed }
  },
  // Somebody who stays signed in: what an answer sets is kept and sent again, by requests and by the pages they open alike.
  person: () => {
    const jar = new Map()
    let context
    const keep = async () => {
      if (context) {
        const now = await context.cookies(base).catch(() => null)
        if (now) {
          jar.clear()
          for (const c of now) jar.set(c.name, c.value)
        }
      }
    }
    return {
      cookies: async () => {
        await keep()
        return Object.fromEntries(jar)
      },
      http: async (method, path, o = {}) => {
        await keep()
        const own = Object.keys(o.headers ?? {}).some((k) => k.toLowerCase() === 'cookie'),
          sent = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
        const r = await t.http(method, path, { ...o, headers: { ...(sent && !own ? { cookie: sent } : {}), ...o.headers } })
        for (const line of r.setCookies ?? []) {
          const [pair, ...rest] = line.split(';'),
            at = pair.indexOf('='),
            name = pair.slice(0, at).trim(),
            value = pair.slice(at + 1).trim(),
            says = (k) =>
              rest
                .map((x) => x.trim())
                .find((x) => x.toLowerCase().startsWith(`${k}=`))
                ?.slice(k.length + 1)
          const age = says('max-age'),
            until = says('expires'),
            gone = age !== undefined ? Number(age) <= 0 : until !== undefined && Date.parse(until) <= Date.now()
          if (gone) jar.delete(name)
          else jar.set(name, value)
          if (context) {
            if (gone) await context.clearCookies({ name })
            else await context.addCookies([{ name, value, url: base, httpOnly: rest.some((x) => /^\s*httponly\s*$/i.test(x)) }])
          }
        }
        return r
      },
      page: async (o) => {
        await keep()
        const p = await openPage(o)
        if (jar.size) await p.context().addCookies([...jar].map(([name, value]) => ({ name, value, url: base })))
        context = p.context()
        await p.goto('/')
        return p
      },
    }
  },
  restart: async ({ env: extra = {} } = {}) => {
    given = Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)]))
    await stop()
    runtime = job.runtime
    from = undefined
    await start()
    mark({
      kind: 'restart',
      what: [
        'the product',
        Object.entries(given)
          .map(([k, v]) => `${k}=${v}`)
          .join(' '),
      ]
        .filter(Boolean)
        .join(' with '),
    })
  },
  crash: async () => {
    await stop(false)
    await start()
    mark({ kind: 'restart', what: 'the product after killing it without warning' })
  },
  previous: async () => {
    if (nullProduct) return
    if (!job.previous) throw new Error('No version was released before this one, so t.previous() cannot be used')
    await stop()
    if (!existsSync('/before')) cpSync('/previous', '/before', { recursive: true, verbatimSymlinks: true })
    runtime = job.previous
    from = '/before'
    await start()
    mark({ kind: 'restart', what: 'the version released before this one' })
  },
  assert: (ok, message) => {
    mark({ kind: 'hold', what: brief(message, 300), failed: !ok })
    if (!ok) throw new CheckFailed(message)
  },
  equal: (actual, expected, message) => {
    const ok = same(actual, expected)
    mark({ kind: 'hold', what: brief(message, 300), failed: !ok, saw: brief(actual, 300), ...(ok ? {} : { wanted: brief(expected, 300) }) })
    if (!ok)
      throw Object.assign(new CheckFailed(`${message}\nexpected: ${show(expected)}\nobserved: ${show(actual)}`), {
        more: lacks(actual, expected) ? undefined : [...surplus(actual, expected)],
      })
  },
  /** Everything expected is there. An object may have more fields than that, so that what a later version adds breaks nothing. */
  includes: (actual, expected, message) => {
    const gap = lacks(actual, expected)
    mark({
      kind: 'hold',
      what: brief(message, 300),
      failed: !!gap,
      saw: brief(actual, 300),
      ...(gap ? { wanted: brief(expected, 300) } : {}),
    })
    if (gap) throw new CheckFailed(`${message}\n${gap}\nexpected at least: ${show(expected)}\nobserved: ${show(actual)}`)
  },
  /** A rule that has to hold for everything, tried with made-up cases that grow. The same check always makes up the same ones. */
  always: async (rule, make, holds, { times = 40 } = {}) => {
    const end = Date.now() + 40000
    let n = 0
    for (; n < Math.min(times, 500) && Date.now() < end; n++) {
      const value = make(chance(n + 1, 1 + Math.floor(n / 4)))
      let wrong = ''
      polling++
      try {
        const r = await holds(value)
        if (r === false || (r !== undefined && !r)) wrong = 'it does not hold'
      } catch (e) {
        if (!(e instanceof CheckFailed) && e.name !== 'AssertionError') throw e
        wrong = e.message
      } finally {
        polling--
      }
      if (wrong) {
        mark({ kind: 'hold', what: brief(rule, 300), failed: true, saw: brief(value, 300) })
        throw new CheckFailed(`${rule}\ncase ${n + 1}: ${show(value)}\n${wrong}`)
      }
    }
    if (n < Math.min(times, 10)) throw new Error(`only ${n} cases could be tried in 40 seconds: make each one cheaper`)
    mark({ kind: 'hold', what: brief(`${rule} (${n} made-up cases)`, 300), failed: false })
  },
  /** Polls until fn returns a truthy value. */
  until: async (fn, message, timeoutMs = 5000) => {
    const end = Date.now() + timeoutMs
    let last
    do {
      try {
        polling++
        try {
          last = await fn()
        } finally {
          polling--
        }
        if (last) {
          await see()
          mark({ kind: 'hold', what: brief(message, 300), failed: false })
          return last
        }
      } catch (e) {
        last = e.message
      }
      await sleep(80)
    } while (Date.now() < end)
    mark({ kind: 'hold', what: brief(message, 300), failed: true, saw: brief(last, 300) })
    throw new CheckFailed(`${message}\nlast observed: ${show(last)}`)
  },
}
const shoot = async (p, full = false) => {
  writeFileSync('/out/screenshot.png', await p.screenshot({ fullPage: full, timeout: 8000 }))
  screenshot = true
}

const modes = {
  check: async () => {
    const m = await import('/opt/factory/check.mjs')
    if (typeof m.default !== 'function') throw new Error('the check has no default export')
    await start()
    await m.default(t)
  },
  /** Several pictures of one running product, in one browser: what was done first, such as signing in, holds for all of them. */
  shot: async () => {
    const shots = job.shots ?? [
      { path: job.path, file: job.file, width: job.width, height: job.height, dark: job.dark, full: job.full, script: job.script },
    ]
    if (shots.some((x) => !x.file)) await start()
    const p = await openPage()
    data.shots = []
    if (job.setup) {
      await p.goto('/')
      try {
        await p.evaluate(job.setup)
      } catch (e) {
        throw new Error(`The setup did not work: ${String(e.message).slice(0, 1500)}`)
      }
    }
    for (const [i, x] of shots.entries()) {
      let said = ''
      try {
        await p.setViewportSize({ width: x.width ?? 1280, height: x.height ?? 800 })
        await p.emulateMedia({ colorScheme: x.dark ? 'dark' : 'light', reducedMotion: 'reduce' })
        const r = await p.goto(x.file ? `file:///work/${x.file}` : (x.path ?? '/'))
        if (!x.file && r && r.status() >= 400) said = `It answered ${r.status()}.`
        else if (!x.file && new URL(p.url()).pathname !== new URL(x.path ?? '/', p.url()).pathname)
          said = `It led to ${new URL(p.url()).pathname}.`
        if (x.script) await p.evaluate(x.script)
      } catch (e) {
        said = String(e.message).slice(0, 600)
      }
      await sleep(400)
      const name = job.shots ? `shot-${i}.png` : 'screenshot.png'
      if (job.shots) {
        const wrong = await p.evaluate(flaws).catch(() => [])
        if (wrong.length) said += `${said ? ' ' : ''}Measured: ${wrong.join('; ')}.`
      }
      try {
        writeFileSync(`/out/${name}`, await p.screenshot({ fullPage: x.full ?? false, timeout: 8000 }))
        if (!job.shots) screenshot = true
        data.shots.push({ name, said })
      } catch (e) {
        data.shots.push({ said: `${said} No picture: ${String(e.message).slice(0, 200)}` })
      }
      if (!job.shots && said) throw new Error(said)
    }
  },
  /** Somebody uses a page: the steps so far, by the words on the screen, and then what they see and can use now. */
  walk: async () => {
    // Enlarging a page leaves it fewer points to draw on, as it does in every browser.
    const z = job.zoom ?? 1,
      p = await openPage({
        viewport: { width: Math.round((job.width ?? 1280) / z), height: Math.round((job.height ?? 800) / z) },
        deviceScaleFactor: z,
      })
    if (job.file) await p.goto(`file:///work/${job.file}`)
    else {
      await start()
      await p.goto('/')
    }
    const look = () =>
      p.evaluate(() => {
        const names = new Map(),
          out = []
        for (const e of document.querySelectorAll(
          'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=switch],[role=menuitem],[role=option],[tabindex="0"],[onclick]',
        )) {
          const r = e.getBoundingClientRect()
          if (r.width < 2 || r.height < 2 || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
          const word = (
              e.getAttribute('aria-label') ||
              e.labels?.[0]?.innerText ||
              (e.matches('input,select,textarea') ? '' : e.innerText) ||
              e.placeholder ||
              e.title ||
              e.querySelector('img')?.alt ||
              'something without a name'
            )
              .trim()
              .replace(/\s+/g, ' ')
              .slice(0, 80),
            n = (names.get(word) ?? 0) + 1
          names.set(word, n)
          const name = n > 1 ? `${word} (${n})` : word
          e.setAttribute('data-walk', name)
          out.push({
            name,
            kind: e.getAttribute('role') ?? (e.tagName === 'A' ? 'link' : e.tagName === 'INPUT' ? e.type : e.tagName.toLowerCase()),
            value: e.matches('select')
              ? (e.selectedOptions[0]?.text ?? '')
              : ['checkbox', 'radio'].includes(e.type)
                ? e.checked
                  ? 'on'
                  : 'off'
                : e.value && e.tagName !== 'BUTTON'
                  ? String(e.value).slice(0, 80)
                  : '',
            off: !!e.disabled || e.getAttribute('aria-disabled') === 'true',
            here: document.activeElement === e,
            away: r.bottom < 0 ? 'above' : r.top > innerHeight ? 'below' : r.right < 0 || r.left > innerWidth ? 'to the side' : '',
          })
        }
        return out.slice(0, 1500)
      })
    for (const [i, a] of (job.acts ?? []).entries()) {
      const there = await look()
      if (a.do === 'scroll') await p.mouse.wheel(0, a.on === 'up' ? -600 : 600)
      else if (a.do === 'key') await p.keyboard.press(a.on)
      else {
        if (!there.some((x) => x.name === a.on)) {
          data.stuck = { step: i, why: `There is nothing called "${String(a.on).slice(0, 80)}" on the screen` }
          break
        }
        const e = p.locator(`[data-walk=${JSON.stringify(a.on)}]`)
        try {
          if (a.do === 'type') await e.fill(String(a.text ?? ''), { timeout: 2500 })
          else if (a.do === 'choose') await e.selectOption({ label: String(a.text) }, { timeout: 2500 })
          else await e.click({ timeout: 2500 })
        } catch {
          data.stuck = { step: i, why: `"${a.on}" cannot be used: it is covered, switched off, or not of that kind` }
          break
        }
      }
      await sleep(120)
    }
    await sleep(400)
    data.seen = await look()
    await shoot(p)
  },
  accessibility: async () => {
    await start()
    const p = await t.page()
    const seen = new Set(),
      pages = new Set(),
      queue = ['/'],
      found = []
    while (queue.length && pages.size < 8 && seen.size < 60) {
      const path = queue.shift()
      if (seen.has(path)) continue
      seen.add(path)
      for (const width of [1280, 390]) {
        await p.setViewportSize({ width, height: 800 })
        // A link can lead to a file rather than a page: a download, an image or data. Those have no accessibility tree.
        const went = await p.goto(path).catch((e) => {
          if (path !== '/' && /Download is starting|ERR_ABORTED/.test(e.message)) return null
          throw e
        })
        if (!went || !/^(text\/html|application\/xhtml)/.test(went.headers()['content-type'] ?? 'text/html')) break
        pages.add(path)
        await examine(p, path, width, found)
      }
      for (const h of await p.$$eval('a[href^="/"]:not([href^="//"]):not([download])', (a) =>
        a.map((x) => x.getAttribute('href').split('#')[0]),
      ))
        if (!seen.has(h)) queue.push(h)
    }
    await p.setViewportSize({ width: 1280, height: 800 })
    await p.goto('/')
    await shoot(p)
    data.violations = found
    data.pages = [...pages]
    const bad = found.filter((v) => ['serious', 'critical'].includes(v.impact))
    if (bad.length)
      throw new CheckFailed(bad.map((v) => `${v.help} (${v.id}, ${v.path})${v.nodes.map((n) => `\n  ${n}`).join('')}`).join('\n'))
  },
  operability: async () => {
    data.startMs = await start()
    data.stopMs = await stop()
    if (data.stopMs >= 5000) throw new CheckFailed('The product ignored SIGTERM for 5 seconds.')
    data.restartMs = await start()
    const laps = []
    for (let i = 0; i < 20; i++) {
      const b = performance.now()
      await (await fetch(base + runtime.health)).arrayBuffer()
      laps.push(performance.now() - b)
    }
    data.healthP95Ms = Math.round(laps.sort((a, b) => a - b)[18] * 10) / 10
  },
}
const data = {}
let result
const deadline = setTimeout(
  () => finish({ pass: false, failed: 'timeout', message: `Not finished after ${job.timeoutMs ?? 60000} ms.` }),
  job.timeoutMs ?? 60000,
)
async function finish(r) {
  clearTimeout(deadline)
  if (result) return
  if (job.record && page && reel.length) {
    spent = 0
    taken = Math.min(taken, 89)
    reel.push({ at: Date.now() - zero, kind: 'end', failed: !r.pass, frame: await frame(page, true) })
  }
  if (result) return
  result = r
  if (page && !screenshot) await shoot(page).catch(() => {})
  const told = JSON.stringify({
    ...r,
    notes,
    pageErrors,
    answers: r.pass ? [] : answers,
    productLog: productLog.slice(-3000),
    screenshot,
    reel,
  })
  if (r.pass && job.examined && visited.size) data.around = await lookAround().catch(() => undefined)
  if (job.round && page && !page.isClosed()) data.round = await goRound().catch(() => undefined)
  if (reach) {
    await stop()
    data.ran = await reach.ran().catch(() => ({}))
  }
  // Through a file: a pipe may lose the end of a long result when the process exits. The line says that the file is complete.
  writeFileSync('/out/result.json', JSON.stringify({ ...JSON.parse(told), data }))
  console.log(`\n@@${job.nonce}`)
  await Promise.race([browser?.close(), sleep(1000)])
  await stop()
  process.exit(0)
}
try {
  await modes[mode]()
  await finish({ pass: true, message: '' })
} catch (e) {
  // A thrown browser timeout is an observation about the product; anything else may be a faulty check.
  const observed = e instanceof CheckFailed || e?.name === 'TimeoutError'
  const where = /check\.mjs[^:\s]*:(\d+):(\d+)/.exec(String(e?.stack).split('\n    at ').slice(1).join('\n'))
  await finish({
    pass: false,
    ...(e?.more?.length && where ? { more: { fields: e.more, line: +where[1], column: +where[2] } } : {}),
    failed: observed ? 'assertion' : 'error',
    message: String(e?.message ?? e)
      .replace(/\u001b\[\d+m/g, '')
      .slice(0, 3000),
    ...(observed ? {} : { stack: String(e?.stack).slice(0, 1200) }),
  })
}
