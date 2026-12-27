import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layers, names, parted, purpose } from '../src/server/anatomy.ts'

test('a part lies below everything that uses it, and parts that use each other lie side by side', () => {
  // server -> pages -> money, server -> store -> money, pages <-> forms
  assert.deepEqual(
    layers(5, [
      [0, 1],
      [1, 2],
      [0, 3],
      [3, 2],
      [1, 4],
      [4, 1],
    ]),
    [0, 1, 2, 1, 1],
  )
  assert.deepEqual(layers(2, []), [0, 0])
  assert.equal(
    Math.max(
      ...layers(
        20,
        Array.from({ length: 19 }, (_, n) => [n, n + 1]),
      ),
    ),
    5,
    'a long chain still fits on a page',
  )
})
test('imports are found in JavaScript, pages and Python', () => {
  const all = new Set([
    'src/a.ts',
    'src/b/index.ts',
    'src/c.ts',
    'app/models.py',
    'app/util/__init__.py',
    'app/views.py',
    'page.html',
    'assets/x.js',
  ])
  assert.deepEqual(
    names('src/a.ts', "import { x } from './b'\nexport * from './c.js'\nimport 'node:fs'\nconst y = await import('./gone.ts')", all),
    ['src/b/index.ts', 'src/c.ts'],
  )
  assert.deepEqual(names('app/views.py', 'from .models import A\nfrom . import util\nimport os\nfrom app.models import B', all), [
    'app/models.py',
    'app/util/__init__.py',
  ])
  assert.deepEqual(names('page.html', '<script src="/assets/x.js"></script>', all), ['assets/x.js'])
})
test('a file is described in its own words, and only when it has some', () => {
  assert.equal(purpose('// What people type: reading it, checking it. And more.\nimport x'), 'What people type: reading it, checking it')
  assert.equal(purpose('#!/usr/bin/env node\n/** Money in whole cents. Never a fraction. */'), 'Money in whole cents')
  assert.equal(purpose('"""Keeps the list."""\nimport os'), 'Keeps the list')
  assert.equal(purpose('import x'), null)
  assert.equal(purpose('// eslint-disable all of it'), null)
})
test('large folders are opened first, and only while there is room', () => {
  const f = (path: string, size: number) => ({ path, size }),
    files = [f('main.ts', 5), f('web/a.ts', 90), f('web/b.ts', 90), f('web/ui/c.ts', 9), f('lib/d.ts', 20), f('lib/e.ts', 20)]
  assert.deepEqual([...parted(files, 5).keys()].sort(), ['lib/', 'main.ts', 'web/a.ts', 'web/b.ts', 'web/ui/c.ts'])
  assert.deepEqual([...parted(files, 3).keys()].sort(), ['lib/', 'main.ts', 'web/'])
})
