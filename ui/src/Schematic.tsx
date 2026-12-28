import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { schematic, trace } from './schematic.ts'
import type { Pair } from './schematic.ts'
import { count, plural } from './format.ts'

export interface Module {
  name: string
  does: string | null
  /** How many lines each of its files has, the longest first. */ files: number[]
}
/** Its files side by side, each as wide as it is long, on one scale for the whole drawing. */
function Strip({ files, of }: { files: number[]; of: number }) {
  const most = files.slice(0, 40)
  return (
    <span className="bars-of" style={{ width: `${Math.max(2.5, (files.reduce((a, b) => a + b, 0) / of) * 100)}%` }} aria-hidden="true">
      {most.map((n, i) => (
        <i key={i} style={{ flexGrow: Math.max(1, n) }} />
      ))}
    </span>
  )
}
/** The product drawn like a circuit: its parts on a grid, their files in them, and the lines between them. What is lit has been seen to run. */
export function Schematic({
  parts,
  ties,
  legs = [],
  person,
  lit,
  at,
  open,
  press,
  small,
}: {
  parts: Module[]
  ties: Pair[]
  /** Every step of every action there is, so that nothing moves when another one is chosen. -1 is whoever uses the product. */ legs?: Pair[]
  person?: string
  /** The parts that a requirement or an action runs through. */ lit: Set<number> | null
  /** The steps gone so far, the last one is the one being gone. */ at?: Pair[]
  open?: number | null
  press?: (part: number) => void
  small?: boolean
}) {
  const box = useRef<HTMLDivElement>(null),
    [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const e = box.current!,
      o = new ResizeObserver(() => setWidth(Math.floor(e.clientWidth)))
    o.observe(e)
    return () => o.disconnect()
  }, [])
  const largest = Math.max(1, ...parts.map((m) => m.files.reduce((a, b) => a + b, 0)))
  const who = person ? parts.length : null,
    n = parts.length + (person ? 1 : 0)
  const s = useMemo(() => {
    // The order in which the actions go through the parts. Whoever takes no turn comes last.
    const turn = parts.map((_, i) => {
      const k = legs.findIndex(([, b]) => b === i)
      return k < 0 ? Infinity : k - legs.slice(0, k + 1).findLastIndex(([a]) => a < 0)
    })
    const flow = legs.length ? parts.map((_, i) => i).sort((a, b) => (turn[a] === turn[b] ? a - b : turn[a]! - turn[b]!)) : null
    const few = n < 10,
      least = small ? 92 : few ? 148 : 116
    return schematic(
      width ? n : 0,
      ties,
      legs.map(([a, b]) => [a < 0 ? who! : a, b < 0 ? who! : b]),
      width,
      {
        most: Math.max(2, Math.min(few ? 3 : 6, Math.floor((width + 20) / (least + 20)))),
        least,
        wide: small ? 150 : few ? 232 : 168,
        high: small ? 46 : few ? 84 : 68,
        gap: small ? 14 : few ? 34 : 18,
        head: 38,
      },
      who,
      flow,
    )
  }, [parts, ties, legs, width, small])
  const same = (l: Pair, [a, b]: Pair) => {
      const [x, y] = [a < 0 ? who : a, b < 0 ? who : b]
      return (l[0] === x && l[1] === y) || (l[0] === y && l[1] === x)
    },
    gone = at ?? [],
    now = gone.at(-1),
    here = now?.[1] ?? null
  const near = new Set(open == null ? [] : ties.flatMap(([a, b]) => (a === open ? [b] : b === open ? [a] : [])))
  const on = (i: number) => (open != null ? i === open || near.has(i) : lit ? lit.has(i) : false),
    led = open != null || !!lit
  return (
    <div className={`schematic${small ? ' small' : ''}${led ? ' led' : ''}`} aria-hidden={small || undefined}>
      <div ref={box} />
      <div className="circuit" style={{ width: s.w, height: s.h }}>
        <svg width={s.w} height={s.h} aria-hidden="true">
          {s.lines.map((l) => {
            const pair: Pair = [l.a, l.b],
              step = open == null && now && same(pair, now),
              been = open == null && gone.some((g) => same(pair, g)),
              live = open != null ? l.a === open || l.b === open : !gone.length && on(l.a) && on(l.b),
              way = step && (now![0] < 0 ? who : now![0]) !== l.a ? [...l.points].reverse() : l.points,
              d = trace(way),
              [x1, y1] = l.points[0]!,
              [x2, y2] = l.points.at(-1)!
            return (
              <g key={`${l.a} ${l.b}`} className={step ? 'now' : been ? 'been' : live ? 'on' : undefined}>
                <path d={d} />
                {step && <path key={gone.length} className="pulse" d={d} pathLength={1} />}
                <rect x={x1 - 2.5} y={y1 - 1.5} width="5" height="4" />
                <rect x={x2 - 2.5} y={y2 - 2.5} width="5" height="4" />
              </g>
            )
          })}
        </svg>
        {s.at.map((p, i) => {
          const m = parts[i],
            style = { left: p.x, top: p.y, width: p.w, height: p.h, '--row': p.row } as CSSProperties,
            state = `${on(i) || i === who ? ' lit' : ''}${open == null && here !== null && (here < 0 ? who : here) === i ? ' here' : ''}`
          if (!m)
            return (
              <div key={i} className={`module person${state}`} style={style}>
                <b>{person}</b>
              </div>
            )
          const lines = m.files.reduce((a, b) => a + b, 0),
            inside = (
              <>
                <b>{m.name}</b>
                {!small && (
                  <small>
                    {m.files.length > 1 && <span>{plural(m.files.length, 'file')}</span>}
                    <span>{plural(lines, 'line').replace(/^\d+/, count(lines))}</span>
                  </small>
                )}
                <Strip files={m.files} of={largest} />
              </>
            )
          return press ? (
            <button
              key={i}
              className={`module${state}`}
              style={style}
              aria-pressed={open === i}
              aria-label={`${m.name}${m.does ? `: ${m.does}` : ''}. ${plural(m.files.length, 'file')}, ${plural(lines, 'line')}`}
              title={m.does ?? undefined}
              onClick={() => press(i)}
            >
              {inside}
            </button>
          ) : (
            <div key={i} className={`module${state}`} style={style}>
              {inside}
            </div>
          )
        })}
      </div>
    </div>
  )
}
