/** Who worked when, one lane for each agent: what asked for whom, what came after what, and where everybody is now. */
export interface Worked {
  id: string
  role: string
  parent: string | null
  started: number
  ended: number | null
  /** How long such work mostly takes, in ms. */ usual?: number | null
}
export interface Lanes {
  lanes: { role: string; ids: string[] }[]
  bars: {
    i: number
    lane: number
    x: number
    w: number
    /** What is mostly still to come. */ ahead: number
    /** Free room behind it, up to the next one in its lane. */ free: number
  }[]
  /** From a bar to the one it led to: `down` when the first asked for the second and goes on meanwhile. */ links: {
    from: number
    to: number
    down: boolean
  }[]
  now: number | null
  marks: { x: number; ms: number }[]
  breaks: { x: number; ms: number }[]
}
const STEPS = [5, 10, 20, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400].map((s) => s * 1000),
  LEAST = 9

export function lanes(all: Worked[], width: number, now: number): Lanes {
  const by = all
    .map((a, i) => ({ a, i, from: a.started, to: Math.max(a.ended ?? now, a.started + 1000) }))
    .sort((p, q) => p.from - q.from || p.i - q.i)
  // The same kind of agent keeps its lane, unless two of them work at once.
  const rows: { role: string; ids: string[]; until: number }[] = [],
    lane = new Map<number, number>()
  for (const { a, i, from, to } of by) {
    let n = rows.findIndex((r) => r.role === a.role && r.until <= from + 500)
    if (n < 0) n = rows.push({ role: a.role, ids: [], until: 0 }) - 1
    rows[n]!.ids.push(a.id)
    rows[n]!.until = to
    lane.set(i, n)
  }
  // Time in which nobody worked is drawn short.
  const spans: { from: number; to: number }[] = []
  for (const { from, to } of by) {
    const l = spans.at(-1)
    if (l && from <= l.to) l.to = Math.max(l.to, to)
    else spans.push({ from, to })
  }
  const live = by.some((b) => b.a.ended === null),
    busy = spans.reduce((n, s) => n + s.to - s.from, 0),
    rest = busy * 0.03,
    ahead = (b: (typeof by)[number]) => (b.a.ended === null && b.a.usual ? Math.max(0, b.a.usual - (now - b.a.started)) : 0),
    // What is to come never takes more than a third of the room, and there is always some.
    more = live ? Math.min(busy * 0.5, Math.max(busy * 0.12, ...by.map(ahead))) : 0,
    whole = busy + rest * Math.max(0, spans.length - 1) + more
  const at = (t: number) => {
    let n = 0
    for (const s of spans) {
      if (t <= s.to) return ((n + Math.max(0, t - s.from)) / whole) * width
      n += s.to - s.from + rest
    }
    return ((n - rest + (live ? Math.min(more, t - spans.at(-1)!.to) : 0)) / whole) * width
  }
  const bars = by.map((b) => {
    const x = Math.min(at(b.from), width - LEAST),
      w = Math.max(LEAST, Math.min(at(b.to), width) - x)
    return {
      i: b.i,
      lane: lane.get(b.i)!,
      x,
      w,
      ahead: Math.max(0, Math.min(width, at(now + ahead(b))) - x - w) * (ahead(b) ? 1 : 0),
      free: 0,
    }
  })
  for (const b of bars) {
    const next = Math.min(width, ...bars.filter((o) => o !== b && o.lane === b.lane && o.x >= b.x + 1).map((o) => o.x))
    b.free = Math.max(0, next - b.x - b.w - b.ahead)
  }
  const place = new Map(all.map((a, i) => [a.id, i])),
    links = by.flatMap(({ a, i, from }) => {
      const p = a.parent ? place.get(a.parent) : undefined
      if (p !== undefined) return [{ from: p, to: i, down: true }]
      const before = by
        .filter((o) => o.i !== i && o.a.ended !== null && o.to <= from + 1500 && !(o.a.parent && place.has(o.a.parent)))
        .sort((x, y) => y.to - x.to)[0]
      return before ? [{ from: before.i, to: i, down: false }] : []
    })
  const step = STEPS.find((ms) => (ms / whole) * width >= 76) ?? STEPS.at(-1)!,
    breaks = spans
      .slice(1)
      .map((s, k) => ({ x: at(s.from), ms: s.from - spans[k]!.to }))
      .filter((b) => b.ms >= 300_000),
    marks: { x: number; ms: number }[] = []
  // The marks count the time in which somebody worked.
  for (let n = 1, done = 0, k = 0; k < spans.length && n * step < busy;) {
    const long = spans[k]!.to - spans[k]!.from
    if (n * step > done + long) {
      done += long
      k++
      continue
    }
    marks.push({ x: at(spans[k]!.from + n * step - done), ms: n * step })
    n++
  }
  return {
    lanes: rows.map(({ role, ids }) => ({ role, ids })),
    bars,
    links: links.filter((l) => lane.get(l.from) !== lane.get(l.to)),
    now: live ? at(now) : null,
    marks: marks.filter(
      (m) => m.x < width - 44 && !(live && at(now) - m.x > -8 && at(now) - m.x < 44) && !breaks.some((b) => Math.abs(b.x - m.x) < 90),
    ),
    breaks,
  }
}
