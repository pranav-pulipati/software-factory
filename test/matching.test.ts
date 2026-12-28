import { test } from 'node:test'
import assert from 'node:assert/strict'
import { finds, fits } from '../ui/src/matching.ts'
import { beats, flowmap } from '../ui/src/flowmap.ts'
import type { Flow, FlowRow } from '../src/kernel/types.ts'

test('a name is found by its beginnings, by what is in it, and not by letters from anywhere', () => {
  assert.deepEqual(fits('req', 'Requirements')?.at, [0, 1, 2])
  assert.deepEqual(fits('bn', 'Bench Notebook')?.at, [0, 6])
  assert.deepEqual(fits('fmt', 'src/flowMapTest.ts')?.at, [4, 8, 11])
  assert.equal(fits('zq', 'Requirements'), null)
  assert.equal(fits('rs', 'Requirements'), null)
  assert.ok(fits('plan', 'Plan')!.score > fits('plan', 'src/airplane.ts')!.score)
})

test('a thing is also found by its kind', () => {
  assert.deepEqual(finds('file index.mjs', 'index.mjs', 'File')?.at, [0, 1, 2, 3, 4, 5, 6, 7, 8])
  assert.ok(finds('file index', 'src/index.mjs', 'File')!.score > finds('file', 'src/index.mjs', 'File')!.score)
  assert.equal(finds('file index.mjs', 'Requirements', 'View go to'), null)
  assert.equal(finds('file index.mjs', 'README.md', 'File'), null)
})

const row = (at: number, line: string | null, kind: FlowRow['kind']): FlowRow => ({
  at,
  line,
  kind,
  who: kind === 'worked' ? { kind: 'agent', name: '', role: 'builder' } : { kind: 'you', name: 'You' },
  what: '',
  session: null,
  commit: null,
})
test('work that goes on at the same time has lanes of its own, and a lane is used again after it', () => {
  const line = (id: string, from: number, to: number | null) => ({
    id,
    title: id,
    from,
    to,
    state: to === null ? ('open' as const) : ('done' as const),
    now: null,
  })
  const f: Flow = {
    now: 9000,
    waiting: [],
    more: 0,
    people: [],
    lines: [line('a', 1000, 4000), line('b', 2000, null), line('c', 5000, 6000)],
    rows: [
      row(6000, 'c', 'released'),
      row(5000, 'c', 'asked'),
      row(4000, 'a', 'released'),
      row(3000, 'a', 'worked'),
      row(2000, 'b', 'asked'),
      row(1000, 'a', 'asked'),
    ],
  }
  const m = flowmap(f)
  assert.deepEqual(
    m.strands.map((s) => [s.line.id, s.lane]),
    [
      ['a', 1],
      ['b', 2],
      ['c', 1],
    ],
  )
  // The newest is on top, what is finished ends below the line of now, what is open reaches it.
  const [a, b, c] = m.strands
  assert.ok(c!.to < a!.to && a!.to < a!.from)
  assert.equal(b!.to, m.now)
  assert.deepEqual(a!.stops.map((s) => s.tone), ['you', 'make', 'out']) // prettier-ignore
  const t = beats(a!.rows.map((i) => f.rows[i]!))
  assert.equal(t[0], 0)
  assert.equal(t.at(-1), 1)
})
