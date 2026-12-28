import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import type { OverTime } from '../../../src/kernel/types.ts'
import { useStore } from '../store.ts'
import { href } from '../router.ts'
import { money, plural } from '../format.ts'
import { Loading, Problem, useLoad } from '../ui.tsx'
import { Top } from '../Top.tsx'
import { useWide } from '../room.tsx'

const HOUR = 3600e3,
  RANGES: [string, number][] = [
    ['24 hours', 24],
    ['7 days', 168],
    ['Everything', 0],
  ]
const long = (s: number) =>
  s < 90
    ? `${Math.round(s)}\u00a0s`
    : s < 3600
      ? `${Math.round(s / 60)}\u00a0min`
      : `${Math.floor(s / 3600)}\u00a0h${s % 3600 > 59 ? ` ${Math.round((s % 3600) / 60)}\u00a0min` : ''}`
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
  weekday = (t: number, w: 'short' | 'long' = 'short') =>
    new Date(t).toLocaleDateString([], { weekday: w, day: 'numeric', month: w === 'long' ? 'long' : 'short' })
/** Hours in which nobody worked are folded, or the nights would be all there is to see. */
const QUIET = 40 * 60_000,
  FOLD = 9 * 60_000
interface Stretch {
  from: number
  until: number
  at: number
}
function scale(t: OverTime, from: number) {
  const seen = t.products
      .flatMap((p) => [
        ...p.work.filter(([, b]) => b > from).map(([a, b]) => [Math.max(a, from), b] as const),
        ...[...p.versions.map((v) => v.at), ...p.back].filter((a) => a > from).map((a) => [a, a] as const),
      ])
      .sort((a, b) => a[0] - b[0]),
    out: Stretch[] = []
  for (const [a, b] of seen) {
    const l = out.at(-1)
    if (l && a - l.until < QUIET) l.until = Math.max(l.until, b)
    else out.push({ from: a, until: b, at: 0 })
  }
  let sum = FOLD / 2
  for (const x of out) {
    x.at = sum
    sum += x.until - x.from + FOLD
  }
  const all = Math.max(1, sum - FOLD / 2)
  return {
    stretches: out.map((x) => ({ ...x, x: (x.at / all) * 100, w: ((x.until - x.from) / all) * 100 })),
    x: (t0: number) => {
      const s = out.findLast((q) => q.from <= t0) ?? out[0]
      return s ? ((s.at + Math.min(t0, s.until) - s.from) / all) * 100 : 0
    },
  }
}
/** Versions that came out soon after each other stand side by side: the numbers stay readable, and pointing at one says when it was. */
function apart(all: OverTime['products'][number]['versions'], x: (t: number) => number, gap: number) {
  let last = -9
  return all.map((v) => ({ v, left: (last = Math.max(x(v.at), last + gap)) }))
}
type Near = { x: number; row: number; title: string; says: string } | null

