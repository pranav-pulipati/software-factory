import type { OverTime, ReleaseData } from '../kernel/types.ts'
import { history } from './history.ts'
import { countsOf, type Deps } from './views.ts'

/** Breaks shorter than this belong to the work around them. */
const PAUSE = 4 * 60_000
/** Work with its breaks left out: when somebody was at it, one piece after another. */
export function pieces(spans: { started: number; ended: number | null }[], now: number): [number, number][] {
  const out: [number, number][] = []
  for (const s of [...spans].sort((a, b) => a.started - b.started)) {
    const end = s.ended ?? now,
      last = out.at(-1)
    if (last && s.started - last[1] < PAUSE) last[1] = Math.max(last[1], end)
    else out.push([s.started, end])
  }
  return out
}
const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
/** All products beside each other in time: when they were worked on, what went out, and what every day brought. Counted from what is on record. */
export function overTime(d: Deps): OverTime {
  const { store: s } = d,
    now = Date.now(),
    days = new Map<number, OverTime['days'][number]>()
  const on = (t: number) => {
    const k = day(t)
    let x = days.get(k)
    if (!x) days.set(k, (x = { at: k, versions: 0, promises: 0, costUsd: 0, seconds: 0, back: 0 }))
    return x
  }
  const products = s
    .projects()
    .filter((p) => !p.archived)
    .map((p): OverTime['products'][number] => {
      const all = s.all('SELECT started, ended, status, cost c FROM sessions WHERE project=? ORDER BY started', p.id) as {
          started: number
          ended: number | null
          status: string
          c: number
        }[],
        known = all.filter((x) => x.ended !== null || x.status === 'running')
      const work = pieces(known, now),
        past = history(d, p.id),
        n = countsOf(d, p.id)
      let seconds = 0
      for (const x of all) on(x.started).costUsd += x.c
      // Work that goes past midnight belongs to both days.
      for (const [a, b] of work)
        for (let t = a; t < b;) {
          const end = Math.min(b, new Date(day(t)).setDate(new Date(day(t)).getDate() + 1))
          on(t).seconds += (end - t) / 1000
          seconds += (end - t) / 1000
          t = end
        }
      for (const r of s.nodes<ReleaseData>(p.id, 'release')) on(r.created).versions++
      for (const e of s.all("SELECT min(ts) t FROM evidence WHERE project=? AND kind='claim' AND pass=1 GROUP BY subject", p.id))
        on(Number(e.t)).promises++
      const back = s
        .all("SELECT min(ts) t FROM evidence WHERE project=? AND kind='attempt' AND pass=0 GROUP BY commit_id", p.id)
        .map((e) => Number(e.t))
      for (const t of back) on(t).back++
      return {
        id: p.id,
        name: p.name,
        work,
        versions: past.map((v) => ({ version: v.version, at: v.at, what: v.what, promises: v.promises })).reverse(),
        back,
        holds: n.proven,
        of: n.proven + n.stale + n.refuted + n.unproven,
        costUsd: all.reduce((x, y) => x + y.c, 0),
        seconds: Math.round(seconds),
      }
    })
    .filter((p) => p.work.length)
    .sort((a, b) => b.work.at(-1)![1] - a.work.at(-1)![1])
  return {
    products,
    days: [...days.values()].sort((a, b) => b.at - a.at).map((x) => ({ ...x, seconds: Math.round(x.seconds) })),
    from: Math.min(now, ...products.map((p) => p.work[0]![0])),
    until: now,
  }
}
