/** A drawing of parts and what they work with, as an engineer draws it: rows on a grid, and lines that only run straight, in their own tracks between the rows. */
export type Pair = [number, number]
type Point = [number, number]
export interface Sheet {
  w: number
  h: number
  at: { x: number; y: number; w: number; h: number; row: number }[]
  /** `b` is what `a` works with. */ lines: { a: number; b: number; points: Point[] }[]
}
export interface Sizes {
  /** How many parts may stand beside each other. */ most: number
  /** The least and the most a part is wide. */ least: number
  wide: number
  high: number
  gap: number
  /** How high the part is that stands alone at the top. */ head?: number
}
const TRACK = 9,
  EDGE = 15,
  THIN = 12

/** Who comes before whom. Parts that use each other have to be put into some order: whoever uses more than it is used comes first. */
function order(n: number, ties: Pair[], first: number | null): number[] {
  const left = new Set(Array.from({ length: n }, (_, i) => i)),
    head: number[] = [],
    tail: number[] = []
  if (first !== null) {
    left.delete(first)
    head.push(first)
  }
  while (left.size) {
    const open = ties.filter(([a, b]) => left.has(a) && left.has(b)),
      out = (v: number) => open.filter(([a]) => a === v).length,
      into = (v: number) => open.filter(([, b]) => b === v).length,
      all = [...left],
      sink = all.find((v) => !out(v) && into(v))
    if (sink !== undefined) {
      tail.unshift(sink)
      left.delete(sink)
      continue
    }
    const next = all.reduce((x, v) => (out(v) - into(v) > out(x) - into(x) ? v : x))
    head.push(next)
    left.delete(next)
  }
  return [...head, ...tail]
}
/** Lines that another way already implies are left out, except those that have to be there. */
function bare(n: number, down: Pair[], keep: Set<string>): Pair[] {
  const to = Array.from({ length: n }, () => new Set<number>())
  for (const [a, b] of down) to[a]!.add(b)
  const reach = (v: number, seen = new Set<number>()) => {
    for (const w of to[v]!)
      if (!seen.has(w)) {
        seen.add(w)
        reach(w, seen)
      }
    return seen
  }
  const below = to.map((_, v) => reach(v))
  return down.filter(([a, b]) => keep.has(`${a} ${b}`) || ![...to[a]!].some((m) => m !== b && below[m]!.has(b)))
}

