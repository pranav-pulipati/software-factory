import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyFileEdits } from '../src/factory/edits.ts'
import { wordsOf } from '../src/factory/pack.ts'

test('many edits in one step: what fits is kept, what does not is named, and nothing leaves the workspace', () => {
  const home = mkdtempSync(join(tmpdir(), 'edits-')),
    root = join(home, 'ws'),
    put = (f: string, s: string) => writeFileSync(join(root, f), s),
    get = (f: string) => readFileSync(join(root, f), 'utf8')
  try {
    mkdirSync(root)
    put('a.txt', 'one\ntwo\ntwo\n')
    put('b.txt', 'gone')
    writeFileSync(join(home, 'secret'), 'safe')
    symlinkSync(join(home, 'secret'), join(root, 'link'))
    const r = applyFileEdits(root, [
      { file: '/work/a.txt', find: 'one', replace: '$& 1' },
      { file: `${root}/a.txt`, find: 'two', replace: '2' },
      { file: 'a.txt', find: 'three', replace: '3' },
      { file: './new/c.txt', content: 'c' },
      { file: 'b.txt', remove: true },
      { file: 'link', content: 'x' },
      { file: 'link', find: 'safe', replace: 'x' },
      { file: '../secret', content: 'x' },
      { file: '.git/config', content: 'x' },
      { file: 'none', find: 'a', replace: 'b' },
    ])
    assert.deepEqual(r.done, ['a.txt', 'new/c.txt', 'b.txt'])
    assert.equal(r.problems.length, 7)
    assert.match(r.problems[0]!, /Edit 2, a\.txt.*2 times/)
    assert.match(r.problems[1]!, /not in the file/)
    assert.match(r.problems[6]!, /no such file/)
    assert.equal(get('a.txt'), '$& 1\ntwo\ntwo\n')
    assert.equal(get('new/c.txt'), 'c')
    assert.equal(existsSync(join(root, 'b.txt')), false)
    assert.equal(readFileSync(join(home, 'secret'), 'utf8'), 'safe')
    assert.deepEqual(applyFileEdits(root, [{ file: 'a.txt', find: 'two', replace: '2', all: true }]).problems, [])
    assert.equal(get('a.txt'), '$& 1\n2\n2\n')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
test('the words of a request that say where to look', () =>
  assert.deepEqual(wordsOf('Add an option --sort KEY that orders the columns. The user should still see the footer'), [
    'sort',
    'orders',
    'columns',
    'footer',
  ]))
