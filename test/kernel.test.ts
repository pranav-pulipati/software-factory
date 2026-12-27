import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Engine } from '../src/engine/engine.ts'
import { notify } from '../src/server/notify.ts'
import { Store } from '../src/kernel/store.ts'

const claim = (s: Store, p: string, id: string, task: string, file: string) => {
  s.putNode(p, { id, kind: 'claim', title: id, status: 'active' })
  s.link(p, 'cap', 'has-claim', id)
  s.link(p, task, 'implements', id)
  s.link(p, task, 'touches', `file:${file}`)
}
const proof = (s: Store, p: string, subject: string, pass = true) =>
  s.addEvidence({ project: p, subject, kind: 'claim', commit: 'abc', pass, summary: '', data: {}, artifacts: [] })

test('events are append-only and written with the state change', () => {
  const s = new Store(':memory:')
  const p = s.createProject('My App', 'idea').id
  assert.equal(s.events(p)[0]!.type, 'project.created')
  assert.throws(() => s.db.exec('DELETE FROM events'), /append-only/)
  assert.throws(() => s.db.exec("UPDATE events SET type='x'"), /append-only/)
  const before = s.events(p).length
  assert.throws(() =>
    s.tx(() => {
      s.putNode(p, { id: 'n', kind: 'task', title: 't', status: 'open' })
      throw new Error('boom')
    }),
  )
  assert.equal(s.node(p, 'n'), undefined)
  assert.equal(s.events(p).length, before)
})

test('claim state is derived from evidence and any change to behaviour expires all of it', () => {
  const s = new Store(':memory:')
  const p = s.createProject('x', '').id
  s.putNode(p, { id: 'cap', kind: 'capability', title: 'cap', status: 'active' })
  claim(s, p, 'a', 't1', 'src/a.ts')
  claim(s, p, 'b', 't2', 'src/b.ts')
  assert.equal(s.claimState(p, 'a'), 'unproven')
  proof(s, p, 'a', false)
  assert.equal(s.claimState(p, 'a'), 'refuted')
  proof(s, p, 'a')
  proof(s, p, 'b')
  assert.deepEqual(s.expireProof(p, ['src/a.ts'], 'edit').sort(), ['a', 'b']) // b may use a.ts without anyone having recorded it
  proof(s, p, 'a')
  proof(s, p, 'b')
  assert.deepEqual(s.expireProof(p, ['README.md', 'design/prototype.html'], 'docs'), [])
  assert.deepEqual(s.expireProof(p, ['content/page.md'], 'Markdown can be behaviour').sort(), ['a', 'b'])
  assert.deepEqual(s.productMap(p).counts, { unproven: 0, proven: 0, stale: 2, refuted: 0 })
})

test('projects are isolated from each other', () => {
  const s = new Store(':memory:')
  const a = s.createProject('a', '').id,
    b = s.createProject('b', '').id
  s.putNode(a, { id: 'n', kind: 'claim', title: 'secret', status: 'active' })
  proof(s, a, 'n')
  assert.equal(s.node(b, 'n'), undefined)
  assert.equal(s.claimState(b, 'n'), 'unproven')
  assert.equal(s.events(b).length, 1)
})

test('the owner is told once about each thing that needs them, and when something is delivered', async () => {
  const s = new Store(':memory:'),
    e = new Engine(s),
    sent: string[] = [],
    a = s.createProject('Notes <b>', '').id,
    deps = { store: s, engine: e } as any
  e.define('ask', async (c) => {
    await c.wait('answers:1')
  })
  e.define('bad', async (c) => {
    await c.step(
      'x',
      () => {
        throw new Error('it broke')
      },
      { attempts: 1 },
    )
  })
  e.recover()
  const stop = notify(
      deps,
      () => {},
      (t, b) => {
        sent.push(`${t} | ${b}`)
      },
      20,
    ),
    pause = () => new Promise((r) => setTimeout(r, 90))
  const asking = e.start(a, 'ask')
  await pause()
  s.emit(a, 'run.x')
  await pause()
  assert.equal(sent.length, 1)
  assert.match(sent[0]!, /^Notes b : .*to answer/)
  e.cancel(asking)
  await e.settled(e.start(a, 'bad'))
  await pause()
  assert.equal(sent.length, 2)
  assert.match(sent[1]!, /needs your guidance \| .*it broke/)
  s.emit(a, 'release.live', { title: 'Version 1' })
  assert.match(sent[2]!, /is live \| Version 1/)
  stop()
  // Nothing old is repeated after a restart.
  const again = notify(
    deps,
    () => {},
    (t) => {
      sent.push(t)
    },
    20,
  )
  s.emit(a, 'run.x')
  await pause()
  assert.equal(sent.length, 3)
  again()
})
