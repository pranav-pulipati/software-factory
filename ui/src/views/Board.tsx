import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Harm, OwnStep, Policy, Practice, Role, Station } from '../../../src/kernel/types.ts'
import { Icon } from '../ui.tsx'
import { modelName } from '../format.ts'
import { Sign } from '../marks.tsx'
import { WORK } from '../trades.ts'
import { TOUCH, listed, onlyFor } from './Line.tsx'

const HUES = ['plan', 'shape', 'make', 'check', 'you', 'none']
type Kind = 'plain' | 'sometimes' | 'back' | 'down'
interface Tie {
  from: string
  to: string
  kind: Kind
}
/** Lines between the steps, drawn from where the steps came to stand. */
function useTies(ties: Tie[], key: string) {
  const box = useRef<HTMLDivElement>(null),
    [paths, set] = useState<(Tie & { d: string; ends: [number, number, number, number] })[]>([])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const draw = () => {
      const o = el.getBoundingClientRect(),
        of = (id: string) => {
          const r = el.querySelector(`[data-stop="${id}"]`)?.getBoundingClientRect()
          return (
            r && {
              l: r.left - o.left,
              r: r.right - o.left,
              t: r.top - o.top,
              b: r.bottom - o.top,
              y: r.top - o.top + r.height / 2,
              x: r.left - o.left + r.width / 2,
            }
          )
        }
      const floor = (id: string) => {
        const r = el.querySelector(`[data-stop="${id}"]`)?.closest('.lane')?.getBoundingClientRect()
        return r ? r.bottom - o.top : 0
      }
      set(
        ties.flatMap((t) => {
          const a = of(t.from),
            b = of(t.to)
          if (!a || !b) return []
          const ends: [number, number, number, number] = t.kind === 'back' ? [a.x, a.b, b.x, b.b + 1] : [a.r, a.y, b.l, b.y + 0.01]
          // What was found goes back underneath; the next part of the way begins on a line of its own.
          if (t.kind === 'back') {
            const y = floor(t.from) - 8
            return [
              {
                ...t,
                ends,
                d: `M${a.x} ${a.b + 2}V${y - 14}Q${a.x} ${y} ${a.x - 14} ${y}H${b.x + 14}Q${b.x} ${y} ${b.x} ${y - 14}V${b.b + 7}`,
              },
            ]
          }
          if (t.kind === 'down') {
            const next = el.querySelector(`[data-stop="${t.to}"]`)?.closest('.lane'),
              key = next?.querySelector('.col.gap .add-here')?.getBoundingClientRect(),
              y = (floor(t.from) + (next ? next.getBoundingClientRect().top - o.top : floor(t.from) + 26)) / 2,
              x = a.r + 18,
              z = key ? key.left - o.left + key.width / 2 : b.l - 18
            return [
              {
                ...t,
                ends,
                d: `M${a.r} ${a.y}H${x - 12}Q${x} ${a.y} ${x} ${a.y + 12}V${y - 12}Q${x} ${y} ${x - 12} ${y}H${z + 12}Q${z} ${y} ${z} ${y + 12}V${b.y - 12}Q${z} ${b.y} ${z + 12} ${b.y}H${b.l - 2}`,
              },
            ]
          }
          const m = (a.r + b.l) / 2
          return [
            {
              ...t,
              ends,
              d: Math.abs(a.y - b.y) < 2 ? `M${a.r} ${a.y}H${b.l - 2}` : `M${a.r} ${a.y}C${m} ${a.y} ${m} ${b.y} ${b.l - 2} ${b.y}`,
            },
          ]
        }),
      )
    }
    draw()
    const seen = new ResizeObserver(draw)
    seen.observe(el)
    for (const n of el.querySelectorAll('[data-stop]')) seen.observe(n)
    return () => seen.disconnect()
  }, [key])
  return { box, paths }
}

