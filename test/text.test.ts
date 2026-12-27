import { test } from 'node:test'
import assert from 'node:assert/strict'
import { brief } from '../src/kernel/text.ts'

test('a request becomes a title that ends at a word', () => {
  assert.equal(brief('Make it blue'), 'Make it blue')
  assert.equal(brief('Three additions to the job queue:\n\n1. Pause a queue. It stays paused.\n2. Resume it'), 'Pause a queue, and 1 more')
  assert.equal(brief('Three additions to the job queue:'), 'Three additions to the job queue')
  assert.equal(brief('Let people sort the list. It should remember the order.'), 'Let people sort the list')
  assert.equal(
    brief("Let authors mark an option as deprecated, with new Option('--old <v>').deprecated('use --new instead') and print a warning"),
    'Let authors mark an option as deprecated',
  )
  const long = brief(
    "Let authors mark an option as deprecated with new Option('--old <v>').deprecated('use --new instead') and print a warning",
  )
  assert.ok(long.length <= 73 && long.endsWith('…'), long)
  assert.doesNotMatch(long, /[\s,]…$/)
})
