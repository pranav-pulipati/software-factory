import { test } from 'node:test'
import assert from 'node:assert/strict'
import { differences } from '../ui/src/difference.ts'

test('of two answers only what differs is told, by the name of what it belongs to', () => {
  const gas = (payerId: number, status: string, why: string[]) =>
    JSON.stringify({
      repeats: [
        { id: 1, title: 'Gas', amount: 900, payerId, status, pauseReasons: why, createdAt: Date.now() + payerId },
        { id: 2, title: 'Rent', payerId: 1, status: 'active' },
      ],
    })
  assert.deepEqual(differences(gas(3, 'paused', ['payer_left']), gas(1, 'active', [])), [
    { of: 'Gas', what: 'payer id', was: '3', now: '1' },
    { of: 'Gas', what: 'status', was: 'paused', now: 'active' },
    { of: 'Gas', what: 'pause reasons', was: 'payer left', now: 'none' },
  ])
})
test('something that is gone is named, and what cannot be compared is left alone', () => {
  assert.deepEqual(differences('[{"id":1,"name":"A"}]', '[{"id":1,"name":"A"},{"id":2,"name":"B"}]'), [
    { of: 'B', what: '', was: 'missing', now: 'there' },
  ])
  assert.deepEqual(differences('not json', '{}'), [])
  assert.deepEqual(differences('{"a":1}', '{"a":1}'), [])
  const many = (n: number) => JSON.stringify(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i + n])))
  assert.deepEqual(differences(many(0), many(1)), [], 'too much of it is another')
})
test('what the statement speaks of comes alone, and parts without a name are called by whom they belong to', () => {
  const x = (gas: string, value: number) =>
    JSON.stringify([
      { id: 1, title: 'Gas', status: gas },
      { id: 2, title: 'Power', parts: [{ memberId: 3, value }] },
    ])
  assert.deepEqual(differences(x('a', 1), x('b', 2), 'Power is shared exactly'), [{ of: 'member 3', what: 'value', was: '1', now: '2' }])
})