export interface Named {
  name: string
  does: string
  pass: string
  by?: Role
  one: string
  many: string
}
interface Props {
  p: Practice
  steps: OwnStep[]
  names: Record<Station['id'], Named>
  gates: Partial<Record<Station['id'], { on: 'questions' | 'plan' | 'design'; label: string }>>
  at: string | null
  open: (id: string | null) => void
  mark: (s: OwnStep) => string
  add: ((at: OwnStep['at']) => void) | null
  set: (x: Partial<Policy>) => void
  busy: boolean
}
/** The way everything goes, as it really runs: what happens side by side, what only some changes need, what goes back, and where it waits for the owner. */
/** One piece of work on its way: along every line in turn, sent back once, and out. */
async function walk(el: HTMLElement, ties: Tie[], stopped: AbortSignal) {
  const light = (id: string, ms: number) =>
      el
        .querySelector(`[data-stop="${id}"]`)
        ?.animate(
          [{ boxShadow: '0 0 0 1.5px rgb(255 255 255 / 0)' }, { boxShadow: '0 0 0 1.5px rgb(255 255 255 / .8)', offset: 0.2 }, {}],
          {
            duration: ms,
            easing: 'ease-out',
          },
        ),
    ways = [...el.querySelectorAll<SVGPathElement>('path.passing')],
    go = async (t: Tie) => {
      const w = ways.find((x) => x.dataset['way'] === `${t.from} ${t.to}`)
      if (!w) return
      const long = w.getTotalLength(),
        tail = Math.min(90, long * 0.7)
      w.style.strokeDasharray = `${tail} ${long + tail}`
      const run = w.animate(
        [
          { strokeDashoffset: tail, opacity: 1 },
          { opacity: 1, offset: 0.99 },
          { strokeDashoffset: -long, opacity: 0 },
        ],
        {
          duration: 260 + Math.min(1100, long * 0.85),
          easing: 'cubic-bezier(.5, .1, .4, 1)',
        },
      )
      stopped.addEventListener('abort', () => run.cancel(), { once: true })
      await run.finished.catch(() => {})
    }
  let here = ['understand'],
    back = false
  light('understand', 900)
  for (let i = 0; i < 24 && !stopped.aborted; i++) {
    const again: boolean = !back && here.includes('holds'),
      next: Tie[] = ties.filter((t) => here.includes(t.from) && (again ? t.kind === 'back' : t.kind !== 'back'))
    if (!next.length) return
    back ||= again
    await Promise.all(next.map(go))
    if (stopped.aborted) return
    here = [...new Set(next.map((t) => t.to))]
    for (const id of here) light(id, 1100)
    await new Promise((ok) => setTimeout(ok, 160))
  }
}

