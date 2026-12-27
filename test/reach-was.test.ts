import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ReelStep } from '../src/kernel/types.ts'
import { askedFor, differing } from '../src/factory/reach.ts'

const ask = (what: string, code: number, output = ''): ReelStep => ({ kind: 'ask', at: 0, what, code, output }),
  hold: ReelStep = { kind: 'hold', at: 0, what: 'x' }

test('beside the new version stands the answer that differs, not the last one that was asked', () => {
  const before = [ask('POST /jobs', 201), hold, ask('GET /jobs/1', 404), ask('GET /jobs/5', 200, '{"at":17}'), hold],
    after = [ask('POST /jobs', 201), hold, ask('GET /jobs/1', 200, 'done'), ask('GET /jobs/5', 200, '{"at":99}'), hold]
  const a = askedFor(before, 4),
    b = askedFor(after, 4)
  assert.deepEqual(
    a.map((x) => x.what),
    ['GET /jobs/1', 'GET /jobs/5'],
    'what an earlier statement asked is not part of it',
  )
  assert.deepEqual(
    differing(a, b)!.map((x) => x.code),
    [404, 200],
  )
})
test('another time or id is no difference, another word is', () => {
  assert.equal(differing([ask('GET /a', 200, '{"at":17}')], [ask('GET /a', 200, '{"at":99}')]), null)
  assert.equal(
    differing([ask('GET /a', 200, 'paused 1'), ask('GET /b', 200, 'x')], [ask('GET /b', 200, 'x'), ask('GET /a', 200, 'active 2')])![1]
      .output,
    'active 2',
  )
})
