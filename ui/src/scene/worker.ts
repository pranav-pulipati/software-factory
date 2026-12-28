import { World } from './world.ts'
import type { Built, Look } from './world.ts'
import type { Pair } from './layout.ts'

/** What the page says to the picture. Everything but the first word is about the picture `id`. */
export type Said = { id: number } & (
  | { do: 'make'; canvas: OffscreenCanvas; built: Built; still: boolean; size: [number, number, number] }
  | { do: 'look'; look: Look; ties: Pair[] }
  | { do: 'size'; size: [number, number, number] }
  | { do: 'room'; px: number }
  | { do: 'shots'; shots: [ImageBitmap | null, ImageBitmap | null] }
  | { do: 'turn'; dx: number; dy: number }
  | { do: 'under'; x: number; y: number; ask: number }
  | { do: 'sight'; seen: boolean }
  | { do: 'wake' | 'end' }
)
/** What the picture answers. */
export type Heard = { id: number } & ({ at: { x: number; y: number }[] } | { ask: number; part: number | null } | { failed: true })

const worlds = new Map<number, World>(),
  say = (m: Heard) => (postMessage as (m: Heard) => void)(m)

/** The picture is drawn here, beside the page: making its light and its materials ready takes a second on some machines, and the page must not stand still for it. */
addEventListener('message', ({ data: m }: MessageEvent<Said>) => {
  if (m.do === 'make') {
    try {
      const w = new World(m.canvas, m.built, m.still, (at) => say({ id: m.id, at }))
      worlds.set(m.id, w)
      m.canvas.addEventListener('webglcontextlost', () => say({ id: m.id, failed: true }))
      w.size(...m.size)
    } catch {
      say({ id: m.id, failed: true })
    }
    return
  }
  const w = worlds.get(m.id)
  if (!w) return
  if (m.do === 'look') w.look(m.look, m.ties)
  else if (m.do === 'size') w.size(...m.size)
  else if (m.do === 'room') w.room(m.px)
  else if (m.do === 'shots') w.shots(...m.shots)
  else if (m.do === 'turn') w.turn(m.dx, m.dy)
  else if (m.do === 'under') say({ id: m.id, ask: m.ask, part: w.under(m.x, m.y) })
  else if (m.do === 'sight') w.sight(m.seen)
  else if (m.do === 'wake') w.wake()
  else {
    worlds.delete(m.id)
    w.dispose()
  }
})

// Once, unseen: the graphics chip keeps what it made ready, so the first picture somebody opens is there sooner.
try {
  const w = new World(new OffscreenCanvas(8, 8), { files: [[1]], layer: [0], ties: [], most: 1, screen: false }, true, () => {})
  w.size(8, 8, 1)
  w.look({ route: [], gone: 0, lit: null, open: null }, [])
  setTimeout(() => w.dispose(), 3000)
} catch {
  // Nothing can be drawn in space here; the page is told when it asks.
}