export function Board({ p, steps, names, gates, at, open, mark, add, set, busy }: Props) {
  const of = (x: OwnStep['at']) => steps.filter((s) => s.at === x),
    plan = of('plan'),
    work = of('work'),
    last = of('release'),
    ids = (x: OwnStep[]) => x.map((s) => s.id)
  const asks = (Object.keys(TOUCH) as Harm[]).filter((h) => p.policy.release[h] === 'ask'),
    tried = (Object.keys(TOUCH) as Harm[]).filter((h) => p.policy.release[h] === 'proven')
  const chain = (cols: string[][]): Tie[] =>
    cols
      .filter((c) => c.length)
      .flatMap((c, i, all) => (i ? all[i - 1]!.flatMap((a) => c.map((b): Tie => ({ from: a, to: b, kind: 'plain' }))) : []))
  const limited = new Set(steps.filter((s) => s.at !== 'plan' && (s.when.length || s.over)).map((s) => s.id))
  const every: Tie[] = [
    ...chain([['understand'], ['promise'], ids(plan), ['design']]),
    { from: 'design', to: 'build', kind: 'down' },
    ...chain([['build'], ['try', 'review', ...ids(work)], ['holds']]),
    { from: 'holds', to: 'build', kind: 'back' },
    { from: 'holds', to: last.length ? last[0]!.id : 'touches', kind: 'down' },
    ...last.slice(1).map((s): Tie => ({ from: 'holds', to: s.id, kind: 'down' })),
    ...chain([ids(last), ['touches'], asks.length ? ['yes', 'free'] : ['free'], ['release'], ['watch']]),
  ]
  const ties = every.map((t) =>
    t.kind === 'plain' && (limited.has(t.from) || limited.has(t.to)) ? { ...t, kind: 'sometimes' as const } : t,
  )
  const { box, paths } = useTies(ties, JSON.stringify([ties, steps]))
  const [walking, setWalking] = useState(false),
    drawn = paths.length > 0
  useEffect(() => {
    if (drawn && !matchMedia('(prefers-reduced-motion: reduce)').matches) setWalking(true)
  }, [drawn])
  useEffect(() => {
    if (!walking) return
    const end = new AbortController()
    void walk(box.current!, ties, end.signal).then(() => !end.signal.aborted && setWalking(false))
    return () => end.abort()
  }, [walking])
  // Whoever looks into a step is not shown another one lit.
  useEffect(() => {
    if (at) setWalking(false)
  }, [at])
  // A line carries the colour of the work it leaves into the colour of the work it reaches.
  const hue = (id: string) => {
    const by = names[id as Station['id']]?.by
    return by ? WORK[by] : id === 'yes' || steps.some((s) => s.id === id) ? 'you' : 'none'
  }
  const press = (id: string) => ({ 'aria-expanded': at === id, 'aria-controls': 'inspect', onClick: () => open(at === id ? null : id) })
  const stop = (id: Station['id']) => {
    const s = p.stations.find((x) => x.id === id)!,
      w = names[id],
      g = gates[id]
    return (
      <div key={id} className={`node${at === id ? ' at' : ''}`} data-stop={id}>
        <button className="node-key" {...press(id === 'release' ? 'touches' : id)}>
          <Sign of={w.by ?? (id as 'release' | 'watch')} />
          <span className="node-words">
            <strong>{w.name}</strong>
            <span>{w.does}</span>
            <span className="pass">
              <Icon name="check" />
              {w.pass}
            </span>
            {s.own && <span className="lit">With your words</span>}
          </span>
          {s.models[0] && (
            <b className="whose" title={`${modelName(s.models[0])} does this`}>
              {modelName(s.models[0]).split(' ')[0]}
            </b>
          )}
        </button>
        {g && (
          <label className="toggle you">
            <input type="checkbox" checked={p.policy[g.on]} disabled={busy} onChange={(e) => set({ [g.on]: e.target.checked })} />
            <span>{g.label}</span>
          </label>
        )}
      </div>
    )
  }
  const own = (s: OwnStep) => {
    const m = mark(s)
    return (
      <div key={s.id} className={`node mine${at === s.id ? ' at' : ''}${m ? ' drafted' : ''}`} data-stop={s.id}>
        <button className="node-key" {...press(s.id)}>
          <Sign of="added" />
          <span className="node-words">
            <strong>{s.name || 'New step'}</strong>
            {s.text && <span className="looks-for">{s.text}</span>}
            {!s.text && <span>{s.stops ? 'Can send work back' : 'Only takes notes'}</span>}
            {limited.has(s.id) && <span className="only">{onlyFor(s)}</span>}
          </span>
          <b className="whose">{m || 'Yours'}</b>
        </button>
      </div>
    )
  }
  const plus = (x: OwnStep['at'], before: string): ReactNode =>
    add && (
      <button
        className="add-here key"
        onClick={() => add(x)}
        aria-label={`Add a step of yours before ${before}`}
        title={`Add a step of yours before ${before}`}
      >
        <Icon name="plus" />
      </button>
    )
  return (
    <div className="board">
      <button className="follow" onClick={() => setWalking(!walking)}>
        <Icon name={walking ? 'pause' : 'play'} />
        {walking ? 'Stop' : 'Follow one piece of work'}
      </button>
      <div className="sheet-of" ref={box}>
        <svg aria-hidden="true">
          <defs>
            {HUES.map((h) => (
              <marker
                key={h}
                id={`tip-${h}`}
                viewBox="0 0 8 8"
                refX="6"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path className={`tip w-${h}`} d="M1 1L6.5 4L1 7" />
              </marker>
            ))}
            {paths.map((t, i) => (
              <linearGradient
                key={`${t.from} ${t.to}`}
                id={`tie-${i}`}
                gradientUnits="userSpaceOnUse"
                x1={t.ends[0]}
                y1={t.ends[1]}
                x2={t.ends[2]}
                y2={t.ends[3]}
              >
                <stop className={`w-${hue(t.from)}`} />
                <stop offset="1" className={`w-${hue(t.to)}`} />
              </linearGradient>
            ))}
          </defs>
          {paths.map((t, i) => (
            <path
              key={`${t.from} ${t.to}`}
              className={`tie ${t.kind}${at && (t.from === at || t.to === at) ? ' on' : ''}`}
              d={t.d}
              style={{ stroke: `url(#tie-${i})` }}
              markerEnd={`url(#tip-${hue(t.to)})`}
            />
          ))}
          {paths.map((t) => (
            <path key={`${t.from} ${t.to} light`} className="passing" data-way={`${t.from} ${t.to}`} d={t.d} />
          ))}
        </svg>
        <div className="lane" role="group" aria-label="Decide">
          <div className="col">{stop('understand')}</div>
          <div className="col">{stop('promise')}</div>
          <div className={`col${plan.length ? '' : ' gap'}`}>
            {plan.map(own)}
            {plus('plan', names.design.name)}
          </div>
          <div className="col">{stop('design')}</div>
        </div>
        <div className="lane in-work" role="group" aria-label="Make">
          <div className="col">{stop('build')}</div>
          <div className="col">
            {stop('try')}
            {stop('review')}
            {work.map(own)}
            {plus('work', 'everything has to hold')}
          </div>
          <div className="col">
            <div className="node point" data-stop="holds">
              <div className="node-key">
                <Sign of="hold" />
                <span className="node-words">
                  <strong>All passed?</strong>
                  <span>Every result has to be good</span>
                </span>
              </div>
            </div>
          </div>
          <p className="returns">No: back to the engineer, with what was found</p>
        </div>
        <div className="lane" role="group" aria-label="Release">
          <div className={`col${last.length ? '' : ' gap'}`}>
            {last.map(own)}
            {plus('release', names.release.name)}
          </div>
          <div className="col">
            <div className={`node point${at === 'touches' ? ' at' : ''}`} data-stop="touches">
              <button className="node-key" {...press('touches')}>
                <Sign of="touch" />
                <span className="node-words">
                  <strong>What it touches</strong>
                  <span>Read from the code</span>
                </span>
              </button>
            </div>
          </div>
          <div className="col">
            {asks.length > 0 && (
              <div className="node you-decide" data-stop="yes">
                <button className="node-key" {...press('touches')}>
                  <Sign of="you" />
                  <span className="node-words">
                    <strong>Your yes</strong>
                    <span>{listed(asks.map((h) => TOUCH[h]!)).replace(/^./, (c) => c.toUpperCase())}</span>
                  </span>
                </button>
              </div>
            )}
            <div className="node free" data-stop="free">
              <span>
                {asks.length ? 'Everything else goes on' : 'Goes on without you'}
                {tried.length > 0 && `, ${listed(tried.map((h) => TOUCH[h]!))} only when all of it was tried`}
              </span>
            </div>
          </div>
          <div className="col">{stop('release')}</div>
          <div className="col">{stop('watch')}</div>
        </div>
      </div>
    </div>
  )
}
