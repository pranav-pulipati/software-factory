import test from 'node:test'
import assert from 'node:assert/strict'
import { tally } from '../ui/src/tally.ts'
import type { ReelStep } from '../src/kernel/types.ts'

test('a crowd of requests is told in words: how many got something, whether twice, and how many went without', () => {
  const step = (what: string, output: string, crowd: ReelStep['crowd']): ReelStep => ({ kind: 'ask', at: 0, what, output, crowd }),
    id = (n: number) => ({ got: 'some' as const, id: String(n) }),
    none = { got: 'none' as const }
  const say = (s: ReelStep) => tally(s).map((t) => `${t.n} ${t.text}`)
  assert.deepEqual(say(step('POST /queues/crowd-0/lease', '{"job":{"id":"1"}}', [id(1), id(2), none, none, none])), [
    '2 got a job, no two the same',
    '3 found nothing left to get',
  ])
  assert.deepEqual(say(step('POST /queues/crowd-0/lease', '{"job":{"id":"1"}}', [id(1), id(1), id(2)])), [
    '3 got jobs',
    '1 got a job another one had',
  ])
  assert.deepEqual(say(step('POST /accounts', '{"id":"1"}', [id(1), { got: 'no' }])), ['1 got an account', '1 was refused'])
  assert.deepEqual(say(step('GET /health', 'ok', [{ got: 'some' }, { got: 'some' }])), ['2 were answered'])
})
