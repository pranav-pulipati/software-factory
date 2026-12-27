import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ENOUGH, fit, harder, LADDERS, weigh, type Outcome, type Weight } from '../src/factory/fitting.ts'
import type { Role } from '../src/kernel/types.ts'

const now = Date.now(),
  came = (spec: string, held: number, of: number, costUsd: number, weight: Weight = 'usual', role: Role = 'builder', at = now): Outcome[] =>
    Array.from({ length: of }, (_, n) => ({ role, weight, spec, held: n < held, costUsd, at }))
const usual = { promises: 5 },
  low = 'claude:opus@low',
  medium = 'claude:opus@medium',
  high = 'claude:opus@high'

test('a task is weighed by facts, and what is not known is not taken for small', () => {
  assert.equal(weigh({ words: 60, promises: 1 }).weight, 'light')
  assert.equal(weigh({ words: 60, promises: 1, careful: true }).weight, 'usual')
  assert.equal(weigh({}).weight, 'usual')
  assert.match(weigh({ words: 12 }).because, /few words/)
  assert.equal(weigh({ words: 12 }).weight, 'usual', 'a short request is not a small one')
  assert.equal(weigh({ whole: true }).weight, 'heavy')
  assert.equal(weigh({ promises: 12 }).weight, 'heavy')
  assert.equal(weigh({ lines: 5000, careful: true }).weight, 'heavy')
})
test('light work begins low, and whatever can do harm never does', () => {
  assert.equal(fit('builder', { words: 60 }).spec, low)
  assert.equal(fit('builder', usual).spec, medium)
  assert.equal(fit('builder', { words: 60, careful: true }).spec, medium)
  assert.equal(fit('reviewer', { lines: 10, careful: true }).spec, medium)
  assert.equal(fit('helper', { careful: true }).spec, 'claude:sonnet@medium')
})
test('work that is sent back gets more, up to the most there is', () => {
  assert.deepEqual(
    [1, 2, 3].map((refused) => fit('builder', { words: 60, refused }).spec),
    [medium, high, high],
  )
  assert.equal(fit('builder', { ...usual, refused: 1 }).basis, 'raised')
  assert.equal(fit('qa', { refused: 1 }).spec, medium)
})
test('what came of earlier work moves the start: quality first, then cost', () => {
  assert.equal(fit('builder', usual, came(medium, 5, ENOUGH, 1), undefined, now).spec, high, 'wrong too often')
  assert.equal(
    fit('builder', usual, [...came(medium, 20, 20, 1), ...came(low, 20, 20, 0.5)], undefined, now).spec,
    low,
    'as good and cheaper',
  )
  assert.equal(
    fit('builder', usual, [...came(medium, 20, 20, 1), ...came(low, 16, 20, 0.1)], undefined, now).spec,
    medium,
    'cheaper and worse does not win',
  )
  assert.equal(
    fit('builder', { ...usual, careful: true }, [...came(medium, 20, 20, 1), ...came(low, 20, 20, 0.5)], undefined, now).spec,
    medium,
    'not where it could do harm',
  )
  assert.equal(
    fit('builder', usual, came(medium, 5, ENOUGH, 1, 'light'), undefined, now).spec,
    medium,
    'other work says nothing about this',
  )
  assert.equal(
    fit('builder', usual, came(medium, 5, ENOUGH, 1, 'usual', 'builder', now - 100 * 86400_000), undefined, now).spec,
    medium,
    'nor does last season',
  )
})
test('the lower step is tried now and then, and never on a whole product or where harm could be done', () => {
  const some = came(medium, 3, 3, 1)
  assert.deepEqual([fit('builder', usual, some, undefined, now).spec, fit('builder', usual, some, undefined, now).basis], [low, 'tried'])
  assert.equal(fit('builder', usual, some.slice(1), undefined, now).spec, medium)
  assert.equal(fit('builder', { ...usual, careful: true }, some, undefined, now).spec, medium)
  assert.equal(fit('builder', { whole: true }, came(medium, 3, 3, 1, 'heavy'), undefined, now).spec, medium)
})
test('what an exam found best is where work begins, and nobody at work changes the model', () => {
  assert.equal(fit('qa', {}, [], medium).spec, medium)
  assert.equal(harder('builder', low), medium)
  assert.equal(harder('builder', high), null)
  assert.equal(harder('qa', 'claude:sonnet@medium'), null)
})
test('whoever decides, builds or judges a product is Opus at every step', () => {
  for (const role of ['architect', 'designer', 'builder', 'engineer', 'referee', 'reviewer', 'security'] as const)
    for (const s of LADDERS[role].steps) assert.match(s, /^claude:opus@/)
})
