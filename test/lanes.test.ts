import test from 'node:test'
import assert from 'node:assert/strict'
import { lanes } from '../ui/src/lanes.ts'
import type { Worked } from '../ui/src/lanes.ts'

const min = 60_000,
  who = (
    id: string,
    role: string,
    started: number,
    ended: number | null,
    parent: string | null = null,
    usual: number | null = null,
  ): Worked => ({
    id,
    role,
    parent,
    started: started * min,
    ended: ended === null ? null : ended * min,
    usual,
  })
test('every agent keeps one lane, and only two of a kind at once need two', () => {
  const l = lanes(
    [
      who('q', 'qa', 0, 2),
      who('b', 'builder', 0, 9),
      who('r', 'reviewer', 4, 5, 'b'),
      who('s', 'reviewer', 7, 8, 'b'),
      who('t', 'qa', 1, 3),
    ],
    900,
    9 * min,
  )
  assert.deepEqual(
    l.lanes.map((x) => x.role),
    ['qa', 'builder', 'qa', 'reviewer'],
  )
  assert.deepEqual(l.lanes[3]!.ids, ['r', 's'])
  assert.equal(l.now, null)
  for (const b of l.bars) assert.ok(b.x >= 0 && b.x + b.w <= 901)
})
test('a line leads from whoever asked, or from what was finished before', () => {
  const l = lanes([who('a', 'architect', 0, 3), who('b', 'builder', 3, 9), who('r', 'reviewer', 5, 6, 'b')], 900, 9 * min)
  assert.deepEqual(l.links, [
    { from: 0, to: 1, down: false },
    { from: 1, to: 2, down: true },
  ])
})
test('whoever is at work reaches up to now, and what is still to come is only drawn when it is known from before', () => {
  const l = lanes([who('q', 'qa', 0, 2), who('b', 'builder', 0, null, null, 8 * min), who('r', 'reviewer', 3, null, 'b')], 900, 4 * min),
    of = (i: number) => l.bars.find((b) => b.i === i)!
  assert.ok(Math.abs(of(1).x + of(1).w - l.now!) < 1)
  assert.ok(of(1).ahead > 0 && of(1).x + of(1).w + of(1).ahead <= 901)
  assert.equal(of(2).ahead, 0)
  assert.equal(of(0).ahead, 0)
})
test('a night without work is short, and is named', () => {
  const l = lanes([who('a', 'architect', 0, 5), who('b', 'builder', 600, 605)], 900, 605 * min)
  assert.equal(l.breaks[0]!.ms, 595 * min)
  assert.ok(l.bars[1]!.x - (l.bars[0]!.x + l.bars[0]!.w) < 40)
  assert.ok(l.marks.every((m) => m.x > 0 && m.x < 900))
})
test('one agent, a moment ago, in little room', () => {
  const l = lanes([who('a', 'architect', 0, null)], 200, 1000)
  assert.equal(l.bars.length, 1)
  assert.ok(l.bars[0]!.w >= 9 && l.bars[0]!.x + l.bars[0]!.w <= 200)
})
