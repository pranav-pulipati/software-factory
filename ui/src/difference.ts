/** One thing that is different between two answers to the same question: whose, what of it, and both values. */
export interface Differs {
  of: string
  what: string
  was: string
  now: string
}

const split = (k: string) =>
  k
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]/g, ' ')
    .toLowerCase()
const say = (v: unknown): string =>
  v === undefined
    ? 'missing'
    : v === null
      ? 'none'
      : v === true
        ? 'yes'
        : v === false
          ? 'no'
          : Array.isArray(v)
            ? v.length
              ? v.every((x) => typeof x !== 'object')
                ? v.map((x) => String(x).replace(/_/g, ' ')).join(', ')
                : `${v.length} ${v.length === 1 ? 'entry' : 'entries'}`
              : 'none'
            : typeof v === 'object'
              ? 'present'
              : String(v).replace(/_/g, ' ')
const title = (v: Record<string, unknown>) => {
  for (const k of ['name', 'title', 'label', 'id'])
    if (typeof v[k] === 'string' || typeof v[k] === 'number') return k === 'id' ? `Number ${v[k]}` : String(v[k])
  return ''
}
/** Something without a name of its own, by what it points to: member 3. */
const points = (v: Record<string, unknown>) => {
  for (const k in v) if (/Id$/.test(k) && typeof v[k] !== 'object') return `${split(k.slice(0, -2))} ${v[k]}`
  return ''
}
/** Two moments in time, or anything else that is another on every run. */
const chance = (a: unknown, b: unknown) =>
  (typeof a === 'number' && typeof b === 'number' && a > 1e11 && b > 1e11) ||
  (typeof a === 'string' && typeof b === 'string' && /^\d{4}-\d\d-\d\dT/.test(a) && /^\d{4}-\d\d-\d\dT/.test(b))

/** What two answers in JSON do not have in common, in words. What the statement speaks of is all that is told, when it names something. Nothing when they cannot be compared or hardly resemble each other. */
export function differences(before: string, after: string, about = '', most = 24): Differs[] {
  let a: unknown, b: unknown
  try {
    a = JSON.parse(before)
    b = JSON.parse(after)
  } catch {
    return []
  }
  const out: Differs[] = [],
    plain = (v: unknown) => v === null || typeof v !== 'object' || (Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object'))
  const walk = (x: unknown, y: unknown, of: string, what: string) => {
    if (out.length > most || JSON.stringify(x) === JSON.stringify(y) || chance(x, y)) return
    if (plain(x) || plain(y) || Array.isArray(x) !== Array.isArray(y)) {
      out.push({ of, what: split(what), was: say(x), now: say(y) })
      return
    }
    if (Array.isArray(x) && Array.isArray(y)) {
      const id = (v: unknown, i: number) => (v as { id?: unknown } | null)?.id ?? (points((v ?? {}) as Record<string, unknown>) || i),
        all = [...new Set([...x.map(id), ...y.map(id)])]
      for (const k of all) {
        const p = x.find((v, i) => id(v, i) === k),
          q = y.find((v, i) => id(v, i) === k),
          own = (q ?? p ?? {}) as Record<string, unknown>,
          name = title(own) || [of, points(own)].filter(Boolean).join(', ')
        if (p === undefined || q === undefined)
          out.push({ of: name, what: '', was: p === undefined ? 'missing' : 'there', now: q === undefined ? 'missing' : 'there' })
        else walk(p, q, name, what)
      }
      return
    }
    const p = x as Record<string, unknown>,
      q = y as Record<string, unknown>
    for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) walk(p[k], q[k], of, k)
  }
  walk(a, b, '', '')
  const meant = out.filter((d) => d.of && about.toLowerCase().includes(d.of.split(', ')[0]!.toLowerCase()))
  if (out.length > most) return []
  // A name that all of them share is said by the statement already.
  const told = meant.length ? meant : out,
    first = told[0]?.of.split(', ')[0]
  return meant.length && told.every((d) => d.of.split(', ')[0] === first)
    ? told.map((d) => ({ ...d, of: d.of.split(', ').slice(1).join(', ') }))
    : told
}
