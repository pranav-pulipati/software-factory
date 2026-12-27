import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Flow, FlowLine, FlowRow, FlowWho, ProjectView } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { refresh } from '../store.ts'
import { href } from '../router.ts'
import { ROLE, plural } from '../format.ts'
import { Empty, Loading, Problem, useLoad } from '../ui.tsx'
import { Sign, WORK } from '../marks.tsx'
import { Answers } from './Decide.tsx'

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
  day = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
const KIND: Record<FlowRow['kind'], string> = {
  asked: 'Asked for',
  worked: '',
  back: 'Sent back',
  released: 'Released',
  committed: 'Committed',
}
const WIDTH = 22,
  NOW = 'now'
/** People have their initials, agents the sign of their trade. */
function Face({ who }: { who: FlowWho }) {
  if (who.kind === 'agent') return <Sign of={who.role!} />
  if (who.kind === 'person')
    return (
      <span className="face" aria-hidden="true">
        {(who.name.match(/(?<!\p{L})\p{L}/gu) ?? [...who.name]).slice(0, 2).join('').toUpperCase()}
      </span>
    )
  return <Sign of={who.kind === 'you' ? 'you' : 'factory'} />
}
const named = (w: FlowWho) => (w.kind === 'agent' ? ROLE[w.role!] : w.name)
/** Each piece of work keeps one lane from its beginning to its end, and a lane is used again once it is free. */
function lanes(f: Flow): Map<string, number> {
  const at = new Map<string, number>(),
    busy: { lane: number; until: number }[] = []
  for (const l of [...f.lines].sort((a, b) => a.from - b.from)) {
    let n = 1
    while (busy.some((b) => b.lane === n && b.until > l.from)) n++
    at.set(l.id, n)
    busy.push({ lane: n, until: l.to ?? Infinity })
  }
  return at
}
const tone = (l: FlowLine) =>
  l.state === 'waiting' ? 'you' : l.state === 'stopped' ? 'bad' : l.state === 'done' ? 'past' : l.now ? WORK[l.now.role] : 'past'

