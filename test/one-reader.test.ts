import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Rehearsal } from '../src/factory/rehearsal.ts'

test('tests that pass after a hand-in was sent back start no second reader beside the first', async () => {
  let reads = 0
  const over = Promise.withResolvers<any>(),
    look = () => {
      reads++
      return over.promise
    }
  const repo = { dir: () => '/nowhere', commit: async () => {}, head: async (x?: string) => (x ? 'work' : 'main') },
    store = { node: () => ({ status: 'building', data: { claims: [] } }), setStatus: () => {} },
    place = { store, repo: () => repo, blueprint: () => ({ runtime: {} }) },
    checks = { buildAt: async () => ({ ok: false }) },
    gates = { held: new Map(), read: look },
    make = () => new Rehearsal(place as any, checks as any, gates as any),
    info = { signal: new AbortController().signal, run: 'r' } as any,
    passes = { name: 'change', description: '', input: {}, run: async () => ({ text: 'tests\nexit 0\n' }) } as any,
    task = { id: 't', instructions: '', sensitive: false } as any,
    trying = (r: Rehearsal) => r.whileTrying('p', info, task, { tell: () => {} } as any, passes, Promise.resolve())

  // Before any hand-in the early look begins with the first tests that pass, and only once.
  const fresh = make()
  await trying(fresh).run({}, info.signal)
  await trying(fresh).run({}, info.signal)
  assert.equal(reads, 1)

  // Handed in and sent back by a check while its reader still reads: the reader who reads goes on alone.
  reads = 0
  const sent = make(),
    counts = sent.afterwards('p t', look)
  await new Promise((ok) => setImmediate(ok))
  assert.equal(reads, 1)
  await trying(sent).run({}, info.signal)
  assert.equal(reads, 1)

  // The next hand-in waits for that reader, so that it can go on from what they know.
  let next = false
  const second = sent.afterwards('p t', async () => {
    next = true
    return { stops: [] } as any
  })
  await new Promise((ok) => setImmediate(ok))
  assert.equal(next, false)
  over.resolve({ stops: [] })
  await Promise.all([counts, second])
  assert.equal(next, true)
})
