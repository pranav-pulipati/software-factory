import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isLean, LEAN } from '../src/factory/lean.ts'
import type { TaskData } from '../src/kernel/types.ts'

const task = (instructions: string, more: Partial<TaskData> = {}) =>
  ({ instructions, direct: true, claims: [], owns: [], ...more }) as unknown as TaskData

test('only a request of few words for an existing product is built the lean way, unless that is switched off', () => {
  const short = task('Can it remind me?'),
    before = process.env.FACTORY_SHORT
  try {
    process.env.FACTORY_SHORT = 'usual'
    assert.equal(isLean(short), false)
    delete process.env.FACTORY_SHORT
    assert.equal(isLean(short), true)
    assert.equal(isLean(task('word '.repeat(60))), false)
    assert.equal(isLean(task('A whole app', { whole: true })), false)
  } finally {
    if (before === undefined) delete process.env.FACTORY_SHORT
    else process.env.FACTORY_SHORT = before
  }
  assert.ok(LEAN.split(/\s+/).length < 260)
  for (const tool of ['`run`', '`change`', '`hand_in`']) assert.ok(LEAN.includes(tool))
})