/** The lanes beside one row. `t`: when it was; null above the line of now, where only what waits goes on. */
function Rails({
  f,
  at,
  t,
  own,
  row,
  count,
}: {
  f: Flow
  at: Map<string, number>
  t: number | null
  own: string | null
  row?: FlowRow
  count: number
}) {
  const mine = own ? f.lines.find((l) => l.id === own) : undefined,
    begins = !!mine && row?.kind === 'asked',
    ends = !!mine && row?.kind === 'released',
    lane = mine ? at.get(mine.id)! : 0
  const x = (n: number) => n * WIDTH + WIDTH / 2,
    bend = (up: boolean) =>
      up ? `M${x(0)} 40 C${x(0)} 28 ${x(lane)} 34 ${x(lane)} 20` : `M${x(0)} 20 C${x(0)} 34 ${x(lane)} 28 ${x(lane)} 40`
  return (
    <span className="rails" style={{ width: (count + 1) * WIDTH }} aria-hidden="true">
      {t !== null && <i className="strand main" style={{ left: x(0) }} />}
      {f.lines.map((l) => {
        const here =
          t === null ? l.state === 'waiting' || l.state === 'stopped' || own === NOW : l.from <= t && (l.to === null || l.to >= t)
        if (!here || (t === null && l.to !== null)) return null
        return (
          <i
            key={l.id}
            className={`strand is-${tone(l)}${t === null ? ' ahead' : ''}${l.id === own && begins ? ' begins' : ''}${l.id === own && ends ? ' ends' : ''}`}
            style={{ left: x(at.get(l.id)!) }}
          />
        )
      })}
      {(begins || ends) && (
        <svg className={`bend is-${tone(mine!)}`} width={(count + 1) * WIDTH} height="40">
          <path d={bend(begins)} />
        </svg>
      )}
      {row && (
        <span className="strand-node" style={{ left: x(ends || !mine ? 0 : lane) }}>
          <Face who={row.who} />
        </span>
      )}
      {!row && t === null && own !== NOW && (
        <span className="strand-node" style={{ left: x(lane) }}>
          <i className={`knot is-${mine ? tone(mine) : 'you'}`} />
        </span>
      )}
    </span>
  )
}
/** What everybody is doing on one product: what waits for the owner above the line of now, what happened below it. */
export function Live({ view }: { view: ProjectView }) {
  const p = view.project.id,
    {
      data: f,
      error,
      reload,
    } = useLoad<Flow>(
      `/projects/${p}/flow`,
      `${view.sessions.map((s) => s.status).join()}${view.attention.length}${view.releases.length}${view.changes.map((c) => c.status).join()}`,
    ),
    [open, setOpen] = useState<string | null>(null),
    [only, setOnly] = useState<string | null>(null)
  const at = useMemo(() => (f ? lanes(f) : new Map<string, number>()), [f]),
    count = Math.max(1, ...at.values()),
    [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])
  if (!f) return error ? <Problem error={error} retry={reload} /> : <Loading label="Gathering what everybody did" />
  const busy = f.lines.filter((l) => l.now),
    rows = f.rows.filter((r) => !only || r.who.name === only || (only === 'agents' && r.who.kind === 'agent')),
    line = (id: string | null) => f.lines.find((l) => l.id === id)
  const settle = async (id: string, choice: string | null, text: string) => {
    await post(`/projects/${p}/settle`, { id, choice, text })
    setOpen(null)
    await refresh()
    reload()
  }
  if (!f.rows.length && !f.waiting.length)
    return (
      <Empty title="Nothing has happened yet">
        <p>What agents and people do on this product appears here as it happens.</p>
      </Empty>
    )
  const people = ['You', ...f.people].filter((n) => f.rows.some((r) => r.who.name === n))
  let last = ''
  return (
    <div className="flowing" style={{ '--rails': `${(count + 1) * WIDTH}px` } as CSSProperties}>
      <div className="live-head">
        <h2>
          {f.waiting.length
            ? `${plural(f.waiting.length, 'thing')} ${f.waiting.length === 1 ? 'waits' : 'wait'} for you`
            : 'Nothing waits for you'}
        </h2>
        <div className="segmented" role="group" aria-label="Whose work">
          <button aria-pressed={!only} onClick={() => setOnly(null)}>
            Everybody
          </button>
          <button aria-pressed={only === 'agents'} onClick={() => setOnly('agents')}>
            Agents
          </button>
          {people.slice(0, 4).map((n) => (
            <button key={n} aria-pressed={only === n} onClick={() => setOnly(n)}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <ul className="live-waiting">
        {f.waiting.map(({ ask, line: l }) => (
          <li key={ask.id} className={open === ask.id ? 'open' : undefined}>
            <time>{clock(ask.since)}</time>
            <Rails f={f} at={at} t={null} own={l} count={count} />
            <div className="live-what">
              <span className="live-row">
                <span>
                  <b>{ask.title}</b>
                  <small>{ask.by}</small>
                </span>
                <button
                  className={open === ask.id ? undefined : 'primary'}
                  aria-expanded={open === ask.id}
                  onClick={() => setOpen(open === ask.id ? null : ask.id)}
                >
                  {open === ask.id ? 'Close' : 'Decide'}
                </button>
              </span>
              {open === ask.id && (
                <div className="live-case">
                  {ask.why && <p>{ask.why}</p>}
                  {ask.points.length > 0 && (
                    <ul>
                      {ask.points.slice(0, 5).map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  )}
                  {ask.choices.length > 0 || ask.own ? <Answers ask={ask} settle={(c, t) => settle(ask.id, c, t)} /> : null}
                  {ask.change && <a href={href(p, 'changes', { at: ask.change })}>Read the whole change</a>}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="live-now">
        <time>{clock(Date.now())}</time>
        <Rails f={f} at={at} t={null} own={NOW} count={count} />
        <span className="now-says">
          {busy.length ? (
            busy.map((l) => (
              <a key={l.id} href={href(p, 'operate', { session: l.now!.session })}>
                <Sign of={l.now!.role} />
                <span>
                  <b>{l.now!.says}</b>
                  <small>{l.title}</small>
                </span>
              </a>
            ))
          ) : (
            <span className="muted">Nobody is at work</span>
          )}
        </span>
      </div>
      <ol className="live-rows">
        {rows.map((r, i) => {
          const d = day(r.at),
            fresh = d !== last
          last = d
          const l = line(r.line),
            to = r.commit
              ? href(p, 'code', { commit: r.commit })
              : r.session
                ? href(p, 'operate', { session: r.session })
                : r.kind === 'released'
                  ? href(p, 'operate')
                  : r.line?.startsWith('change-')
                    ? href(p, 'changes', { at: r.line })
                    : null
          return (
            <li key={`${r.at} ${i}`} className={`is-${r.kind}`}>
              <time dateTime={new Date(r.at).toISOString()}>
                {fresh && <b>{d}</b>}
                {clock(r.at)}
              </time>
              <Rails f={f} at={at} t={r.at} own={r.line} row={r} count={count} />
              <div className="live-what">
                {to ? <a href={to}>{r.what}</a> : <span>{r.what}</span>}
                <small>
                  {named(r.who)}
                  {l && r.kind !== 'asked' && <span className="live-tag">{l.title}</span>}
                </small>
              </div>
              <span className="live-kind">{KIND[r.kind]}</span>
            </li>
          )
        })}
      </ol>
      {f.more > 0 && <p className="muted live-more">{plural(f.more, 'older entry', 'older entries')} not shown</p>}
    </div>
  )
}
