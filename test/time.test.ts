import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pieces } from '../src/server/time.ts'

const M = 60_000
test('work side by side counts once, short breaks belong to it, and long ones end it', () => {
  assert.deepEqual(
    pieces(
      [
        { started: 0, ended: 10 * M },
        { started: 2 * M, ended: 5 * M },
        { started: 12 * M, ended: 14 * M },
        { started: 30 * M, ended: null },
      ],
      33 * M,
    ),
    [
      [0, 14 * M],
      [30 * M, 33 * M],
    ],
  )
  assert.deepEqual(pieces([], 5), [])
})