/** Every product as a lane in time: when it was worked on, what went out, and what did not get through. */
function Lanes({ t, hours }: { t: OverTime; hours: number }) {
  const from = Math.max(t.from, hours ? t.until - hours * HOUR : 0),
    { stretches, x } = useMemo(() => scale(t, from), [t, from]),
    [near, setNear] = useState<Near>(null),
    wide = useWide()
  const labels: { q: (typeof stretches)[number]; day: boolean }[] = []
  for (const q of stretches) {
    const day = !labels.length || weekday(labels.at(-1)!.q.from) !== weekday(q.from)
    if (day && labels.length && !labels.at(-1)!.day && q.x - labels.at(-1)!.q.x <= 11) labels.pop()
    const last = labels.at(-1)
    if (q.x < 91 && (!last || q.x - last.q.x > 11)) labels.push({ q, day })
  }
  return (
    <div className="t-lanes" role="list" onMouseLeave={() => setNear(null)}>
      <div className="t-lane t-axis" aria-hidden="true">
        <span />
        <div className="t-track">
          {labels.map(({ q, day }) => (
            <i key={q.from} className={day ? undefined : 'small'} style={{ left: `${q.x}%` }}>
              {day && <b>{weekday(q.from)}</b>}
              {clock(q.from)}
            </i>
          ))}
        </div>
        <b>Requirements met</b>
        <b>Worked</b>
        <b>Cost</b>
      </div>
      {t.products.map((p, row) => (
        <div className="t-lane" role="listitem" key={p.id}>
          <a href={href(p.id, 'operate')}>{p.name}</a>
          <div className="t-track">
            {stretches.map((q) => (
              <i key={q.from} className="t-line" style={{ left: `${q.x}%`, width: `${q.w}%` }} aria-hidden="true" />
            ))}
            {p.work
              .filter(([, b]) => b > from)
              .map(([a, b]) => (
                <span
                  key={a}
                  className="t-work"
                  style={{ left: `${Math.max(0, x(a))}%`, width: `${x(b) - Math.max(0, x(a))}%` }}
                  onMouseEnter={() =>
                    setNear({
                      x: x((Math.max(a, from) + b) / 2),
                      row,
                      title: `Worked for ${long((b - a) / 1000)}`,
                      says: `${weekday(a)}, ${clock(a)} to ${clock(b)}`,
                    })
                  }
                />
              ))}
            {p.back
              .filter((a) => a > from)
              .map((a) => (
                <span
                  key={a}
                  className="t-back"
                  style={{ left: `${x(a)}%` }}
                  onMouseEnter={() =>
                    setNear({ x: x(a), row, title: 'Did not get through', says: `${weekday(a)}, ${clock(a)}. It was put right first.` })
                  }
                />
              ))}
            {apart(
              p.versions.filter((v) => v.at > from),
              x,
              wide ? 4.6 : 9.4,
            ).map(({ v, left }) => {
              const about = {
                x: x(v.at),
                row,
                title: v.what ?? 'The first version',
                says: `Version ${v.version} with ${plural(v.promises, 'requirement')}, ${weekday(v.at)}, ${clock(v.at)}`,
              }
              return (
                <a
                  key={v.version}
                  className="t-version"
                  style={{ left: `${left}%` }}
                  href={href(p.id, 'operate')}
                  aria-label={`${about.title}. ${about.says}`}
                  onMouseEnter={() => setNear(about)}
                  onFocus={() => setNear(about)}
                  onBlur={() => setNear(null)}
                >
                  {v.version}
                </a>
              )
            })}
            {near?.row === row && (
              <div className="t-near glass" role="status" style={{ '--x': `${Math.min(86, Math.max(14, near.x))}%` } as CSSProperties}>
                <b>{near.title}</b>
                <span>{near.says}</span>
              </div>
            )}
          </div>
          <span className="t-figure">
            <b>{p.holds}</b>
            {p.holds < p.of && <small> of {p.of}</small>}
            <em>met</em>
          </span>
          <span className="t-figure">{long(p.seconds)}</span>
          <span className="t-figure">{money(p.costUsd)}</span>
        </div>
      ))}
    </div>
  )
}
/** What all products together brought, took and cost, over time. */
export function Time({ find, near }: { find: () => void; near: (project: string | null) => void }) {
  const { state } = useStore(),
    { data, error, reload } = useLoad<OverTime>('/time', state?.projects.length ?? 0),
    [hours, setHours] = useState(0)
  useEffect(() => near(null), [])
  const sum = (f: (p: OverTime['products'][number]) => number) => (data?.products ?? []).reduce((n, p) => n + f(p), 0),
    held = sum((p) => p.holds),
    of = sum((p) => p.of),
    most = Math.max(0.01, ...(data?.days ?? []).map((d) => d.costUsd)),
    kept = Math.max(1, ...(data?.days ?? []).map((d) => d.promises))
  const halted = (state?.projects ?? []).filter((c) => c.attention.some((a) => a.kind === 'failed' || a.kind === 'incident'))
  const known = RANGES.filter(([, h], i) => i === RANGES.length - 1 || (data && data.until - data.from > h * HOUR))
  return (
    <main id="main" tabIndex={-1} className="how time">
      <Top at="time" find={find} />
      {error && !data && <Problem error={error} retry={reload} />}
      {!data && !error && <Loading label="Counting" />}
      {data && !data.products.length && (
        <div className="how-head">
          <h1>Nothing has happened yet</h1>
          <p>Once a product is being made, its work, its versions and what it cost are shown here.</p>
        </div>
      )}
      {data && data.products.length > 0 && (
        <>
          <div className="how-head">
            <h1>
              {held === of ? `All ${held} requirements met` : `${held} of ${of} requirements met`}
              {halted.length > 0 && `, ${plural(halted.length, 'piece')} of work stopped`}
            </h1>
            <p>
              {plural(
                sum((p) => p.versions.length),
                'version',
              )}{' '}
              of {plural(data.products.length, 'product')} since {weekday(data.from, 'long')}, for {money(sum((p) => p.costUsd))} of model
              use and {long(sum((p) => p.seconds))} of work.{' '}
              {sum((p) => p.back.length) > 0 &&
                `${plural(
                  sum((p) => p.back.length),
                  'time',
                )} the tests turned work back before it could go out.`}
            </p>
          </div>
          <div className="time-bar">
            <p className="t-legend">
              <span>
                <i className="t-work" />
                Agents at work
              </span>
              <span>
                <i className="t-version">1</i>Version released
              </span>
              <span>
                <i className="t-back" />
                Turned back
              </span>
              <span className="muted">Hours without work are folded</span>
            </p>
            {known.length > 1 && (
              <div className="segmented" role="group" aria-label="How far back">
                {known.map(([name, h]) => (
                  <button key={name} aria-pressed={h === hours} onClick={() => setHours(h)}>
                    {name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <Lanes t={data} hours={hours} />
          <details className="by-day" open>
            <summary>Day by day</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col">Versions</th>
                  <th scope="col">Requirements met for the first time</th>
                  <th scope="col">Turned back</th>
                  <th scope="col">Worked</th>
                  <th scope="col">Cost</th>
                </tr>
              </thead>
              <tbody>
                {data.days.map((d) => (
                  <tr key={d.at}>
                    <th scope="row">{weekday(d.at, 'long')}</th>
                    <td>{d.versions || <span className="muted">None</span>}</td>
                    <td>
                      <span className="t-bar" style={{ '--w': d.promises / kept } as CSSProperties} />
                      {d.promises}
                    </td>
                    <td>{d.back || <span className="muted">None</span>}</td>
                    <td>{long(d.seconds)}</td>
                    <td>
                      <span className="t-bar" style={{ '--w': d.costUsd / most } as CSSProperties} />
                      {money(d.costUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </main>
  )
}
