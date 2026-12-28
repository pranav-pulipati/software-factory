import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { plural } from './format.ts'
import { still } from './reel.tsx'
import { Stage } from './scene/stage.ts'
import type { Pair } from './scene/layout.ts'

export interface MachinePart {
  name: string
  does: string | null
  files: number[]
  /** 0 is where things come in. */ layer: number
}
/** What a screen shows: a picture, or for a product without pages what was asked and answered. */
export interface Shot {
  src?: string | undefined
  ask?: string
  answer?: string
}
function printed(ask: string, answer: string): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 1280
  c.height = 800
  const g = c.getContext('2d')!,
    wide = 46,
    fold = (t: string) => t.split('\n').flatMap((l) => l.match(new RegExp(`.{1,${wide}}`, 'g')) ?? [''])
  g.fillStyle = '#101114'
  g.fillRect(0, 0, 1280, 800)
  g.font = "500 42px 'Source Code Pro Variable', monospace"
  g.fillStyle = '#ffffff'
  const top = fold(ask).slice(0, 3)
  top.forEach((l, i) => g.fillText(l, 56, 96 + i * 58))
  g.fillStyle = '#a4d9e8'
  fold(answer)
    .slice(0, 11 - top.length)
    .forEach((l, i) => g.fillText(l, 56, 128 + (top.length + i) * 58))
  return c
}
const drawn = (s: Shot | undefined) =>
  new Promise<HTMLImageElement | HTMLCanvasElement | null>((ok) => {
    if (!s?.src) return ok(s?.ask ? printed(s.ask, s.answer ?? '') : null)
    const i = new Image()
    i.onload = () => ok(i)
    i.onerror = () => ok(null)
    i.src = s.src
  })
/** Upside down, as the graphics chip reads it. */
const picture = async (s: Shot | undefined) => {
  const i = await drawn(s)
  return i && createImageBitmap(i, { imageOrientation: 'flipY' }).catch(() => null)
}
let canvases = 0
/** The product as a machine: its parts as blocks on stairs, their files as towers on them, and the way of an action as a light that runs through. `fail` is called where nothing can be drawn in space. */
export default function Machine({
  parts,
  ties,
  route,
  gone,
  lit,
  open,
  press,
  shots,
  screen,
  flow,
  room = 0,
  fail,
}: {
  parts: MachinePart[]
  ties: Pair[]
  route: Pair[]
  gone: number
  lit: Set<number> | null
  open: number | null
  press: (part: number) => void
  /** What the product showed when the action began, and when it was over. */ shots?: [Shot, Shot]
  screen: boolean
  /** The order in which the parts take their turns. They fill the rows in it, where that says more than their layers. */ flow?: number[]
  /** How much of its right side something else covers. */ room?: number
  fail: () => void
}) {
  const box = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    names = useRef<HTMLDivElement>(null),
    world = useRef<Stage>(null),
    [most, setMost] = useState(0),
    [over, setOver] = useState<number | null>(null),
    /** Counts the points asked about, so that a late answer is not taken for the newest. */ asked = useRef(0),
    held = useRef<{ x: number; y: number; far: number } | null>(null)
  useEffect(() => {
    const e = box.current!,
      fit = () => setMost(e.clientWidth < 620 ? 2 : parts.length > 12 ? 6 : e.clientWidth < 900 || parts.length < 6 ? 3 : 4),
      o = new ResizeObserver(() => {
        fit()
        world.current?.size(e.clientWidth, e.clientHeight)
      })
    o.observe(e)
    return () => o.disconnect()
  }, [parts])
  const fresh = useMemo(() => ++canvases, [parts, most, screen])
  useEffect(() => {
    if (!most) return
    delete box.current!.dataset['drawn']
    let w: Stage
    try {
      w = new Stage(
        canvas.current!,
        {
          files: parts.map((p) => p.files),
          layer: parts.map((p, i) => (flow ? Math.floor(flow.indexOf(i) / most) : p.layer)),
          ties: [...ties, ...route],
          most,
          screen,
        },
        still(),
        [box.current!.clientWidth, box.current!.clientHeight],
        (at) => {
          if (box.current) box.current.dataset['drawn'] = 'yes'
          at.forEach((p, i) => {
            const e = names.current?.children[i] as HTMLElement | undefined
            if (e) e.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, 0)`
          })
        },
        fail,
      )
    } catch {
      return fail()
    }
    world.current = w
    w.look({ route, gone, lit, open }, ties)
    const seen = new IntersectionObserver(([x]) => w.sight(!!x?.isIntersecting && !document.hidden)),
      hidden = () => w.sight(!document.hidden),
      c = canvas.current!
    seen.observe(c)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      seen.disconnect()
      document.removeEventListener('visibilitychange', hidden)
      world.current = null
      w.end()
    }
  }, [parts, most, screen])
  useEffect(() => world.current?.look({ route, gone, lit, open }, ties), [route, gone, lit, open])
  useEffect(() => world.current?.room(room), [room, most, parts, screen])
  useEffect(() => {
    let on = true
    void Promise.all([picture(shots?.[0]), picture(shots?.[1])]).then(([a, b]) => on && world.current?.shots(a, b))
    return () => {
      on = false
    }
  }, [shots?.[0].src, shots?.[1].src, shots?.[0].ask, shots?.[1].ask, most, parts])
  const at = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect()
    return world.current?.under(e.clientX - r.left, e.clientY - r.top) ?? Promise.resolve(null)
  }
  return (
    <div className="machine" ref={box}>
      {/* A new picture needs a new canvas: one that was given up cannot be drawn on again. */}
      <canvas
        key={fresh}
        ref={canvas}
        aria-hidden="true"
        className={over !== null ? 'over' : undefined}
        onPointerDown={(e) => {
          held.current = { x: e.clientX, y: e.clientY, far: 0 }
          asked.current++
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const h = held.current
          world.current?.wake()
          if (!h) {
            const mine = ++asked.current
            return void at(e).then((n) => mine === asked.current && setOver(n))
          }
          const dx = e.clientX - h.x,
            dy = e.clientY - h.y
          held.current = { x: e.clientX, y: e.clientY, far: h.far + Math.abs(dx) + Math.abs(dy) }
          world.current?.turn(dx, e.pointerType === 'touch' ? 0 : dy)
        }}
        onPointerUp={(e) => {
          const h = held.current,
            still = h && h.far < 6
          held.current = null
          if (still) void at(e).then((n) => n !== null && press(n))
        }}
        onPointerCancel={() => (held.current = null)}
        onPointerLeave={() => {
          asked.current++
          setOver(null)
        }}
      />
      <div className={`machine-names${lit || open !== null || gone > 0 ? ' led' : ''}`} ref={names}>
        {parts.map((p, i) => {
          const lines = p.files.reduce((a, b) => a + b, 0),
            here = open === i || (open === null && gone > 0 && route[gone - 1]?.[1] === i)
          return (
            <button
              key={p.name + i}
              className={`quiet${here ? ' here' : lit?.has(i) ? ' lit' : ''}${over === i ? ' over' : ''}`}
              aria-pressed={open === i}
              aria-label={`${p.name}${p.does ? `: ${p.does}` : ''}. ${plural(p.files.length, 'file')}, ${plural(lines, 'line')}`}
              onClick={() => press(i)}
            >
              <b>{p.name}</b>
            </button>
          )
        })}
      </div>
    </div>
  )
}
