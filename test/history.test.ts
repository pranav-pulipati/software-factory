import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/kernel/store.ts'
import { history } from '../src/server/history.ts'
import { countsOf, endingPromises, waitingPromises } from '../src/server/views.ts'

test('the past of a product counts each version by itself', () => {
  const dir = mkdtempSync(join(tmpdir(), 'past-')),
    s = new Store(join(dir, 'x.db')),
    p = s.createProject('X', 'x').id
  const release = (v: number, at: number) => {
    s.putNode(p, {
      id: `release-${v}`,
      kind: 'release',
      title: `Version ${v}`,
      status: v === 2 ? 'live' : 'previous',
      data: { version: v, commit: `c${v}`, url: null, notes: '' },
    })
    s.run('UPDATE nodes SET created=? WHERE project=? AND id=?', at, p, `release-${v}`)
  }
  const tried = (commit: string, subject: string, pass: boolean, at: number) => {
    s.addEvidence({ project: p, subject, kind: 'claim', commit, pass, summary: '', data: {}, artifacts: [] })
    s.run('UPDATE evidence SET ts=? WHERE ts>?', at, 1e6)
  }
  release(1, 1000)
  release(2, 5000)
  tried('c1', 'a', true, 900)
  tried('c1', 'a', true, 2000)
  tried('c2', 'a', true, 4900)
  tried('c2', 'b', true, 4950)
  tried('c2', 'b', false, 6000)
  const h = history({ store: s } as never, p)
  assert.deepEqual(
    h.map((v) => [v.version, v.promises, v.tries, v.failed, v.until]),
    [
      [2, 2, 1, 1, null],
      [1, 1, 1, 0, 5000],
    ],
  )
  assert.equal(h[1]!.what, null)
  s.close()
  rmSync(dir, { recursive: true, force: true })
})

test('the live version is credited with what it keeps: not with what waits, and still with what a waiting change will end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'keeps-')),
    s = new Store(join(dir, 'x.db')),
    p = s.createProject('X', 'x').id,
    d = { store: s } as never
  const at = (id: string, created: number, updated = created) =>
    s.run('UPDATE nodes SET created=?, updated=? WHERE project=? AND id=?', created, updated, p, id)
  const claim = (id: string, commit: string, created: number) => {
    s.putNode(p, { id, kind: 'claim', title: id, status: 'active', data: {} })
    s.link(p, 'cap', 'has-claim', id)
    s.addEvidence({ project: p, subject: id, kind: 'claim', commit, pass: true, summary: '', data: {}, artifacts: [] })
    at(id, created)
  }
  s.putNode(p, { id: 'cap', kind: 'capability', title: 'Keeps', status: 'active', data: {} })
  claim('stays', 'c1', 100)
  claim('ends', 'c1', 100)
  s.putNode(p, {
    id: 'release-1',
    kind: 'release',
    title: 'Version 1',
    status: 'live',
    data: { version: 1, commit: 'c1', url: null, notes: '' },
  })
  at('release-1', 1000)
  assert.equal(countsOf(d, p).proven, 2)
  s.putNode(p, { id: 'change-1', kind: 'change', title: 'Keep it longer', status: 'held', data: {} })
  at('change-1', 2000)
  claim('comes', 'c2', 2500)
  s.putNode(p, { id: 'change-1.t', kind: 'task', title: 't', status: 'done', data: { claims: ['comes'] } })
  s.setStatus(p, 'ends', 'retired', {}, 'architect', null)
  s.unlink(p, 'cap', 'has-claim')
  s.link(p, 'cap', 'has-claim', 'stays')
  s.link(p, 'cap', 'has-claim', 'comes')
  at('ends', 100, 2500)
  assert.equal(countsOf(d, p).proven, 2)
  assert.deepEqual([...waitingPromises(d, p).keys()], ['comes'])
  assert.deepEqual([...endingPromises(d, p).keys()], ['ends'])
  s.setStatus(p, 'change-1', 'delivered', {}, 'owner', null)
  assert.equal(endingPromises(d, p).size, 0, 'once it is released, it has ended')
  assert.equal(countsOf(d, p).proven, 2)
  s.close()
  rmSync(dir, { recursive: true, force: true })
})
