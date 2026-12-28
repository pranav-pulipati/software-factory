import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Initials } from '../people.tsx'
import type { Flow, FlowRow, FlowWho, ProjectView } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { refresh } from '../store.ts'
import { href } from '../router.ts'
import { ROLE, duration, minute, plural } from '../format.ts'
import { Empty, Loading, Problem, useLoad } from '../ui.tsx'
import { MAIN, beats, flowmap, laneX, toneOf } from '../flowmap.ts'
import type { FlowMap, Strand } from '../flowmap.ts'
import { Sign } from '../marks.tsx'
import { Asked, Work } from './Merge.tsx'
import { waited } from '../asks.tsx'

const day = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
/** People have their initials, agents the sign of their trade. */
function Face({ who }: { who: FlowWho }) {
  if (who.kind === 'agent') return <Sign of={who.role!} />
  if (who.kind === 'person') return <Initials name={who.name} />
  return <Sign of={who.kind === 'you' ? 'you' : 'factory'} />
}
const named = (w: FlowWho) => (w.kind === 'agent' ? ROLE[w.role!] : w.name)
/** The number of a version stands on the product's own line. */
const version = (r: FlowRow) => (r.kind === 'released' ? (/\d+/.exec(r.what)?.[0] ?? null) : null)
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Where the light is on a strand, for a height on the page. The way only ever goes up. */
function along(path: SVGPathElement, y: number) {
  let a = 0,
    b = path.getTotalLength()
  for (let i = 0; i < 16; i++) {
    const m = (a + b) / 2
    if (path.getPointAtLength(m).y > y) a = m
    else b = m
  }
  return path.getPointAtLength(b)
}

/** The lines: each piece of work leaves the product, takes the colour of what is done on it, and comes back as a version. */
function Lines({
  m,
  on,
  play,
  done,
}: {
  m: FlowMap
  on: string | null
  play: { id: string; ms: number; still?: boolean } | null
  done: () => void
}) {
  const svg = useRef<SVGSVGElement>(null),
    head = useRef<SVGGElement>(null),
    veil = useRef<SVGRectElement>(null),
    width = laneX(m.lanes) + 16
  const strand = m.strands.find((s) => s.line.id === play?.id)
  useEffect(() => {
    if (!play || !strand) return
    const box = svg.current!.closest<HTMLElement>('.flowing')!,
      path = svg.current!.querySelector<SVGPathElement>(`[data-strand="${play.id}"]`)!,
      rows = strand.rows.map((i) => box.querySelector<HTMLElement>(`[data-row="${i}"]`)!),
      at = beats(strand.rows.map((i) => (m.places.find((p) => p.kind === 'row' && p.index === i) as { row: FlowRow }).row)),
      stops = [strand.from, ...strand.stops.slice(1).map((s) => s.y)]
    if (stops.length < 2) return done()
    let frame = 0,
      start = 0,
      seen = -1
    const scroller = box.closest<HTMLElement>('.sheet'),
      step = (now: number) => {
        start ||= now
        const t = Math.min(1, (now - start) / play.ms),
          i = Math.min(
            at.length - 2,
            Math.max(
              0,
              at.findLastIndex((a) => a <= t),
            ),
          ),
          part = (t - at[i]!) / (at[i + 1]! - at[i]! || 1),
          // Each step is arrived at and rested on for a moment.
          ease = 1 - (1 - Math.min(1, part / 0.72)) ** 3,
          y = stops[i]! + (stops[i + 1]! - stops[i]!) * ease,
          p = along(path, y)
        head.current!.setAttribute('transform', `translate(${p.x} ${p.y})`)
        veil.current!.setAttribute('y', String(y))
        veil.current!.setAttribute('height', String(Math.max(0, m.high - y)))
        const reached = part >= 0.6 || t === 1 ? i + 1 : i
        if (reached !== seen) {
          rows.forEach((r, k) => {
            r.classList.toggle('yet', k > reached)
            r.classList.toggle('here', k === reached)
          })
          if (seen >= 0 && scroller && !play.still) {
            const e = rows[reached]!.getBoundingClientRect(),
              o = scroller.getBoundingClientRect()
            if (e.top < o.top + 90 || e.bottom > o.bottom - 60) rows[reached]!.scrollIntoView({ block: 'center', behavior: 'smooth' })
          }
          seen = reached
          box.dispatchEvent(new CustomEvent('reached', { detail: strand.rows[reached] }))
        }
        if (t < 1) frame = requestAnimationFrame(step)
        else done()
      }
    box.dataset['playing'] = ''
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      delete box.dataset['playing']
      for (const r of rows) r.classList.remove('yet', 'here')
    }
  }, [play])
  return (
    <svg ref={svg} className="map-lines" width={width} height={m.high} aria-hidden="true">
      <defs>
        {m.strands.map((s) => (
          <linearGradient
            key={s.line.id}
            id={`tone-${s.line.id}`}
            gradientUnits="userSpaceOnUse"
            x1="0"
            x2="0"
            y1={Math.max(...s.stops.map((x) => x.y), s.to + 1)}
            y2={Math.min(s.to, ...s.stops.map((x) => x.y))}
          >
            {s.stops.map((x, i) => {
              const a = Math.max(...s.stops.map((v) => v.y), s.to + 1),
                b = Math.min(s.to, ...s.stops.map((v) => v.y))
              return <stop key={i} offset={(a - x.y) / (a - b || 1)} className={`tone-${x.tone}`} />
            })}
          </linearGradient>
        ))}
        <linearGradient id="trunk-end" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".62" />
          <stop offset=".86" stopColor="#fff" stopOpacity=".5" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id="played">
          <rect ref={veil} x="-20" y="0" width={width + 40} height={m.high} />
        </clipPath>
      </defs>
      {m.now > 30 && <path className="to-come" d={`M${MAIN} 0V${m.now}`} />}
      <rect x={MAIN - 1} y={m.now} width="2" height={m.high - m.now} fill="url(#trunk-end)" />
      {m.strands.map((s) => {
        const cls = `strand is-${s.line.state}${on ? (on === s.line.id ? ' on' : ' off') : ''}`,
          paint = s.line.state === 'stopped' ? undefined : { stroke: `url(#tone-${s.line.id})` }
        return (
          <g key={s.line.id} className={cls}>
            {play?.id === s.line.id && <path className="under" d={s.d} />}
            <path
              data-strand={s.line.id}
              className="way"
              d={s.d}
              style={paint}
              clipPath={play?.id === s.line.id ? 'url(#played)' : undefined}
            />
            {s.line.now && <path className="light" d={s.d} pathLength={100} />}
          </g>
        )
      })}
      <g ref={head} className="playhead" style={{ display: play ? undefined : 'none' }}>
        <circle r="9" />
        <circle r="3.5" />
      </g>
    </svg>
  )
}

