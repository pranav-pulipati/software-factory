/**
 * A QR code for a short address, up to 42 bytes: byte mode, error level M, versions 1 to 3 (ISO/IEC 18004).
 * Each row is an array of true for dark.
 */
const SIZES = [
  { data: 16, check: 10 },
  { data: 28, check: 16 },
  { data: 44, check: 26 },
]

const times = (a: number, b: number) => {
  let r = 0
  for (let i = 7; i >= 0; i--) {
    r = (r << 1) ^ ((r >> 7) * 0x11d)
    if ((b >> i) & 1) r ^= a
  }
  return r & 255
}
function remainder(data: number[], n: number): number[] {
  let g = [1]
  for (let i = 0, root = 1; i < n; i++, root = times(root, 2)) {
    const next = [...g, 0]
    g.forEach((c, k) => {
      next[k + 1]! ^= times(c, root)
    })
    g = next
  }
  const r = [...data, ...Array<number>(n).fill(0)]
  for (let i = 0; i < data.length; i++) {
    const f = r[i]!
    if (f)
      g.forEach((c, k) => {
        r[i + k]! ^= times(c, f)
      })
  }
  return r.slice(data.length)
}
const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
]
/** Long runs and blocks of one colour are hard to read: the mask with the fewest wins. */
function clutter(m: boolean[][]): number {
  let n = 0
  const size = m.length
  for (const at of [(a: number, b: number) => m[a]![b]!, (a: number, b: number) => m[b]![a]!])
    for (let a = 0; a < size; a++)
      for (let b = 1, run = 1; b <= size; b++) {
        if (b < size && at(a, b) === at(a, b - 1)) run++
        else {
          if (run >= 5) n += run - 2
          run = 1
        }
      }
  for (let r = 1; r < size; r++)
    for (let c = 1; c < size; c++) if (m[r]![c] === m[r - 1]![c] && m[r]![c] === m[r]![c - 1] && m[r]![c] === m[r - 1]![c - 1]) n += 3
  return n
}

export function qr(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)],
    v = SIZES.findIndex((s) => bytes.length <= s.data - 2)
  if (v < 0) throw new Error('Too long for this code')
  const { data, check } = SIZES[v]!,
    size = 21 + 4 * v
  const bits = [
    0,
    1,
    0,
    0,
    ...[...Array(8).keys()].map((i) => (bytes.length >> (7 - i)) & 1),
    ...bytes.flatMap((b) => [...Array(8).keys()].map((i) => (b >> (7 - i)) & 1)),
    0,
    0,
    0,
    0,
  ]
  const words = Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | b, 0))
  for (let i = 0; words.length < data; i++) words.push(i % 2 ? 0x11 : 0xec)
  const stream = [...words, ...remainder(words, check)].flatMap((b) => [...Array(8).keys()].map((i) => (b >> (7 - i)) & 1))
  const dark: (boolean | null)[][] = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null)),
    set = (r: number, c: number, on: boolean) => {
      if (r >= 0 && c >= 0 && r < size && c < size) dark[r]![c] = on
    }
  for (const [r, c] of [
    [3, 3],
    [3, size - 4],
    [size - 4, 3],
  ] as const)
    for (let y = -4; y <= 4; y++)
      for (let x = -4; x <= 4; x++) {
        const d = Math.max(Math.abs(x), Math.abs(y))
        set(r + y, c + x, d !== 2 && d !== 4)
      }
  if (v)
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(size - 7 + y, size - 7 + x, Math.max(Math.abs(x), Math.abs(y)) !== 1)
  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  const format = (mask: number) => {
    let rem = mask
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537)
    const f = ((mask << 10) | rem) ^ 0x5412,
      b = (i: number) => ((f >> i) & 1) === 1
    for (let i = 0; i < 6; i++) set(i, 8, b(i))
    set(7, 8, b(6))
    set(8, 8, b(7))
    set(8, 7, b(8))
    for (let i = 9; i < 15; i++) set(8, 14 - i, b(i))
    for (let i = 0; i < 8; i++) set(8, size - 1 - i, b(i))
    for (let i = 8; i < 15; i++) set(size - 15 + i, 8, b(i))
    set(size - 8, 8, true)
  }
  format(0)
  const path: [number, number][] = []
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5
    for (let i = 0; i < size; i++)
      for (const c of [right, right - 1]) {
        const r = up ? size - 1 - i : i
        if (dark[r]![c] === null) path.push([r, c])
      }
  }
  const drawn = MASKS.map((mask, n) => {
    format(n)
    path.forEach(([r, c], i) => {
      dark[r]![c] = (stream[i] === 1) !== mask(r, c)
    })
    return dark.map((row) => row.map((x) => x === true))
  })
  return drawn.reduce((best, m) => (clutter(m) < clutter(best) ? m : best))
}
