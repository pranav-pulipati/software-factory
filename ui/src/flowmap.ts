import type { Flow, FlowLine, FlowRow } from '../../src/kernel/types.ts'
import { WORK } from './trades.ts'

/** Where everything stands on the map of a product: the newest at the top, one lane for each piece of work, the product itself on the left. */
export type Place =
  | { kind: 'wait'; y: number; high: number; index: number }
  | { kind: 'now'; y: number; high: number }
  | { kind: 'day'; y: number; high: number; at: number }
  | { kind: 'row'; y: number; high: number; row: FlowRow; index: number }
export interface Strand {
  line: FlowLine
  lane: number
  d: string
  /** From where it leaves the product to where it comes back to it. */ from: number
  to: number
  /** What was being done on the way, for the colour of each stretch. */ stops: { y: number; tone: string }[]
  /** The rows on it, the oldest first. */ rows: number[]
}
export interface FlowMap {
  places: Place[]
  strands: Strand[]
  high: number
  now: number
  lanes: number
}
export const LANE = 26,
  MAIN = 17
const WAIT = 58,
  NOW = 54,
  DAY = 38,
  ROW = 50,
  /** How far down in a row its sign stands. */ MID = 23
export const laneX = (n: number) => MAIN + n * LANE
export const toneOf = (r: FlowRow) =>
  r.kind === 'back' ? 'back' : r.kind === 'released' ? 'out' : r.who.kind === 'agent' && r.who.role ? WORK[r.who.role] : 'you'

export function flowmap(f: Flow): FlowMap {
  const places: Place[] = []
  let y = 0,
    day = ''
  const put = <T extends Omit<Place, 'y'>>(p: T) => {
    places.push({ ...p, y: y + (p.kind === 'day' ? 0 : MID) } as unknown as Place)
    y += p.high
  }
  f.waiting.forEach((_, index) => put({ kind: 'wait', high: WAIT, index }))
  put({ kind: 'now', high: NOW })
  const now = places.at(-1)!.y
  f.rows.forEach((row, index) => {
    const d = new Date(row.at).toDateString()
    if (d !== day) put({ kind: 'day', high: DAY, at: row.at })
    day = d
    put({ kind: 'row', high: ROW, row, index })
  })
  const high = y,
    rowY = new Map(places.flatMap((p) => (p.kind === 'row' ? [[p.index, p.y] as const] : [])))
  // A lane is used again once the work on it is over.
  const busy: { lane: number; until: number }[] = [],
    strands: Strand[] = []
  for (const line of [...f.lines].sort((a, b) => a.from - b.from)) {
    let lane = 1
    while (busy.some((b) => b.lane === lane && b.until > line.from)) lane++
    busy.push({ lane, until: line.to ?? Infinity })
    const rows = f.rows
        .map((r, i) => ({ r, i }))
        .filter((x) => x.r.line === line.id)
        .reverse(),
      asked = rows.find((x) => x.r.kind === 'asked'),
      out = rows.findLast((x) => x.r.kind === 'released'),
      last = rows.at(-1),
      from = asked ? rowY.get(asked.i)! : high,
      to = line.to === null ? now : out ? rowY.get(out.i)! : last ? rowY.get(last.i)! : high,
      x = laneX(lane),
      r = Math.min(13, (x - MAIN) / 2)
    if (!rows.length && line.to !== null) continue
    // It leaves the product a little under the wish and comes back a little under the release.
    const start = asked ? `M${MAIN} ${from + 25}q0 ${-r} ${r} ${-r}H${x - r}q${r} 0 ${r} ${-r}` : `M${x} ${high}`,
      end = out ? `V${to + 25}q0 ${-r} ${-r} ${-r}H${MAIN + r}q${-r} 0 ${-r} ${-r}` : `V${to}`
    strands.push({
      line,
      lane,
      d: start + end,
      from: asked ? from + 25 : high,
      to: out ? to + 25 - 2 * r : to,
      stops: rows.map((v) => ({ y: rowY.get(v.i)!, tone: toneOf(v.r) })),
      rows: rows.map((v) => v.i),
    })
  }
  return { places, strands, high, now, lanes: Math.max(1, ...strands.map((s) => s.lane)) }
}

/** When each row of a piece of work is reached while it is played again: every step is seen, a long one a little longer. From 0 to 1. */
export function beats(rows: FlowRow[]): number[] {
  const gaps = rows.map((r, i) => (i ? 1 + Math.min(1, Math.log10(1 + (r.at - rows[i - 1]!.at) / 60_000) / 2) : 0)),
    whole = gaps.reduce((s, g) => s + g, 0) || 1
  let at = 0
  return gaps.map((g) => (at += g) / whole)
}
