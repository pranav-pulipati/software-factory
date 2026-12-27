import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { harmOf, riskOf } from '../src/factory/risk.ts'
import { keepRan, linesOf, spansOf } from '../src/factory/spans.ts'
import { harness } from '../src/factory/verify.ts'

const lines = (...t: string[]) => t.map((text, i) => ({ n: i + 1, text }))

test('what a sandbox says of the lines that ran is kept only in the right form', () => {
  assert.deepEqual([...linesOf('2-4,9')], [2, 3, 4, 9])
  assert.equal(spansOf([9, 2, 4, 3]), '2-4,9')
  assert.deepEqual(keepRan({ data: { ran: { 'src/a.ts': '1-3,7', '../../etc/passwd': '1', 'b.ts': '1; rm', 'c.ts': 5 } } }), {
    'src/a.ts': '1-3,7',
  })
  assert.deepEqual(keepRan({ data: {} }), {})
})
test('a line counts for the worst it can do', () => {
  assert.equal(harmOf('src/a.ts', 'if (!sameSession(cookie)) return refuse()'), 'access')
  assert.equal(harmOf('src/a.ts', "db.exec('DELETE FROM jobs WHERE id = ?')"), 'stored')
  assert.equal(harmOf('src/a.ts', 'const x = JSON.parse(body)'), 'outside')
  assert.equal(harmOf('src/a.ts', "app.get('/jobs', list)"), 'relied')
  assert.equal(harmOf('src/a.ts', 'return a + b'), 'behaviour')
  assert.equal(harmOf('web/app.css', 'color: red'), 'looks')
  assert.equal(harmOf('test/a.test.ts', 'cookie()'), 'words')
  assert.equal(harmOf('package.json', '"left-pad": "1.0.0"'), 'relied')
})
test('risk is what can go wrong against how much of it was tried', () => {
  const change = [
    { path: 'src/store.ts', lines: lines("db.exec('DELETE FROM jobs')", 'const n = 1', '// a remark'), removed: [] },
    { path: 'README.md', lines: lines('words'), removed: [] },
  ]
  const proven = riskOf(change, { keep: { 'src/store.ts': '1-3' } }, [])
  assert.equal(proven.level, 'medium')
  assert.deepEqual(
    proven.areas.map((a) => [a.harm, a.level, a.tried, a.lines]),
    [
      ['stored', 'medium', 1, 1],
      ['behaviour', 'low', 1, 1],
      ['words', 'low', null, 1],
    ],
  )
  assert.equal(proven.reading[0]!.marks, 'rr')
  assert.deepEqual(proven.areas[0]!.promises, ['keep'])
  // The line that deletes never ran, or nobody followed it, or a fault planted in it went unnoticed.
  const gap = riskOf(change, { keep: { 'src/store.ts': '2' } }, [])
  assert.equal(gap.level, 'high')
  assert.equal(gap.reading[0]!.untried, '1')
  assert.equal(riskOf(change, null, []).level, 'high')
  assert.equal(riskOf(change, { keep: { 'src/store.ts': '1-3' } }, [{ file: 'src/store.ts', line: 1, noticed: false }]).level, 'high')
  // A file that nobody loaded, beside others that were, never ran.
  assert.equal(
    riskOf([{ path: 'src/new.ts', lines: lines('go()', 'stop()'), removed: [] }], { keep: { 'src/store.ts': '1' } }, []).level,
    'high',
  )
  // A number that decides when data is deleted looks like any other number. Whoever read the change says what it does.
  const days = [{ path: 'src/settings.ts', lines: lines('export const KEEP = 30 * DAY'), removed: ['export const KEEP = 7 * DAY'] }],
    ran = { keep: { 'src/settings.ts': '1' } }
  assert.deepEqual(
    riskOf(days, ran, []).areas.map((a) => a.harm),
    ['behaviour'],
  )
  const told = riskOf(days, ran, [], [{ harm: 'stored', file: 'src/settings.ts', how: 'Jobs go after 30 days' }])
  assert.deepEqual(
    told.areas.map((a) => [a.harm, a.level, a.how]),
    [['stored', 'medium', ['Jobs go after 30 days']]],
  )
  assert.equal(riskOf([{ path: 'README.md', lines: lines('words'), removed: [] }], null, []).level, 'low')
})

const SERVER = `import { createServer } from 'node:http'
const start = () => 'started'
export function never() {
  return 'never asked for'
}
start()
createServer((q, s) => {
  if (q.url === '/health') return s.end('ok')
  if (q.url === '/slow') {
    return s.end('nobody asks this')
  }
  s.end('hello')
}).listen(Number(process.env.PORT), '127.0.0.1')
`
test('the lines a check runs are followed in Node and in Python, from the start to the stop', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(homedir(), '.cache/reach-')),
    shots = join(dir, 'shots'),
    at = (f: string) => {
      const d = join(dir, f)
      mkdirSync(d)
      return d
    }
  try {
    const web = at('web')
    writeFileSync(join(web, 'server.mjs'), SERVER)
    const run = (surface: 'service' | 'cli', start: string) =>
      ({ surface, install: '', build: '', test: '', start, health: '/health' }) as const
    const one = await harness(
      web,
      {
        mode: 'check',
        runtime: run('service', 'node server.mjs'),
        source: "export default async (t) => { const r = await t.http('GET', '/'); t.equal(r.text, 'hello', 'greets') }",
        reach: true,
      },
      shots,
    )
    assert.equal(one.pass, true, one.message)
    const ran = linesOf(keepRan(one)['server.mjs']!)
    assert.ok(
      [1, 2, 6, 8, 12].every((n) => ran.has(n)),
      spansOf(ran),
    )
    assert.ok(
      [4, 10].every((n) => !ran.has(n)),
      spansOf(ran),
    )
    const py = at('py')
    writeFileSync(
      join(py, 'tool.py'),
      'import sys\ndef double(n):\n    return n * 2\ndef never():\n    return 0\nprint(double(int(sys.argv[1])))\n',
    )
    const two = await harness(
      py,
      {
        mode: 'check',
        runtime: run('cli', 'python3 tool.py'),
        source: "export default async (t) => { t.equal((await t.cli('4')).stdout.trim(), '8', 'doubles') }",
        reach: true,
      },
      shots,
    )
    assert.equal(two.pass, true, two.message)
    assert.equal(keepRan(two)['tool.py'], '1-4,6')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
