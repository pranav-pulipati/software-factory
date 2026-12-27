import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/kernel/store.ts'
import { forBuilding, forChecking, nearest } from '../src/factory/recall.ts'

const claim = (s: Store, p: string, id: string, title: string, source: string, passed: boolean | null) => {
  s.putNode(p, { id, kind: 'claim', title, status: 'active', data: {} }, 'x')
  s.putNode(p, { id: `check:${id}`, kind: 'check', title: id, status: 'ready', data: { source } }, 'x')
  if (passed !== null)
    s.addEvidence({ project: p, subject: id, kind: 'claim', commit: 'c1', pass: passed, summary: '', artifacts: [], data: {} }, 'r')
}
test('memory is what holds now, nearest to the work, and each role gets only its own', () => {
  const s = new Store(':memory:'),
    p = s.createProject('P', 'an idea').id
  claim(s, p, 'a', 'An expense can be exported as a spreadsheet', 'export default async (t) => { await t.http("GET", "/export") }', true)
  claim(s, p, 'b', 'A person can sign in', 'export default async (t) => { await t.http("POST", "/login") }', true)
  claim(s, p, 'c', 'An export names the month of each expense', 'export default "never tried"', null)
  claim(s, p, 'd', 'The export of an expense is refused to strangers', 'export default "failed"', false)
  for (const [id, about, text] of [
    ['l1', 'checks', 'Read the export as bytes, not as text'],
    ['l2', 'product', 'Every export starts with a heading'],
    ['l3', 'checks', 'Names have at least three letters'],
  ] as const)
    s.putNode(p, { id, kind: 'lesson', title: id, status: 'project', data: { text, scope: 'project', about } }, 'x')
  const qa = forChecking(s, p, 'Export the expenses of one month')
  assert.match(qa, /\/export/)
  assert.doesNotMatch(qa, /never tried|failed|\/login/, 'only what holds, and only what has to do with it')
  assert.match(qa, /as bytes/)
  assert.doesNotMatch(qa, /heading|three letters/)
  const maker = forBuilding(s, p)
  assert.match(maker, /heading/)
  assert.doesNotMatch(maker, /as bytes|three letters/)
  s.setStatus(p, 'l2', 'dismissed', {}, 'owner')
  assert.equal(forBuilding(s, p), '')
  assert.equal(forChecking(s, p, 'zebra'), '')
  assert.deepEqual(
    nearest('red apple', ['green apple', 'red apple pie', 'car'], (x) => x, 2),
    ['red apple pie', 'green apple'],
  )
  assert.deepEqual(
    nearest('red apple', ['a red apple'], (x) => x, 2),
    ['a red apple'],
  )
  assert.deepEqual(
    nearest('apple', ['apple one', 'apple two'], (x) => x, 2),
    [],
  )
})
