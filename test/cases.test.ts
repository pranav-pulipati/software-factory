import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cases } from '../ui/src/cases.ts'

const one = (argv: string[], err: string) => ({
  flags: '-o, --old <v>',
  argv,
  chain: true,
  plain: { opts: { old: 'kiwi' }, out: '', err: '' },
  dep: { opts: { old: 'kiwi' }, out: '', err },
})
test('cases of a check show what came out differently, and what it is about comes first', () => {
  const r = cases(
    JSON.stringify({ res: [one(['--old', 'fig'], 'warning A\n'), one(['-o', 'kiwi'], 'warning B\n'), one(['-x'], '')] }),
    'used as -o kiwi',
  )!
  assert.equal(r.cut, false)
  assert.deepEqual(r.all[0], {
    given: ['-o, --old <v>', '-o kiwi'],
    apart: [{ of: 'Error output', sides: [['Plain', 'nothing'], ['Dep', 'warning B']] }], // prettier-ignore
    came: [],
    same: 2,
  })
  assert.deepEqual([r.all[2]!.apart.length, r.all[2]!.same], [0, 3])
})
test('an answer that was cut never counts as complete, and other answers are left alone', () => {
  const whole = JSON.stringify({ res: [one(['a'], 'x'), one(['b'], 'y'), one(['c'], 'z')] })
  const r = cases(whole.slice(0, -30))!
  assert.equal(r.cut, true)
  assert.equal(r.all.length, 2)
  for (const t of ['', 'plain text', '{"a":1}', '[1,2]', '[{"name":"x"},{"name":"y"}]']) assert.equal(cases(t), null)
})
