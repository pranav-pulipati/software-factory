import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyChange, type Change } from '../src/factory/contracts.ts'
import type { Blueprint } from '../src/kernel/types.ts'

const claim = (id: string, statement = id) => ({ id, statement, importance: 'must' as const })
const before = {
  name: 'N',
  summary: 'Old',
  users: 'u',
  outOfScope: ['colours', 'sound'],
  stack: 's',
  runtime: { surface: 'cli', install: '', build: '', test: 't', start: 'node x', health: '' },
  contract: '# Use\nadd A B prints the sum.\nExit code 0.',
  tasks: [],
  decisions: [],
  risks: ['r1'],
  capabilities: [
    { id: 'a', title: 'A', summary: 'sa', claims: [claim('a.one'), claim('a.two')] },
    { id: 'b', title: 'B', summary: 'sb', claims: [claim('b.one')] },
  ],
} as unknown as Blueprint
const change = (x: Partial<Change>): Change => ({
  summary: '',
  runtime: before.runtime,
  contractEdits: [],
  contractAdd: '',
  capabilities: [],
  retire: [],
  tasks: [],
  decisions: [],
  risks: [],
  inScopeNow: [],
  ...x,
})

test('a change touches what it names and nothing else', () => {
  const { plan, problems } = applyChange(
    before,
    change({
      contractEdits: [{ find: 'prints the sum', replace: 'prints the $& sum' }],
      contractAdd: '# New\nsub A B',
      retire: ['b.one'],
      risks: ['r2'],
      inScopeNow: ['sound'],
      capabilities: [
        { id: 'a', title: '', summary: '', claims: [claim('a.two', 'reworded'), claim('a.three')] },
        { id: 'c', title: 'C', summary: 'sc', claims: [claim('c.one')] },
      ],
    }),
  )
  assert.deepEqual(problems, [])
  assert.deepEqual(
    plan.capabilities.map((c) => [c.id, c.title, c.claims.map((x) => x.statement)]),
    [
      ['a', 'A', ['a.one', 'reworded', 'a.three']],
      ['c', 'C', ['c.one']],
    ],
  )
  assert.equal(plan.contract, '# Use\nadd A B prints the $& sum.\nExit code 0.\n\n# New\nsub A B\n')
  assert.equal(plan.summary, 'Old')
  assert.deepEqual(plan.outOfScope, ['colours'])
  assert.deepEqual(plan.risks, ['r1', 'r2'])
})
test('what is only partly built stays out of scope with the rest of it', () => {
  const { plan } = applyChange(
    { ...before, outOfScope: ['photos, email or budgets', 'colours'] },
    change({ inScopeNow: ['photos, email or budgets'], stillOut: ['email or budgets', 'colours'] }),
  )
  assert.deepEqual(plan.outOfScope, ['colours', 'email or budgets'])
})
test('a change that does not fit is sent back, not guessed at', () => {
  const { problems, plan } = applyChange(
    before,
    change({
      contractEdits: [
        { find: 'd', replace: 'x' },
        { find: 'nowhere', replace: 'x' },
        { find: '', replace: 'x' },
      ],
      retire: ['a.nope', 'a.one'],
      capabilities: [{ id: 'a', title: '', summary: '', claims: [claim('a.one', 'z')] }],
    }),
  )
  assert.equal(problems.length, 5)
  assert.equal(plan.contract, before.contract)
})
