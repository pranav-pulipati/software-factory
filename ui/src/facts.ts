/** An answer in JSON as a few plain facts, for a person who wants to know what the product said. */
export interface Facts {
  lead: string
  rows: [string, string][]
  more: number
  /** How many at the top are what it is about. */ first?: number
  cut?: true
}

export const label = (k: string) => {
  const t = k
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\bid\b/g, 'ID')
    .replace(/\burl\b/g, 'URL')
  return t.charAt(0).toUpperCase() + t.slice(1)
}
const moment = (k: string, v: unknown) => {
  const t =
    typeof v === 'number' && v > 1e12 && v < 4e12 && /at$|time|date/i.test(k)
      ? v
      : typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v)
        ? Date.parse(v)
        : NaN
  return Number.isNaN(t) ? null : new Date(t).toLocaleString('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
}
export const CUT = '\u2026cut'
/** An answer whose end was not kept: everything up to its last whole value, with each list that was open marked, so that nobody counts it as complete. */
export function mend(text: string): unknown {
  if (!/^\s*[{[]/.test(text)) return
  let open: string[] = [],
    quoted = false,
    at = 0,
    then: string[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '\\') i++
      else if (c === '"') quoted = false
    } else if (c === '"') quoted = true
    else if (c === '{' || c === '[') open.push(c)
    else if (c === '}' || c === ']') {
      open.pop()
      if (!open.length) return
      at = i + 1
      then = [...open]
    } else if (c === ',') {
      at = i
      then = [...open]
    }
  }
  if (!at || !then.length) return
  try {
    return JSON.parse(
      text.slice(0, at) +
        then
          .reverse()
          .map((c) => (c === '[' ? `,${JSON.stringify(CUT)}]` : '}'))
          .join(''),
    )
  } catch {
    return
  }
}
function value(k: string, v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (Array.isArray(v) && v.at(-1) === CUT) return `${v.length - 1} or more`
  if (Array.isArray(v))
    return v.length === 0 ? 'None' : v.every((x) => typeof x !== 'object') && v.length < 5 ? v.join(', ') : `${v.length} of them`
  if (typeof v === 'object') {
    const own = Object.entries(v as object).filter(([, x]) => x !== null && typeof x !== 'object')
    return own.length && own.length < 4 ? own.map(([n, x]) => `${label(n).toLowerCase()} ${x}`).join(', ') : null
  }
  const s = moment(k, v) ?? String(v)
  return s.length > 90 ? `${s.slice(0, 88)}\u2026` : s
}
/** The beginnings of the words that carry meaning, so that "members" and "member" are the same. */
export const stems = (t: string) =>
  new Set(
    (
      t
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .match(/[a-z]{4,}/g) ?? []
    ).map((w) => w.slice(0, 5)),
  )
/** @param about What is being shown by it: the facts that speak of it come first. */
export function facts(text: string, about = ''): Facts | null {
  let x: any
  let cut: { cut?: true } = {}
  try {
    x = JSON.parse(text)
  } catch {
    x = mend(text)
    cut = { cut: true }
  }
  if (!x || typeof x !== 'object') return null
  let lead = ''
  // {"job": {...}} is about a job; {"error": {"message": ...}} is a refusal with a reason.
  for (
    let keys = Object.keys(x);
    !Array.isArray(x) && keys.length === 1 && x[keys[0]!] && typeof x[keys[0]!] === 'object';
    keys = Object.keys(x)
  ) {
    lead = label(keys[0]!)
    x = x[keys[0]!]
    if (Array.isArray(x)) break
  }
  if (Array.isArray(x)) {
    const of = lead.toLowerCase(),
      some = x.at(-1) === CUT
    if (some) x = x.slice(0, -1)
    if (!x.length) return { lead: of ? `No ${of}` : 'Nothing in the list', rows: [], more: 0 }
    const name = (o: any, i: number): [string, string] => {
      if (typeof o !== 'object' || !o) return [String(i + 1), String(o)]
      const e = Object.entries(o)
        .map(([k, v]) => [k, value(k, v)] as const)
        .filter((p): p is readonly [string, string] => p[1] !== null)
      return [
        e[0]?.[1] ?? String(i + 1),
        e
          .slice(1, 4)
          .map(([k, v]) => `${label(k).toLowerCase()} ${v}`)
          .join(', '),
      ]
    }
    const rows = x.slice(0, 6).map(name)
    return new Set(rows.map((r: [string, string]) => r[0])).size === rows.length
      ? {
          lead: `${x.length}${some ? ' or more' : ''} ${of || (x.length === 1 ? 'entry' : 'entries')}`,
          rows,
          more: Math.max(0, x.length - 6),
          ...cut,
        }
      : null
  }
  if (typeof x.message === 'string' && (x.code !== undefined || /error/i.test(lead))) {
    const f =
      x.fields && typeof x.fields === 'object' ? Object.entries(x.fields).map(([k, v]): [string, string] => [label(k), String(v)]) : []
    return { lead: x.message, rows: f.slice(0, 6), more: 0 }
  }
  if (typeof x.error === 'string') return { lead: x.error, rows: [], more: 0 }
  const rows = Object.entries(x)
    .map(([k, v]) => [label(k), value(k, v)] as const)
    .filter((p): p is readonly [string, string] => p[1] !== null)
    .map(([k, v]): [string, string] => [k, v])
  const of = stems(about),
    on = (r: [string, string]) => [...stems(r[0])].some((w) => of.has(w)),
    first = rows.filter(on),
    all = [...first, ...rows.filter((r) => !on(r))]
  return rows.length
    ? {
        lead,
        rows: all.slice(0, 7),
        more: Math.max(0, rows.length - 7),
        ...(first.length ? { first: Math.min(first.length, 7) } : {}),
        ...cut,
      }
    : null
}

/** What a check noted, as a person would say it: without the log it kept for itself, and with small pieces of data in words. */
export function plainly(text = ''): string {
  const say = (json: string) => {
    try {
      const e = Object.entries(JSON.parse(json) as object)
      return e.length && e.length < 4 && e.every(([, v]) => v === null || typeof v !== 'object')
        ? e.map(([k, v]) => `${label(k).toLowerCase()} ${v === '' || v === null ? 'empty' : v}`).join(', ')
        : 'these values'
    } catch {
      return 'these values'
    }
  }
  const t = text
    .replace(/^setup:\s*/i, '')
    // Its own notes: what was printed, which status came back, the raw answer.
    .replace(/\s*\((?:stderr|stdout|got|status|exit code)\b[^)]*\)?/gi, '')
    .replace(/[;,.]?\s*\b(?:stderr|stdout)\s*:[\s\S]*$/i, '')
    .replace(/[,;]\s*(?:but )?got:?\s[\s\S]*$/i, '')
    .replace(/[:,;]\s+(?:(?:\[\s*)?\{\s*"|\[\s*[["\d])[\s\S]*$/, '')
    .replace(/[;,.]\s*page (?:read|said|shows)\s*:[\s\S]*$/i, '')
    .replace(/\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, (x) => (x.includes('"') ? say(x) : x))
    .replace(/\s*[{[]\s*\{?"[^\s]*(?:\s*[:,][^\s]*)*/g, ' these values')
    .replace(/\\([tnr])\b/g, (_, c: string) => ({ t: 'tab', n: 'new line', r: 'return' })[c]!)
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s*\([^()]*$/, '')
    .replace(/[\s:;,]+$/, '')
    .trim()
  return t.split(' ').length > 1 ? t : text.trim()
}
