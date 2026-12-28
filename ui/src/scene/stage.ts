import type { Heard, Said } from './worker.ts'
import type { Built, Look } from './world.ts'
import type { Pair } from './layout.ts'

type Without<T> = T extends unknown ? Omit<T, 'id'> : never
type Place = (at: { x: number; y: number }[]) => void

/** One worker draws every picture. It is started when this file is loaded, so that it is ready when the first page asks. */
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
  open = new Map<number, Stage>()
let last = 0
worker.addEventListener('message', ({ data }: MessageEvent<Heard>) => open.get(data.id)?.heard(data))
worker.addEventListener('error', () => [...open.values()].forEach((s) => s.fail()))

/** The page's side of a picture that is drawn in the worker. */
export class Stage {
  #id = ++last
  #asks = new Map<number, (part: number | null) => void>()
  #ask = 0
  #place: Place
  readonly fail: () => void
  constructor(canvas: HTMLCanvasElement, built: Built, still: boolean, size: [number, number], place: Place, fail: () => void) {
    this.#place = place
    this.fail = fail
    const off = canvas.transferControlToOffscreen()
    open.set(this.#id, this)
    this.#say({ do: 'make', canvas: off, built, still, size: [...size, devicePixelRatio] }, [off])
  }
  #say(m: Without<Said>, take: Transferable[] = []) {
    worker.postMessage({ ...m, id: this.#id }, take)
  }
  heard(m: Heard) {
    if ('at' in m) this.#place(m.at)
    else if ('failed' in m) this.fail()
    else {
      this.#asks.get(m.ask)?.(m.part)
      this.#asks.delete(m.ask)
    }
  }
  look(look: Look, ties: Pair[]) {
    this.#say({ do: 'look', look, ties })
  }
  size(w: number, h: number) {
    this.#say({ do: 'size', size: [w, h, devicePixelRatio] })
  }
  room(px: number) {
    this.#say({ do: 'room', px })
  }
  shots(begin: ImageBitmap | null, end: ImageBitmap | null) {
    this.#say(
      { do: 'shots', shots: [begin, end] },
      [begin, end].filter((b) => b !== null),
    )
  }
  turn(dx: number, dy: number) {
    this.#say({ do: 'turn', dx, dy })
  }
  /** The part under a point of the picture. */
  under(x: number, y: number) {
    const ask = ++this.#ask
    return new Promise<number | null>((ok) => {
      this.#asks.set(ask, ok)
      this.#say({ do: 'under', x, y, ask })
    })
  }
  sight(seen: boolean) {
    this.#say({ do: 'sight', seen })
  }
  wake() {
    this.#say({ do: 'wake' })
  }
  end() {
    open.delete(this.#id)
    this.#say({ do: 'end' })
  }
}
