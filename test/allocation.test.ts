import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choose, ENOUGH, type Trial } from '../src/factory/allocation.ts'

const now = Date.now(),
  sat = (spec: string, passes: number, of: number, costUsd: number, over: Partial<Trial> = {}): Trial[] =>
    Array.from({ length: of }, (_, n) => ({
      need: 'qa',
      spec,
      item: `q${n}`,
      pass: n < passes,
      detail: '',
      costUsd,
      seconds: 1,
      at: now,
      ...over,
    }))
const pick = (t: Trial[], usable?: (s: string) => boolean) => {
  const c = choose(t, 'qa', 'claude:small', usable, now)
  return [c.spec, c.basis]
}

test('a model is chosen by how it did, quality first, and among equals by what a right answer costs', () => {
  assert.deepEqual(pick([]), ['claude:small', 'assumed'])
  assert.deepEqual(
    pick([...sat('claude:small', 20, 30, 0.01), ...sat('claude:large', 29, 30, 0.2)]),
    ['claude:large', 'measured'],
    'cheap and worse does not win',
  )
  assert.deepEqual(
    pick([...sat('claude:small', 29, 30, 0.01), ...sat('claude:large', 30, 30, 0.2)]),
    ['claude:small', 'measured'],
    'as good and cheaper does',
  )
  assert.deepEqual(pick([...sat('claude:small', 28, 30, 0.01), ...sat('claude:large', 30, 30, 0.2)]), ['claude:large', 'measured'])
  assert.deepEqual(
    pick([...sat('claude:small', 25, 30, 0.01), ...sat('other:new', 30, 30, 0.02), ...sat('claude:large', 30, 30, 0.2)]),
    ['other:new', 'measured'],
    'whoever makes it',
  )
})
test('several sittings count together', () => {
  const small = [...sat('claude:small', 30, 30, 0.01), ...sat('claude:small', 20, 30, 0.01)],
    large = [...sat('claude:large', 29, 30, 0.2), ...sat('claude:large', 29, 30, 0.2)]
  assert.deepEqual(pick([...small, ...large]), ['claude:large', 'measured'], 'one lucky sitting does not decide')
  assert.equal(choose([...small, ...large], 'qa', 'claude:small', undefined, now).standings[0]!.asked, 60)
})
test('results that prove nothing change nothing', () => {
  const large = sat('claude:large', 30, 30, 0.2),
    small = sat('claude:small', 1, 30, 0.01)
  assert.deepEqual(pick([...small.slice(0, ENOUGH - 1), ...large]), ['claude:small', 'assumed'], 'too few questions')
  assert.deepEqual(
    pick([...small, ...large.map((t) => ({ ...t, item: `other ${t.item}` }))]),
    ['claude:small', 'assumed'],
    'not the same questions',
  )
  assert.deepEqual(pick([...small, ...large.map((t) => ({ ...t, need: 'builder' }))]), ['claude:small', 'assumed'], 'another kind of work')
  assert.deepEqual(
    pick([...small, ...large.map((t) => ({ ...t, at: now - 100 * 86400_000 }))]),
    ['claude:small', 'assumed'],
    'too long ago',
  )
  assert.deepEqual(
    pick([...small, ...large], (s) => s !== 'claude:large'),
    ['claude:small', 'assumed'],
    'not to be had here',
  )
})
