import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDoubts } from '../src/server/inbox.ts'

test('a recommendation to release carries what is still open, and nothing that is settled', () => {
  const gate = (id: string, state: string, more: object = {}) => ({ id, state, mandatory: false, detail: '', commit: 'a', ...more }) as any,
    bug = (what: string) => ({ file: 'a.ts', line: 1, what })
  assert.deepEqual(openDoubts([gate('design', 'pass'), gate('strength', 'pass', { missed: [] })]), [])
  assert.deepEqual(
    openDoubts([
      gate('design', 'not-evaluated'),
      gate('strength', 'pass', { missed: [bug('< became <='), bug('0 became 1; the specification leaves this open')] }),
    ]),
    ['The design was not looked at since the last change.', 'One injected bug went unnoticed by the tests, so a real one could too.'],
  )
})