/** `first` stands alone in the first row. With `flow`, the order in which the parts take their turns, they fill the rows in that order. `keep` are pairs whose line must be drawn. The same input always gives the same drawing. */
export function schematic(
  n: number,
  ties: Pair[],
  keep: Pair[],
  width: number,
  size: Sizes,
  first: number | null = null,
  flow: number[] | null = null,
): Sheet {
  if (!n) return { w: width, h: 0, at: [], lines: [] }
  const seq = flow ? [...(first === null ? [] : [first]), ...flow] : order(n, [...ties, ...keep], first),
    rank = new Map(seq.map((v, i) => [v, i])),
    turned = ([a, b]: Pair): Pair => (rank.get(a)! < rank.get(b)! ? [a, b] : [b, a]),
    name = ([a, b]: Pair) => `${a} ${b}`
  const one = new Map([...ties, ...keep].filter(([a, b]) => a !== b).map((t) => [name(turned(t)), turned(t)])),
    must = new Set(keep.map((t) => name(turned(t)))),
    drawn = bare(n, [...one.values()], must),
    known = new Set(ties.map(name))
  // Rows: below everything that uses it, and never more in one than there is room for.
  const row = Array<number>(n).fill(0),
    full: number[] = []
  for (const v of seq) {
    let r = v === first ? 0 : first === null ? 0 : 1
    if (!flow) for (const [a, b] of drawn) if (b === v) r = Math.max(r, row[a]! + 1)
    while ((full[r] ?? 0) >= size.most) r++
    row[v] = r
    full[r] = (full[r] ?? 0) + 1
  }
  // A line that passes a row gets a place of its own in it, so that it never runs through a part.
  const rows: number[][] = Array.from({ length: Math.max(...row) + 1 }, () => []),
    of = [...row],
    chain = drawn.map(([a, b]) => {
      if (row[a] === row[b]) return [a, b]
      const c = [a]
      for (let r = row[a]! + 1; r < row[b]!; r++) {
        of.push(r)
        c.push(of.length - 1)
      }
      return [...c, b]
    })
  of.forEach((r, v) => rows[r]!.push(v))
  // Two parts beside each other are joined from below.
  const up = of.map(() => [] as number[]),
    down = of.map(() => [] as number[]),
    beside = of.map(() => [] as number[]),
    level = chain.filter((c) => of[c[0]!] === of[c[1]!])
  for (const [a, b] of level) {
    beside[a!]!.push(b!)
    beside[b!]!.push(a!)
  }
  for (const c of chain.filter((c) => !level.includes(c)))
    c.slice(1).forEach((b, i) => {
      down[c[i]!]!.push(b)
      up[b]!.push(c[i]!)
    })
  const place = of.map(() => 0),
    count = () => rows.forEach((r) => r.forEach((v, i) => (place[v] = i / Math.max(1, r.length - 1 || 1)))),
    mean = (vs: number[], or: number) => (vs.length ? vs.reduce((s, v) => s + place[v]!, 0) / vs.length : or),
    crossings = () => {
      let c = 0
      for (const r of rows.slice(0, -1)) {
        const ends = r.flatMap((v) => down[v]!.map((w) => [place[v]!, place[w]!] as const))
        for (let i = 0; i < ends.length; i++)
          for (let j = i + 1; j < ends.length; j++) if ((ends[i]![0] - ends[j]![0]) * (ends[i]![1] - ends[j]![1]) < 0) c++
      }
      return c
    }
  count()
  let best = rows.map((r) => [...r]),
    fewest = crossings()
  for (let k = 0; k < 16 && fewest; k++) {
    const go = k % 2 ? [...rows].reverse() : rows
    for (const r of go) {
      const near = new Map(r.map((v) => [v, mean((k % 2 ? down : up)[v]!, place[v]!)]))
      r.sort((a, b) => near.get(a)! - near.get(b)! || a - b)
      r.forEach((v, i) => (place[v] = i / Math.max(1, r.length - 1 || 1)))
    }
    const c = crossings()
    if (c < fewest) {
      fewest = c
      best = rows.map((r) => [...r])
    }
  }
  // A line may pass closer to a part than another part may stand.
  const real = (v: number) => v < n,
    between = (a: number, b: number) => (real(a) && real(b) ? size.gap : Math.min(size.gap, 11)),
    gaps = (r: number[]) => r.slice(1).reduce((s, v, i) => s + between(r[i]!, v), 0),
    needs = (block: number) => Math.max(...best.map((r) => r.reduce((s, v) => s + (real(v) ? block : THIN), 0) + gaps(r)))
  const most = Math.max(...best.map((r) => r.filter(real).length)),
    thin = Math.max(...best.map((r) => (r.filter(real).length === most ? r.filter((v) => !real(v)).length : 0))),
    block = Math.max(size.least, Math.min(size.wide, Math.floor((width - thin * (THIN + size.gap) - size.gap * (most - 1)) / most))),
    w = Math.max(width, needs(block)),
    half = (v: number) => (real(v) ? block : THIN) / 2
  // Everything moves towards what it is tied to, as far as its neighbours let it.
  const x = of.map(() => w / 2)
  for (const r of best) {
    const long = r.reduce((s, v) => s + half(v) * 2, 0) + gaps(r)
    let l = (w - long) / 2
    r.forEach((v, i) => {
      x[v] = l + half(v)
      l += half(v) * 2 + (i < r.length - 1 ? between(v, r[i + 1]!) : 0)
    })
  }
  // Parts that come in an order stand in columns.
  const column = new Map<number, number>()
  if (flow)
    for (const r of best) {
      const own = r.filter(real),
        whole = most * block + (most - 1) * size.gap
      own.forEach((v, i) => column.set(v, (w - whole) / 2 + (own.length === 1 ? (most - 1) / 2 : i) * (block + size.gap) + block / 2))
    }
  for (let k = 0; k < 24; k++)
    for (const r of k % 2 ? [...best].reverse() : best) {
      const wish = r.map((v) => {
          const near = [...up[v]!, ...down[v]!]
          return column.get(v) ?? (near.length ? near.reduce((s, u) => s + x[u]!, 0) / near.length : x[v]!)
        }),
        apart = (i: number) => half(r[i]!) + half(r[i + 1]!) + between(r[i]!, r[i + 1]!),
        a = [...wish],
        b = [...wish]
      let lead = half(r[0]!)
      a.forEach((_, i) => {
        a[i] = lead = Math.max(wish[i]!, i ? lead + apart(i - 1) : lead)
      })
      let tail = w - half(r.at(-1)!)
      for (let i = r.length - 1; i >= 0; i--) b[i] = tail = Math.min(wish[i]!, i < r.length - 1 ? tail - apart(i) : tail)
      const mid = a.map((v, i) => (v + b[i]!) / 2)
      // The middle of two orders that both keep their distance keeps it too; only the edges have to be looked after.
      let l = half(r[0]!)
      mid.forEach((_, i) => {
        mid[i] = l = Math.max(mid[i]!, i ? l + apart(i - 1) : l)
      })
      let e = w - half(r.at(-1)!)
      for (let i = r.length - 1; i >= 0; i--) mid[i] = e = Math.min(mid[i]!, i < r.length - 1 ? e - apart(i) : e)
      r.forEach((v, i) => (x[v] = mid[i]!))
    }
  const off = (w - Math.max(...x.map((c, v) => c + half(v))) - Math.min(...x.map((c, v) => c - half(v)))) / 2
  x.forEach((c, v) => (x[v] = c + off))
  // Pins: every line has its own on the edge of a part, in the order in which the lines leave.
  const pin = new Map<string, number>(),
    pins = (v: number, others: number[], side: 'u' | 'd') => {
      const sorted = [...others].sort((a, b) => x[a]! - x[b]! || a - b),
        step = Math.min(18, (block - 28) / Math.max(1, sorted.length - 1))
      sorted.forEach((o, i) => pin.set(`${side}${v} ${o}`, real(v) ? x[v]! + (i - (sorted.length - 1) / 2) * step : x[v]!))
    }
  of.forEach((_, v) => {
    pins(v, up[v]!, 'u')
    pins(v, [...down[v]!, ...beside[v]!], 'd')
  })
  // A pin that nearly faces its other end moves over, and the line runs straight.
  const single = (v: number, side: 'u' | 'd') => !real(v) || (side === 'u' ? up[v]! : [...down[v]!, ...beside[v]!]).length === 1
  const legs = best.map((r, k) => [
    ...r.flatMap((v) =>
      down[v]!.map((o) => {
        let from = pin.get(`d${v} ${o}`)!,
          to = pin.get(`u${o} ${v}`)!
        if (real(v) && single(v, 'd') && Math.abs(from - to) < half(v) - 16) from = to
        else if (real(o) && single(o, 'u') && Math.abs(from - to) < half(o) - 16) to = from
        return { v, o, from, to, track: 0 }
      }),
    ),
    ...level
      .filter(([a]) => of[a!] === k)
      .map(([a, b]) => ({ v: a!, o: b!, from: pin.get(`d${a} ${b}`)!, to: pin.get(`d${b} ${a}`)!, track: 0 })),
  ])
  const y: number[] = [],
    tops: number[] = [],
    tall: number[] = []
  let deep = 0
  best.forEach((_, r) => {
    tops[r] = deep
    const here = legs[r] ?? [],
      bent = here
        .filter((l) => Math.abs(l.from - l.to) > 1)
        .sort((a, b) => Math.abs(a.from - a.to) - Math.abs(b.from - b.to) || a.from - b.from),
      tracks: { a: number; b: number }[][] = []
    for (const l of bent) {
      const a = Math.min(l.from, l.to) - 6,
        b = Math.max(l.from, l.to) + 6
      let t = tracks.findIndex((own) => own.every((o) => b < o.a || a > o.b))
      if (t < 0) t = tracks.push([]) - 1
      tracks[t]!.push({ a, b })
      l.track = t
    }
    tall[r] = !r && first !== null ? (size.head ?? size.high) : size.high
    y[r] = deep + tall[r]! + EDGE
    deep += tall[r]! + (here.length || r < best.length - 1 ? EDGE * 2 + Math.max(0, tracks.length - 1) * TRACK : 0)
  })
  const leg = new Map(legs.flatMap((ls, r) => ls.map((l) => [`${l.v} ${l.o}`, { ...l, r }] as const)))
  const round = (v: number) => Math.round(v * 2) / 2
  return {
    w,
    h: deep,
    at: Array.from({ length: n }, (_, v) => ({
      x: round(x[v]! - block / 2),
      y: tops[row[v]!]!,
      w: block,
      h: tall[row[v]!]!,
      row: row[v]!,
    })),
    lines: drawn.map(([a, b], i) => {
      const points: Point[] = []
      chain[i]!.slice(1).forEach((o, k) => {
        const l = leg.get(`${chain[i]![k]!} ${o}`)!,
          mid = y[l.r]! + l.track * TRACK
        const foot = tops[l.r]! + tall[l.r]!
        points.push(
          [round(l.from), foot],
          [round(l.from), mid],
          [round(l.to), mid],
          [round(l.to), of[l.v] === of[l.o] ? foot : tops[l.r + 1]!],
        )
      })
      const clean = points.filter((p, k) => {
        const l = points[k - 1],
          m = points[k + 1]
        return !l || !m || !((l[0] === p[0] && p[0] === m[0]) || (l[1] === p[1] && p[1] === m[1]))
      })
      const flip = !known.has(`${a} ${b}`) && known.has(`${b} ${a}`)
      return flip ? { a: b, b: a, points: clean.reverse() } : { a, b, points: clean }
    }),
  }
}
/** Straight lines with small round corners. */
export function trace(points: Point[], r = 5): string {
  return points
    .map(([x, y], i) => {
      const l = points[i - 1],
        m = points[i + 1]
      if (!l) return `M${x} ${y}`
      if (!m) return `L${x} ${y}`
      const back = Math.min(r, Math.hypot(x - l[0], y - l[1]) / 2),
        on = Math.min(r, Math.hypot(m[0] - x, m[1] - y) / 2),
        s = Math.min(back, on)
      return `L${x - Math.sign(x - l[0]) * s} ${y - Math.sign(y - l[1]) * s}Q${x} ${y} ${x + Math.sign(m[0] - x) * s} ${y + Math.sign(m[1] - y) * s}`
    })
    .join('')
}
