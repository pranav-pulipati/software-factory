import test from 'node:test'
import assert from 'node:assert/strict'
import { schematic, trace } from '../ui/src/schematic.ts'
import type { Pair } from '../ui/src/schematic.ts'

const size = { most: 4, least: 120, wide: 180, high: 70, gap: 20 }
/** A few drawings that are the same every time. */
function some(n: number, seed: number): Pair[] {
  const out: Pair[] = []
  let s = seed
  for (let i = 0; i < n * 2; i++) {
    s = (s * 1103515245 + 12345) % 2147483648
    const a = s % n
    s = (s * 1103515245 + 12345) % 2147483648
    if (a !== s % n) out.push([a, s % n])
  }
  return out
}
test('no part covers another, and no line runs through a part or outside the sheet', () => {
  for (const n of [1, 2, 7, 21])
    for (const seed of [1, 2, 3, 4, 5])
      for (const width of [300, 700, 1100]) {
        const ties = some(n, seed),
          s = schematic(n, ties, [], width, size, null, seed % 2 ? null : Array.from({ length: n }, (_, i) => i))
        assert.equal(s.at.length, n)
        s.at.forEach((p, i) => {
          assert.ok(p.x >= -1 && p.x + p.w <= s.w + 1, `${n} ${seed} ${width}: part ${i} stays on the sheet`)
          s.at.slice(i + 1).forEach((q) => assert.ok(p.y !== q.y || p.x + p.w <= q.x + 1 || q.x + q.w <= p.x + 1))
        })
        for (const l of s.lines)
          l.points.slice(1).forEach(([x2, y2], k) => {
            const [x1, y1] = l.points[k]!
            assert.ok(x1 === x2 || y1 === y2, 'lines only run straight')
            for (const p of s.at)
              assert.ok(
                Math.max(x1, x2) <= p.x || Math.min(x1, x2) >= p.x + p.w || Math.max(y1, y2) <= p.y || Math.min(y1, y2) >= p.y + p.h,
                `${n} ${seed} ${width}: a line runs through a part`,
              )
          })
      }
})
test('what is used lies below whoever uses it, implied lines are left out, and lines that are asked for are drawn', () => {
  const ties: Pair[] = [
    [0, 1],
    [1, 2],
    [0, 2],
  ]
  const s = schematic(3, ties, [], 800, size)
  assert.ok(s.at[0]!.y < s.at[1]!.y && s.at[1]!.y < s.at[2]!.y)
  assert.deepEqual(s.lines.map((l) => `${l.a}${l.b}`).sort(), ['01', '12'])
  assert.deepEqual(
    schematic(3, ties, [[2, 0]], 800, size)
      .lines.map((l) => `${l.a}${l.b}`)
      .sort(),
    ['01', '02', '12'],
  )
})
test('parts that use each other can be drawn, whoever comes first stands alone at the top, and a row never holds too many', () => {
  const s = schematic(
    9,
    [
      [0, 1],
      [1, 0],
      [1, 2],
      [2, 1],
    ],
    [[8, 0]],
    900,
    size,
    8,
  )
  assert.equal(s.at.filter((p) => p.row === 0).length, 1)
  assert.equal(s.at[8]!.row, 0)
  for (const r of new Set(s.at.map((p) => p.row))) assert.ok(s.at.filter((p) => p.row === r).length <= size.most)
})
test('with an order, parts fill the rows in it, and two beside each other are joined from below', () => {
  const s = schematic(
    5,
    some(4, 7),
    [
      [4, 0],
      [0, 1],
      [1, 2],
      [2, 3],
    ],
    900,
    { ...size, most: 3, head: 40 },
    4,
    [0, 1, 2, 3],
  )
  assert.deepEqual(
    s.at.map((p) => p.row),
    [1, 1, 1, 2, 0],
  )
  const l = s.lines.find((x) => x.a + x.b === 1)!
  assert.ok(l.points.every(([, y]) => y >= s.at[0]!.y + s.at[0]!.h))
  for (const x of s.lines) for (const [, y] of x.points) assert.ok(y <= s.h)
  assert.equal(s.at[4]!.h, 40)
})
test('a corner is round and stays between its ends', () => {
  assert.equal(
    trace([
      [0, 0],
      [0, 20],
      [30, 20],
    ]),
    'M0 0L0 15Q0 20 5 20L30 20',
  )
})
