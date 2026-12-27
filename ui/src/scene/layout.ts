/** Where everything stands in the picture: rows of parts on steps, from the way in at the top and back down to what all rests on at the front. */
export type Pair = [number, number]
export interface Stand {
  x: number
  y: number
  z: number
  row: number
}
export interface Plan {
  at: Stand[]
  /** Each step of the stairs, as wide as what stands on it. */ rows: { y: number; z: number; w: number }[]
  /** Where the screen stands, behind the first row. */ screen: Stand
  wide: number
}
export const PART = { w: 3.7, d: 2.35, h: 0.34 },
  GAP = 0.75,
  PITCH = 3.95,
  RISE = 1.15
/** How high the longest file stands. */
export const TALL = 1.5

/** `layer`: 0 is where things come in. The same input always gives the same places. */
export function stairs(layer: number[], ties: Pair[], most: number): Plan {
  const rows: number[][] = []
  for (const l of [...new Set(layer)].sort((a, b) => a - b)) {
    const own = layer.flatMap((x, i) => (x === l ? [i] : [])),
      n = Math.ceil(own.length / most)
    // A row that is too long is shared out evenly, so that nobody is left over at the end.
    for (let k = 0; k < n; k++) rows.push(own.slice(Math.round((k * own.length) / n), Math.round(((k + 1) * own.length) / n)))
  }
  const x = layer.map(() => 0),
    put = (r: number[]) => r.forEach((v, i) => (x[v] = (i - (r.length - 1) / 2) * (PART.w + GAP)))
  rows.forEach(put)
  // Everyone moves over to those of the row before that they work with.
  rows.slice(1).forEach((r, k) => {
    const above = new Set(rows[k]!),
      near = new Map(
        r.map((v) => {
          const own = ties.flatMap(([a, b]) => (a === v && above.has(b) ? [x[b]!] : b === v && above.has(a) ? [x[a]!] : []))
          return [v, own.length ? own.reduce((s, n) => s + n, 0) / own.length : x[v]!]
        }),
      )
    r.sort((a, b) => near.get(a)! - near.get(b)! || a - b)
    put(r)
  })
  const y = (k: number) => (rows.length - 1 - k) * RISE,
    z = (k: number) => (k - (rows.length - 1) / 2) * PITCH,
    widest = Math.max(1, ...rows.map((r) => r.length)),
    wide = widest * (PART.w + GAP) + GAP,
    of = new Map(rows.flatMap((r, k) => r.map((v) => [v, k] as const)))
  return {
    at: layer.map((_, v) => ({ x: x[v]!, y: y(of.get(v)!), z: z(of.get(v)!), row: of.get(v)! })),
    rows: rows.map((_, k) => ({ y: y(k), z: z(k), w: wide })),
    screen: { x: 0, y: y(0), z: z(0) - PITCH * 0.86, row: -1 },
    wide,
  }
}
/** A part's files as towers on a grid: the longest at the back, each as high as it is long. */
export function towers(files: number[], longest: number): { x: number; z: number; h: number; side: number }[] {
  const some = files.slice(0, 60),
    w = PART.w - 0.5,
    d = PART.d - 0.5,
    cols = Math.max(1, Math.min(some.length, Math.ceil(Math.sqrt((some.length * w) / d)))),
    lines = Math.ceil(some.length / cols),
    cell = Math.min(w / cols, d / lines, 0.92)
  return some.map((n, i) => {
    const r = Math.floor(i / cols),
      here = Math.min(cols, some.length - r * cols)
    return {
      x: ((i % cols) - (here - 1) / 2) * cell,
      z: (r - (lines - 1) / 2) * cell,
      h: Math.max(0.05, (n / Math.max(1, longest)) * TALL),
      side: cell * 0.74,
    }
  })
}
