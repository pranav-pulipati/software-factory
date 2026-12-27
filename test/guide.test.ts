import { test } from 'node:test'
import assert from 'node:assert/strict'
import { partOf, productCode, wrongIn, type Seen } from '../src/factory/guide.ts'

const seen: Seen = {
  files: ['src/pages/home.ts', 'src/pages/bill.ts', 'src/money.ts', 'src/store.ts', 'src/server.ts'],
  ran: { add: { 'src/pages/bill.ts': '1-4', 'src/money.ts': '2' } },
  reels: {
    add: [
      { kind: 'open', at: 0, frame: 'a.jpg' },
      { kind: 'click', at: 9, frame: 'b.jpg' },
    ],
  },
}
const good = {
  parts: [
    { name: 'What people see', does: 'Shows the pages.', files: ['src/pages/'] },
    { name: 'Money rules', does: 'Splits costs.', files: ['src/money.ts'] },
    { name: 'Memory', does: 'Keeps it.', files: ['src/store.ts'] },
    { name: 'Front door', does: 'Lets people in.', files: ['src/server.ts'] },
  ],
  tours: [
    {
      claim: 'add',
      title: 'Add an expense',
      begins: 0,
      begin: 'x',
      steps: [
        { part: 'What people see', says: 'a' },
        { part: 'Money rules', says: 'b' },
      ],
      ends: 1,
      end: 'y',
    },
  ],
}
test('an explanation counts only when every file has a part and every step really ran', () => {
  assert.deepEqual(wrongIn(good, seen), [])
  const but = (f: (g: typeof good) => void) => {
    const g = structuredClone(good)
    f(g)
    return wrongIn(g, seen).join('\n')
  }
  assert.match(
    but((g) => {
      g.tours[0]!.steps.push({ part: 'Memory', says: 'c' })
    }),
    /nothing of it ran in add/,
  )
  assert.match(
    but((g) => {
      g.parts[2]!.files = ['src/gone.ts']
    }),
    /does not exist[\s\S]*no part has src\/store\.ts/,
  )
  assert.match(
    but((g) => {
      g.parts[1]!.name = 'money.ts'
    }),
    /not a name/,
  )
  assert.match(
    but((g) => {
      g.tours[0]!.ends = 7
    }),
    /not recorded/,
  )
  assert.match(
    but((g) => {
      g.tours = []
    }),
    /no action/,
  )
  assert.match(
    but((g) => {
      g.tours[0]!.steps.push({ part: 'Money rules', says: 'c' })
    }),
    /same part/,
  )
})
test('a file belongs to who names it, or to the closest folder', () => {
  assert.equal(partOf([{ files: ['src/'] }, { files: ['src/pages/'] }, { files: ['src/pages/home.ts'] }], 'src/pages/home.ts'), 2)
  assert.equal(partOf([{ files: ['src/'] }, { files: ['src/pages/'] }], 'src/pages/bill.ts'), 1)
  assert.equal(partOf([{ files: ['src'] }], 'src/a.ts'), -1)
  assert.deepEqual(
    productCode([
      { path: 'src/a.ts', size: 9 },
      { path: 'test/a.ts', size: 9 },
      { path: 'a.css', size: 9 },
    ]).map((f) => f.path),
    ['src/a.ts'],
  )
})
