import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shortTitle, unlike } from '../src/factory/shown.ts'

test('a change is called by a few words, and by nothing that is not a name', () => {
  assert.equal(shortTitle('let people move out.'), 'Let people move out')
  for (const x of ['', 'a', 'Two\nlines', 'He said "yes"', 'x'.repeat(47), null, 7]) assert.equal(shortTitle(x), null)
})

test('a page differs because of the change, not because something on it is new every time', () => {
  const page = (frame: string, ...lines: string[]) => ({ path: '/', title: '', frame, lines }),
    equal = (a: string, b: string) => a === b
  assert.equal(unlike(page('a', 'Home'), page('a', 'Home'), undefined, equal), false)
  assert.equal(unlike(page('a', 'Home'), page('b', 'Home'), page('b', 'Home'), equal), true, 'the same words can look different')
  assert.equal(
    unlike(page('a', 'Home', 'link/x'), page('b', 'Home', 'link/y'), page('c', 'Home', 'link/z'), equal),
    false,
    'only the link, which is always new',
  )
  assert.equal(unlike(page('a', 'Home', 'link/x'), page('b', 'Home', 'New', 'link/y'), page('c', 'Home', 'New', 'link/z'), equal), true)
  assert.equal(unlike(page('a', 'Home', 'Gone', 'link/x'), page('b', 'Home', 'link/y'), page('c', 'Home', 'link/z'), equal), true)
})
