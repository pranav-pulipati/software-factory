import { test } from 'node:test'
import assert from 'node:assert/strict'
import { due, harmsIn, readSteps } from '../src/factory/own.ts'

const patch = (file: string, line: string) =>
  `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-old line\n+${line}\n`
test('when a step of the owner applies is read from the changed lines', () => {
  assert.ok(harmsIn(patch('src/store.ts', "db.exec('DELETE FROM jobs WHERE done = 1')")).has('stored'))
  const css = harmsIn(patch('public/app.css', '.a { color: red }'))
  assert.deepEqual([...css], ['looks'])
  assert.equal(harmsIn('diff --git a/x.ts b/x.ts\nindex 1..2\n').size, 0)
})
test('a step that cannot be meant is refused, and nothing unknown is kept', () => {
  const ok = { name: ' Privacy ', text: 'Look.', at: 'work', when: ['stored', 'nonsense'], stops: 'yes', extra: 1 }
  const [s] = readSteps([ok])
  assert.deepEqual({ ...s, id: '' }, { id: '', name: 'Privacy', text: 'Look.', at: 'work', when: ['stored'], over: 0, stops: false })
  assert.notEqual(s!.id, undefined)
  const two = readSteps([
    { ...ok, id: 'abcdef1' },
    { ...ok, id: 'abcdef1' },
  ])
  assert.notEqual(two[0]!.id, two[1]!.id)
  for (const bad of ['x', [{ ...ok, name: '' }], [{ ...ok, text: ' ' }], [{ ...ok, at: 'build' }], Array(7).fill(ok)])
    assert.throws(() => readSteps(bad))
})
test('a step waits for its kind of change and its size, and a plan has neither', () => {
  const at = (x: object) => readSteps([{ name: 'Large', text: 'Look.', at: 'work', when: [], stops: true, ...x }])[0]!,
    p = patch('src/store.ts', "db.exec('DELETE FROM jobs')")
  assert.equal(due(at({ over: 5 }), p), false)
  assert.equal(due(at({ over: 1 }), p), true)
  assert.equal(due(at({ over: 5 }), ''), true)
  assert.equal(due(at({ when: ['looks'] }), p), false)
  assert.equal(due(at({ when: ['stored'], over: 1 }), p), true)
  assert.deepEqual([at({ at: 'plan', when: ['stored'], over: 9 })].map((s) => [s.when, s.over])[0], [[], 0])
  assert.equal(at({ over: -3 }).over, 0)
})
