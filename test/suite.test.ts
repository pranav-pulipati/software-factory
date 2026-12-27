import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { answersFor, failedTests, onlyThese, ran } from '../src/factory/suite.ts'
import { buildCommit } from '../src/factory/verify.ts'
import { Repo } from '../src/factory/git.ts'

test('failed tests are known by name in the common forms', () => {
  const names = (s: string) => [...failedTests(s)]
  assert.deepEqual(names('✔ fine (1ms)\n  ✖ adds two numbers (12.5ms)\nℹ fail 1\n✖ failing tests:\n✖ adds two numbers (13ms)'), [
    'adds two numbers',
  ])
  assert.deepEqual(names('ok 1 - a\nnot ok 2 - b\n'), ['b'])
  assert.deepEqual(names('FAILED tests/test_a.py::test_x[1] - assert 1 == 2\n'), ['tests/test_a.py::test_x[1]'])
  assert.deepEqual(names('FAIL: test_x (tests.test_a.A.test_x)\n'), ['test_x (tests.test_a.A.test_x)'])
  assert.deepEqual(names('--- FAIL: TestX (0.03s)\n'), ['TestX'])
  assert.deepEqual(names('test a::b ... FAILED\n'), ['a::b'])
  assert.deepEqual(names('\x1b[31m  ✕ renders (5 ms)\x1b[0m\n'), ['renders'])
  assert.deepEqual(names('Segmentation fault'), [])
})
test('a commit answers for what fails every time and did not fail before', () => {
  const t = (...x: string[]) => ({ code: x.length ? 1 : 0, failed: new Set(x) }),
    of = (x: Set<string> | null) => x && [...x]
  assert.deepEqual(of(answersFor([t('a', 'load'), t('a')])), ['a'])
  assert.deepEqual(of(answersFor([t('load'), t('other')])), [])
  assert.deepEqual(of(answersFor([t('a', 'old'), t('a', 'old')], t('old'))), ['a'])
  assert.deepEqual(of(answersFor([t('a'), t()])), [])
  assert.equal(answersFor([{ code: 1, failed: new Set() }, t('a')]), null)
})
test('a suite that was broken before does not stop a commit, and a new failure does', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/suite-'))
  try {
    const repo = new Repo(join(root, 'repo'), join(root, 'wt'))
    await repo.init({ 'README.md': 'x' })
    const write = (more: string) =>
      writeFileSync(join(root, 'repo/a.test.mjs'), `import { test } from 'node:test'\ntest('was broken', () => { throw 1 })\n${more}`)
    const commit = async (m: string) => {
      await repo.main(['add', '-A'])
      await repo.main(['commit', '-qm', m])
      return repo.head()
    }
    write('')
    const before = await commit('one')
    write("test('works', () => {})\n")
    const good = await commit('two')
    write("test('works', () => { throw 2 })\n")
    const bad = await commit('three')
    const build = (sha: string, than?: string) =>
      buildCommit(
        repo,
        sha,
        { surface: 'cli', install: '', build: '', test: 'node --test', start: 'node a' } as any,
        join(root, 'builds'),
        join(root, 'cache'),
        undefined,
        undefined,
        than,
      )
    mkdirSync(join(root, 'cache'))
    const a = await build(good, before)
    assert.equal(a.ok, true)
    assert.equal(a.stages.at(-1)!.unsteady, 'was broken')
    const b = await build(bad, before)
    assert.equal(b.ok, false)
    assert.equal(b.stages.at(-1)!.unsteady, 'was broken')
    assert.match(b.stages.at(-1)!.output, /works/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('tests known to fail at times are tried by themselves, and nothing else is excused by that', async () => {
  assert.equal(onlyThese(['a'], 'FAILED tests/a.py::x'), null, 'other suites are run whole')
  assert.ok(ran(['a b'], '  ✔ a b (3ms)'))
  assert.equal(ran(['a b'], '✔ other (3ms)\nℹ tests 1'), false)
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/few-'))
  try {
    // One test holds only when it is run by itself, as one does that needs the machine to itself.
    const repo = new Repo(join(root, 'repo'), join(root, 'wt')),
      name = "under (load), it's 1.5x \\"
    await repo.init({ 'README.md': 'x' })
    const commit = async (more: string) => {
      writeFileSync(
        join(root, 'repo/a.test.mjs'),
        `import { test } from 'node:test'\ntest(${JSON.stringify(name)}, () => { if (!process.env.NODE_OPTIONS) throw 1 })\n${more}`,
      )
      await repo.main(['add', '-A'])
      await repo.main(['commit', '-qm', 'x'])
      return repo.head()
    }
    const build = (sha: string) =>
      buildCommit(
        repo,
        sha,
        { surface: 'cli', install: '', build: '', test: 'node --test', start: 'node a' } as any,
        join(root, 'builds'),
        join(root, 'cache'),
      )
    mkdirSync(join(root, 'cache'))
    mkdirSync(join(root, 'builds'))
    assert.equal((await build(await commit(''))).ok, false, 'the first time it counts')
    writeFileSync(join(root, 'builds/earlier.json'), JSON.stringify({ stages: [{ name: 'test', unsteady: name }] }))
    const known = await build(await commit("test('works', () => {})\n"))
    assert.equal(known.ok, true)
    assert.equal(known.stages.at(-1)!.unsteady, name)
    const broken = await build(await commit("test('works', () => { throw 2 })\n"))
    assert.equal(broken.ok, false)
    assert.match(broken.stages.at(-1)!.output, /works/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
