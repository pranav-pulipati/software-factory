import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PART, stairs, TALL, towers } from '../ui/src/scene/layout.ts'

test('parts stand on stairs, no two in one place, and a long row is shared out evenly', () => {
  const layer = [0, 0, 0, 0, 0, 1, 1, 3],
    p = stairs(
      layer,
      [
        [0, 6],
        [2, 5],
        [6, 7],
      ],
      4,
    )
  assert.equal(p.rows.length, 4)
  const of = (r: number) => p.at.filter((a) => a.row === r)
  assert.deepEqual(
    [0, 1, 2, 3].map((r) => of(r).length),
    [3, 2, 2, 1],
  )
  for (const r of [0, 1, 2]) {
    const x = of(r)
      .map((a) => a.x)
      .sort((a, b) => a - b)
    x.slice(1).forEach((v, i) => assert.ok(v - x[i]! > PART.w, 'they do not touch'))
  }
  assert.ok(p.at[0]!.y > p.at[7]!.y && p.at[0]!.z < p.at[7]!.z, 'things come in at the top and the back')
  assert.ok(p.screen.z < p.at[0]!.z)
  assert.deepEqual(stairs(layer, [], 4), stairs(layer, [], 4))
})
test('each file is a tower as high as it is long, and all of them stay on their part', () => {
  for (const n of [1, 2, 5, 37, 60]) {
    const all = towers(
      Array.from({ length: n }, (_, i) => 1000 - i * 10),
      2000,
    )
    assert.equal(all.length, n)
    assert.equal(all[0]!.h, TALL / 2)
    for (const t of all) {
      assert.ok(Math.abs(t.x) + t.side / 2 <= PART.w / 2, `${n} beside each other`)
      assert.ok(Math.abs(t.z) + t.side / 2 <= PART.d / 2, `${n} behind each other`)
    }
  }
})