/** What everybody did on one product, drawn as one map: what waits for the owner above the line of now, what happened below it, and beside it whatever is picked. */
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
    m = useMemo(() => (f ? flowmap(f) : null), [f]),
    [pick, setPick] = useState<string | null>(null),
    [hover, setHover] = useState<string | null>(null),
    [play, setPlay] = useState<{
      id: string
      ms: number
      /** Nobody asked for it, so the page stays where it is. */ still?: boolean
    } | null>(null),
    [reached, setReached] = useState<number | null>(null),
    box = useRef<HTMLDivElement>(null),
    [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])
  // The newest piece of work is drawn once, quickly, when the page is opened.
  const newest = m?.strands.findLast((s) => s.line.state === 'done')?.line.id
  useEffect(() => {
    setPick(null)
    if (newest && !still() && !f?.waiting.length && !f?.lines.some((l) => l.now)) setPlay({ id: newest, ms: 1700, still: true })
  }, [p, newest])
  useEffect(() => {
    const e = box.current,
      hear = (x: Event) => setReached((x as CustomEvent<number>).detail)
    e?.addEventListener('reached', hear)
    return () => e?.removeEventListener('reached', hear)
  }, [m])
  if (!f || !m) return error ? <Problem error={error} retry={reload} /> : <Loading label="Gathering what everybody did" />
  if (!f.rows.length && !f.waiting.length)
    return (
      <Empty title="Nothing has happened yet">
        <p>What agents and people do on this product appears here as it happens.</p>
      </Empty>
    )
  const settle = async (id: string, choice: string | null, text: string) => {
    await post(`/projects/${p}/settle`, { id, choice, text })
    setPick(null)
    await refresh()
    reload()
  }
  const busy = f.lines.filter((l) => l.now),
    ask = f.waiting.find((w) => w.ask.id === pick) ?? (pick ? undefined : f.waiting[0]),
    id = ask ? ask.line : (pick ?? busy[0]?.id ?? m.strands.at(-1)?.line.id ?? null),
    strand = m.strands.find((s) => s.line.id === id),
    on = play?.id ?? hover,
    dim = (l: string | null) => (on && l !== on ? ' off' : ''),
    many = m.strands.length > 1 && m.lanes > 1
  const replay = (s: Strand) => {
    setPick(s.line.id)
    if (still()) return
    box.current?.querySelector(`[data-row="${s.rows[0]}"]`)?.scrollIntoView({ block: 'center' })
    setPlay({ id: s.line.id, ms: Math.min(14_000, 1200 + s.rows.length * 720) })
  }
  return (
    <div className="activity">
      <div
        className="flowing"
        ref={box}
        style={{ height: m.high, '--rails': `${laneX(m.lanes) + 24}px` } as CSSProperties}
        onPointerLeave={() => setHover(null)}
      >
        <Lines
          m={m}
          on={on}
          play={play}
          done={() => {
            setPlay(null)
            setReached(null)
          }}
        />
        <ol>
          {m.places.map((x, k) => {
            const at = { top: x.kind === 'day' ? x.y : x.y - 23, height: x.high }
            if (x.kind === 'now')
              return (
                <li key="now" className={`now-line${busy.length ? ' busy' : ''}`} style={at}>
                  <time>{minute(Date.now())}</time>
                  <div>
                    {busy.length ? (
                      busy.map((l) => (
                        <a key={l.id} href={href(p, 'operate', { session: l.now!.session })}>
                          <Sign of={l.now!.role} />
                          {l.now!.says}
                        </a>
                      ))
                    ) : (
                      <span>{f.waiting.length ? 'It goes on once you have decided' : 'All work is in the product'}</span>
                    )}
                  </div>
                </li>
              )
            if (x.kind === 'day')
              return (
                <li key={`d${x.at}`} className="day-row" style={at}>
                  {day(x.at)}
                </li>
              )
            if (x.kind === 'wait') {
              const w = f.waiting[x.index]!
              return (
                <li key={w.ask.id} className="wait-row" style={at}>
                  <button aria-pressed={ask?.ask.id === w.ask.id} onClick={() => setPick(w.ask.id)}>
                    <time>{waited(w.ask.since)}</time>
                    <i className="wait-ring" style={{ left: MAIN }} />
                    <span>
                      <b>{w.ask.title}</b>
                      <small>{w.ask.by}</small>
                    </span>
                    <em>{ask?.ask.id === w.ask.id ? 'Open' : 'Decide'}</em>
                  </button>
                </li>
              )
            }
            const r = x.row,
              s = m.strands.find((v) => v.line.id === r.line),
              v = version(r),
              left = s && !v ? laneX(s.lane) : MAIN,
              before = m.places.slice(0, k).findLast((q) => q.kind === 'row'),
              tag = many && s && r.kind !== 'asked' && (before?.kind !== 'row' || before.row.line !== r.line),
              inner = (
                <>
                  <time dateTime={new Date(r.at).toISOString()}>{minute(r.at)}</time>
                  <i className={`stop tone-${toneOf(r)}`} style={{ left }}>
                    {v ? <b>{v}</b> : r.kind === 'back' ? <i /> : <Face who={r.who} />}
                  </i>
                  <span>
                    <b>{r.what}</b>
                    <small>
                      {r.kind === 'released'
                        ? 'Merged into the product'
                        : r.kind === 'asked'
                          ? `${named(r.who)} asked for it`
                          : named(r.who)}
                      {tag && <span className="live-tag">{s.line.title}</span>}
                    </small>
                  </span>
                  <em>
                    {r.kind === 'released' && s ? duration(s.line.from, r.at) : r.took ? duration(0, r.took) : r.commit ? 'Committed' : ''}
                  </em>
                </>
              )
            return (
              <li
                key={`${r.at} ${x.index}`}
                data-row={x.index}
                className={`row-of is-${r.kind}${dim(r.line)}`}
                style={at}
                onPointerEnter={() => setHover(null)}
              >
                {s ? (
                  <button
                    aria-pressed={id === r.line}
                    onPointerEnter={() => many && setHover(r.line)}
                    onClick={() => {
                      setPlay(null)
                      setPick(r.line)
                    }}
                  >
                    {inner}
                  </button>
                ) : r.commit ? (
                  <a href={href(p, 'code', { commit: r.commit })}>{inner}</a>
                ) : (
                  <a href={href(p, 'operate')}>{inner}</a>
                )}
              </li>
            )
          })}
        </ol>
        {f.more > 0 && <p className="muted live-more">{plural(f.more, 'older entry', 'older entries')} not shown</p>}
      </div>
      <aside className="merge" key={ask?.ask.id ?? id ?? ''}>
        {ask ? (
          <Asked project={p} ask={ask.ask} settle={(c, t) => settle(ask.ask.id, c, t)} />
        ) : strand ? (
          <Work
            view={view}
            line={strand.line}
            rows={strand.rows.map((i) => f.rows[i]!)}
            reached={play?.id === strand.line.id && reached !== null ? strand.rows.indexOf(reached) : null}
            playing={play?.id === strand.line.id}
            replay={() => (play ? setPlay(null) : replay(strand))}
          />
        ) : null}
      </aside>
    </div>
  )
}
