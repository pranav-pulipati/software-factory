import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Role, WorkAgent, WorkRun } from '../../src/kernel/types.ts'
import { post } from './api.ts'
import { ROLE, money, plural } from './format.ts'
import { lanes } from './lanes.ts'
import { Sign } from './marks.tsx'
import { WORK } from './trades.ts'
import { href } from './router.ts'
import { trace } from './schematic.ts'
import { doing, waitsFor, workName } from './sentences.ts'
import { ActionError, Icon, useAction } from './ui.tsx'

/** Seconds only matter in the first minute. */
export const lasted = (from: number, to: number | null) => {
  const s = Math.max(0, Math.round(((to ?? Date.now()) - from) / 1000)),
    m = Math.round(s / 60)
  return s < 60 ? `${s} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}
/** What this work waits for, when nobody can go on with it. */
const held = (r: WorkRun) =>
  r.run.status === 'waiting'
    ? 'Waiting for you'
    : r.run.status === 'parked'
      ? waitsFor(r.run.error)
      : r.run.status === 'queued'
        ? 'Waiting for its turn'
        : null
export const isLive = (r: WorkRun) => r.agents.some((a) => a.status === 'running') || r.run.status === 'running'
/** What each one does, as it stands on its bar. */
const TASK: Record<Role, string> = {
  interviewer: 'Ask what matters',
  researcher: 'Look around',
  architect: 'Plan',
  designer: 'Design',
  qa: 'Write tests',
  builder: 'Build',
  engineer: 'Build',
  helper: 'Help',
  visitor: 'Try it out',
  referee: 'Settle a dispute',
  reviewer: 'Read the change',
  security: 'Try to break in',
  'design-review': 'Compare with the design',
  historian: 'Keep the lessons',
}
/** Whoever works can be told something without stopping. It hears it after the step it is at. */
function Tell({ a }: { a: WorkAgent }) {
  const [text, setText] = useState<string | null>(null),
    [told, setTold] = useState(false),
    { busy, error, act } = useAction()
  if (text === null)
    return (
      <button
        className="key"
        onClick={() => {
          setText('')
          setTold(false)
        }}
      >
        {told ? 'It hears you after this step' : 'Tell it something'}
      </button>
    )
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim() && !busy)
          void act(() => post(`/projects/${a.project}/sessions/${a.id}/message`, { text: text.trim() })).then((ok) => {
            if (ok) {
              setText(null)
              setTold(true)
            }
          })
      }}
    >
      <input
        autoFocus
        value={text}
        aria-label={`Tell the ${ROLE[a.role].toLowerCase()} something`}
        placeholder="What should it know?"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') setText(null)
        }}
      />
      <button className="primary" disabled={!text.trim() || busy}>
        Send
      </button>
      <ActionError error={error} />
    </form>
  )
}

const at = (ms: number) =>
  ms < 3_600_000
    ? `${Math.floor(ms / 60_000)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}`
    : `${Math.round(ms / 360_000) / 10} h`
const HIGH = 34,
  BAR = 24,
  TOP = 26
/** One lane for each agent on a common clock. Lines show who asked for whom; the line of now goes through everybody at work. */
function Chart({ agents, play, done }: { agents: WorkAgent[]; play: number; done: () => void }) {
  const box = useRef<HTMLDivElement>(null),
    [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const e = box.current!,
      o = new ResizeObserver(() => setWidth(Math.floor(e.clientWidth)))
    o.observe(e)
    return () => o.disconnect()
  }, [])
  // Played again: the line of then goes through the work, and what it has not reached yet is only a shadow.
  const all = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const e = box.current!,
      whole = e.clientWidth
    if (!play || !whole) return
    let frame = 0,
      start = 0
    const names = [...all.current!.querySelectorAll<HTMLElement>('li')],
      bars = [...e.querySelectorAll<HTMLElement>('.stint')],
      step = (now: number) => {
        start ||= now
        const t = Math.min(1, (now - start) / play),
          x = (whole - 6) * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)
        e.style.setProperty('--then', `${x}px`)
        const at = new Set<string>()
        for (const b of bars) {
          const on = x >= b.offsetLeft && x <= b.offsetLeft + (b.firstElementChild as HTMLElement).offsetWidth
          b.classList.toggle('at', on)
          if (on) at.add(b.dataset['lane']!)
        }
        names.forEach((n, i) => n.classList.toggle('at', at.has(String(i))))
        if (t < 1) frame = requestAnimationFrame(step)
        else done()
      }
    all.current!.dataset['playing'] = ''
    frame = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(frame)
      delete all.current?.dataset['playing']
      for (const n of [...names, ...bars]) n.classList.remove('at')
    }
  }, [play, width > 0])
  const l = lanes(agents, Math.max(60, width - 6), Date.now()),
    tall = TOP + l.lanes.length * HIGH,
    size = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.8215 * 0.56,
    of = new Map(l.bars.map((b) => [b.i, b]))
  // A line going down to a later lane may pass where a time would stand.
  const passed = (b: (typeof l.bars)[number], room: number) =>
    l.links.some((k) => {
      const p = of.get(k.from)!,
        c = of.get(k.to)!,
        x = c.x - 9
      return Math.min(p.lane, c.lane) < b.lane && b.lane < Math.max(p.lane, c.lane) && x > b.x + b.w - 2 && x < b.x + b.w + room
    })
  const link = ({ from, to, down }: (typeof l.links)[number]) => {
    const p = of.get(from)!,
      c = of.get(to)!,
      below = c.lane > p.lane,
      edge = TOP + p.lane * HIGH + (below ? BAR : 0),
      mid = (b: typeof p) => TOP + b.lane * HIGH + BAR / 2,
      end = p.x + p.w
    if (!down && c.x - end >= 18) return { at: [end, mid(p)] as const, d: trace([[end, mid(p)], [c.x - 9, mid(p)], [c.x - 9, mid(c)], [c.x, mid(c)]]) } // prettier-ignore
    const x = Math.max(p.x + 5, Math.min(end - 5, c.x - 9))
    if (c.x - x < 5) return { at: [x, edge] as const, d: `M${x} ${edge}V${TOP + c.lane * HIGH + (below ? 0 : BAR)}` }
    return { at: [x, edge] as const, d: trace([[x, edge], [x, mid(c)], [c.x, mid(c)]]) } // prettier-ignore
  }
  return (
    <div className="lanes" ref={all} style={{ height: tall + 4 }}>
      <ul>
        {l.lanes.map((x, i) => (
          <li key={x.ids[0]} style={{ top: TOP + i * HIGH, height: BAR }}>
            <Sign of={x.role as Role} />
            <span>{ROLE[x.role as Role]}</span>
          </li>
        ))}
      </ul>
      <div className="lanes-time" ref={box}>
        {width > 0 && (
          <>
            {l.marks.map((m) => (
              <i key={m.ms} className="mark-at" style={{ left: m.x }}>
                <b>{at(m.ms)}</b>
              </i>
            ))}
            {l.breaks.map((b) => (
              <i key={b.x} className="mark-at gap" style={{ left: b.x }}>
                <b>{lasted(0, b.ms)} later</b>
              </i>
            ))}
            {l.now !== null && <i className="now-at" style={{ left: l.now }} />}
            <i className="now-at then-at" />
            <div className="stints">
              {l.bars.map((b) => {
                const a = agents[b.i]!,
                  live = a.ended === null,
                  took = lasted(a.started, a.ended),
                  word = TASK[a.role],
                  room = (s: string) => s.length * size + 18,
                  says =
                    b.w >= room(`${word} ${took}`)
                      ? 'in'
                      : b.free >= room(took) && !passed(b, room(took))
                        ? 'out'
                        : b.w >= room(took)
                          ? 'time'
                          : ''
                return (
                  <a
                    key={a.id}
                    data-lane={b.lane}
                    href={href(a.project, 'operate', { run: a.run, session: a.id })}
                    className={`stint w-${WORK[a.role]}${live ? ' live' : ''}${a.status === 'failed' ? ' cut' : ''}`}
                    style={{ left: b.x, top: TOP + b.lane * HIGH, height: BAR }}
                    title={`${ROLE[a.role]}, ${took}${a.task ? `. ${a.task}` : ''}`}
                    aria-label={`${ROLE[a.role]}: ${live ? doing(a.did) : a.status === 'failed' ? 'stopped' : word}, ${took}`}
                  >
                    <i style={{ width: b.w }}>
                      {says === 'in' && <strong>{word}</strong>}
                      {(says === 'in' || says === 'time') && <span>{took}</span>}
                    </i>
                    {b.ahead > 2 && <i className="ahead" style={{ width: b.ahead }} />}
                    {says === 'out' && <span className="after">{took}</span>}
                  </a>
                )
              })}
              <svg width={width} height={tall} aria-hidden="true">
                {l.links.map((x) => {
                  const { at, d } = link(x)
                  return (
                    <g key={`${x.from} ${x.to}`} className={agents[x.to]!.ended === null ? 'live' : undefined}>
                      <path d={d} />
                      <circle cx={at[0]} cy={at[1]} r="2.75" />
                    </g>
                  )
                })}
              </svg>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** One piece of work: closed it says where it stands, open it shows who works for whom. */
/** All of it in one small picture: who worked when, each kind of agent on a line of its own. */
function Course({ agents }: { agents: WorkAgent[] }) {
  const l = lanes(agents, 1000, Date.now()),
    n = Math.max(1, l.lanes.length)
  return (
    <span
      className="course"
      role="img"
      aria-label={`Worked on it: ${[...new Set(agents.map((a) => ROLE[a.role]))].join(', ')}`}
      style={{ height: n * 4 - 1 }}
    >
      {l.bars.map((b) => (
        <i key={b.i} className={`w-${WORK[agents[b.i]!.role]}`} style={{ left: `${b.x / 10}%`, width: `${b.w / 10}%`, top: b.lane * 4 }} />
      ))}
    </span>
  )
}

export function Flight({
  r,
  joint,
  first = false,
  face,
}: {
  r: WorkRun
  joint?: Record<string, string>
  /** It stands open, and shows once how it went. */ first?: boolean
  /** The product it is for, where nothing beside it says so. */ face?: ReactNode
}) {
  const live = isLive(r),
    [open, setOpen] = useState(live || first),
    [play, setPlay] = useState(!live && first && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 1900 : 0),
    working = r.agents.filter((a) => a.status === 'running'),
    cost = r.agents.reduce((s, a) => s + a.costUsd, 0),
    roles = [...new Map(r.agents.map((a) => [a.role, a])).keys()],
    lead = working[0],
    calls = r.agents.length + r.more
  const time = live
      ? lasted(r.run.created, null)
      : r.run.status === 'done'
        ? lasted(r.run.created, r.run.updated)
        : r.run.status === 'failed' || r.run.status === 'cancelled'
          ? 'Stopped'
          : null,
    stands = held(r) ?? (lead ? doing(lead.did) : live ? (r.now ?? 'Ptah is checking') : null)
  return (
    <article className={`flight${live ? ' live' : ''}`} {...joint} data-work={lead ? WORK[lead.role] : undefined}>
      <header>
        {face}
        <a href={href(r.run.project, 'operate', { run: r.run.id })}>{workName(r.run)}</a>
        {!open && !live && <Course agents={r.agents} />}
        {!open && !live && time && <time>{time}</time>}
        {open && !live && r.agents.length > 1 && (
          <button className="again" onClick={() => setPlay(play ? 0 : Math.min(9000, 2500 + r.agents.length * 450))}>
            <Icon name={play ? 'pause' : 'play'} />
            {play ? 'Stop' : 'Watch it'}
          </button>
        )}
        {r.met && (
          <span className="flight-met">
            <i aria-hidden="true">
              <b style={{ width: `${(r.met.n / r.met.of) * 100}%` }} />
            </i>
            {r.met.n ? `${r.met.n} of ${r.met.of} met` : `${plural(r.met.of, 'requirement')} to meet`}
          </span>
        )}
        <button
          className="quiet icon-button"
          aria-expanded={open}
          aria-label={open ? 'Hide who did what' : 'Show who did what'}
          onClick={() => {
            setPlay(0)
            setOpen(!open)
          }}
        >
          <Icon name="chevron" />
        </button>
      </header>
      {!open && (live || stands) && (
        <p className="flight-line">
          {roles.length > 0 && (
            <span className="crew" aria-label={roles.map((x) => ROLE[x]).join(', ')}>
              {roles.map((x) => (
                <Sign key={x} of={x} />
              ))}
            </span>
          )}
          {stands && <span>{stands}</span>}
          {time && <time>{time}</time>}
        </p>
      )}
      {open && r.agents.length > 0 && <Chart agents={r.agents} play={play} done={() => setPlay(0)} />}
      {open && (
        <div className="flight-now">
          {working.map((a) => (
            <div key={a.id}>
              <Sign of={a.role} />
              <p>
                <strong>{ROLE[a.role]}</strong>
                <span>{doing(a.did)}</span>
              </p>
              {a.model.startsWith('claude:') && <Tell a={a} />}
            </div>
          ))}
          {!working.length && stands && (
            <div>
              <Sign of={r.run.status === 'waiting' ? 'you' : 'factory'} />
              <p>
                <strong>{r.run.status === 'waiting' ? 'You' : 'Ptah'}</strong>
                <span>{r.run.status === 'waiting' ? 'It goes on once you have decided' : stands}</span>
              </p>
              {r.run.status === 'waiting' && (
                <a className="button key" href="#/inbox">
                  Decide
                </a>
              )}
            </div>
          )}
        </div>
      )}
      {open && (
        <dl className="flight-facts">
          {time && (
            <div>
              <dt>{live ? 'At it for' : 'Took'}</dt>
              <dd>{time}</dd>
            </div>
          )}
          <div>
            <dt>{calls > roles.length ? 'Agents called' : 'Agents'}</dt>
            <dd>{calls > roles.length ? plural(calls, 'time') : calls}</dd>
          </div>
          {cost > 0 && !r.more && (
            <div>
              <dt>{working.length ? 'Cost so far' : 'Cost'}</dt>
              <dd>{money(cost)}</dd>
            </div>
          )}
        </dl>
      )}
    </article>
  )
}
