import test from 'node:test'
import assert from 'node:assert/strict'
import { facts, plainly } from '../ui/src/facts.ts'

test('an answer in JSON is told as plain facts', () => {
  assert.deepEqual(facts('{"job":{"id":"1","queue":"bill","dedupKey":null,"maxAttempts":3}}'), {
    lead: 'Job',
    rows: [
      ['ID', '1'],
      ['Queue', 'bill'],
      ['Max attempts', '3'],
    ],
    more: 0,
  })
  assert.deepEqual(facts('{"error":{"code":"invalid","message":"Some details need correcting.","fields":{"username":"Too short"}}}'), {
    lead: 'Some details need correcting.',
    rows: [['Username', 'Too short']],
    more: 0,
  })
  assert.equal(facts('{"queues":[]}')!.lead, 'No queues')
  assert.equal(facts('{"queues":[{"name":"a","ready":1},{"name":"b","ready":2}]}')!.lead, '2 queues')
  assert.deepEqual(facts('{"ok":true,"deep":{"a":{"b":1}}}'), { lead: '', rows: [['Ok', 'Yes']], more: 0 })
  // The end of a long answer is not kept: what is there is told, and never counted as all of it.
  assert.deepEqual(facts('{"id":1,"name":"Big, House","members":[{"id":1,"at":"x"},{"id":2,"at":"y"},{"id":3,"na'), {
    lead: '',
    rows: [
      ['ID', '1'],
      ['Name', 'Big, House'],
      ['Members', '3 or more'],
    ],
    more: 0,
    cut: true,
  })
  assert.equal(facts('[{"name":"a"},{"name":"b"},{"na')!.lead, '2 or more entries')
  for (const x of ['plain text', '12', '{"cut":', 'null', '{}']) assert.equal(facts(x), null, x)
})

test('what a check speaks of comes first among the facts', () => {
  const f = facts('{"id":1,"name":"Quay Side","currency":"EUR","starterId":3}', 'The longest-standing member becomes starter')!
  assert.equal(f.rows[0]![0], 'Starter ID')
  assert.equal(f.first, 1)
  assert.equal(facts('{"id":1,"name":"a"}', 'anything else')!.first, undefined)
})
test('what a check noted is told without its log', () => {
  for (const [said, plain] of [
    ['tally succeeds (stderr: )', 'tally succeeds'],
    ['stderr names the unknown command; got: error: unknown', 'stderr names the unknown command'],
    ['setup: POST /api/signup should succeed, got 201 {"user":{"id":1', 'POST /api/signup should succeed'],
    ['{"expiresInMs":0} is refused among many jobs: {"error":{"code":"x"', 'expires in ms 0 is refused among many jobs'],
    ['adding {"payload":{"list":[7,[1e400]]}} should be refused', 'adding these values should be refused'],
    ["--port=80 gives { port: '80' }", "--port=80 gives { port: '80' }"],
    ['/health answers 200 with Host "[::1]"', '/health answers 200 with Host "[::1]"'],
    ['the payload [] should come back unchanged', 'the payload [] should come back unchanged'],
    ['complete', 'complete'],
    ['', ''],
  ])
    assert.equal(plainly(said), plain)
})
