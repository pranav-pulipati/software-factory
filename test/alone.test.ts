import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentRequest } from '../src/agents/provider.ts'
import { createApp } from '../src/app.ts'
import { onlyAdded, Repo } from '../src/factory/git.ts'
import { Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'

mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
/** Changes the very line that another change brought, when it is asked for something louder. */
class Edits extends Dev {
  override async run(r: AgentRequest) {
    const f = join(r.cwd, 'index.mjs')
    if (/senior engineer/.test(r.system) && /quieter/.test(r.prompt)) {
      put(r.cwd, 'index.mjs', `${readFileSync(f, 'utf8')}export const quiet = (s) => s\n`)
      return { output: { summary: 'done', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
    }
    if (!/senior engineer/.test(r.system) || !/louder/.test(r.prompt)) return super.run(r)
    put(r.cwd, 'index.mjs', readFileSync(f, 'utf8').replace('=> s.toUpperCase()', '=> String(s).toUpperCase()'))
    return { output: { summary: 'done', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}

test('two pieces of work that added lines at the same place are told apart, and nothing else is guessed', () => {
  const at = (ours: string, base: string, theirs: string) =>
    onlyAdded(`top\n<<<<<<< HEAD\n${ours}||||||| parent of 1 (x)\n${base}=======\n${theirs}>>>>>>> 1 (x)\nend\n`)
  assert.equal(at('', 'a\nb\n', 'a\nnew\nb\n'), 'top\nnew\nend\n')
  assert.equal(at('', 'a\n', 'a\nnew\n'), 'top\nnew\nend\n')
  assert.equal(at('old\n', 'a\n', 'new\na\n'), 'top\nnew\nold\nend\n')
  assert.equal(at('', 'a\nb\n', 'a\nc\n'), null, 'a line was changed')
  assert.equal(at('', 'a\nb\n', 'a\n'), null, 'a line was taken away')
  assert.equal(at('', 'a\nb\n', 'x\na\ny\nb\n'), null, 'two places')
  assert.equal(onlyAdded('no conflict\n'), null)
  const names = (x: string) => `import { ${x} } from './index.js'\n`
  assert.equal(at(names('a, c'), names('a, b, c'), names('a, b, c, d')), `top\n${names('a, c, d')}end\n`)
  assert.equal(at(names('a, c'), names('a, b, c'), names('a, c, d')), null, 'a name was taken away')
  assert.equal(at(names('a'), names('a, b'), names('a, x, b')), `top\n${names('a, x')}end\n`, 'its neighbour is not there')
  assert.equal(at('f(x, x)\n', 'f(x)\n', 'f(x, y)\n'), 'top\nf(x, x, y)\nend\n')
  assert.equal(at('other words\n', names('a'), names('a, b')), null, 'no place for it')
})

test('a branch that was squashed there is known again, whatever was built on it here since', async () => {
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/squash-')),
    src = join(home, 'mine'),
    git = (...a: string[]) =>
      execFileSync('git', ['-C', src, '-c', 'user.name=me', '-c', 'user.email=me@localhost', ...a], { encoding: 'utf8' }).trim(),
    save = (text: string) => (put(src, 'a.txt', text), git('add', '-A'), git('commit', '-qm', 'mine'))
  after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(src)
  git('init', '-q', '-b', 'main')
  save('one\n')
  const repo = new Repo(join(home, 'repo'), join(home, 'trees'))
  await repo.import(src, 'main')
  const sent = await repo.commitMain({ 'a.txt': 'one\ntwo\n' }, 'Two')
  assert.equal(await repo.send(src, 'ptah/two', sent), 'ptah/two')
  await repo.commitMain({ 'a.txt': 'one\ntwo and more\n' }, 'More')
  put(src, 'b.txt', 'b\n')
  git('add', '-A')
  git('commit', '-qm', 'mine')
  git('merge', '-q', '--squash', 'ptah/two')
  git('commit', '-qm', 'Two (#1)')
  put(src, 'c.txt', 'c\n')
  git('add', '-A')
  git('commit', '-qm', 'mine')
  await repo.sync(src, 'main')
  assert.equal(await repo.read('main', 'a.txt'), 'one\ntwo and more\n')
  assert.deepEqual((await repo.files()).sort(), ['a.txt', 'b.txt', 'c.txt'])
  // What the owner changed on that line themselves is a conflict, and is said to be one.
  save('one\nsomething else\n')
  await assert.rejects(repo.sync(src, 'main'), /changed the same lines in: a\.txt/)
})

for (const squash of [false, true])
  test(`a branch holds its own change alone, tried as it is there, and names what it cannot do without${squash ? ', where merges are squashed' : ''}`, async () => {
    const home = mkdtempSync(join(homedir(), '.cache/factory-test/alone-')),
      src = join(home, 'mine')
    const git = (...a: string[]) =>
      execFileSync('git', ['-C', src, '-c', 'user.name=me', '-c', 'user.email=me@localhost', ...a], { encoding: 'utf8' }).trim()
    mkdirSync(src)
    git('init', '-q', '-b', 'main')
    for (const [f, c] of Object.entries(EXISTING)) put(src, f, c)
    git('add', '-A')
    git('commit', '-qm', 'one')
    const app = await createApp(join(home, 'ptah'), [new Edits()]),
      f = app.factory
    f.recheckAfter = 0
    f.faults = 0
    after(async () => {
      await app.close()
      rmSync(home, { recursive: true, force: true })
    })
    const p = (await f.importProject({ path: src })).id,
      finish = async (id: string) => {
        const r = await app.engine.settled(id)
        assert.equal(r.status, 'done', r.error ?? '')
      },
      change = (n: number) => app.store.node<any>(p, `change-${n}`)!.data,
      files = (branch: string) => git('ls-tree', '-r', '--name-only', branch).split('\n'),
      titles = (n: number) => change(n).tried.map((x: any) => `${x.held} ${x.title}`)
    await finish(app.engine.runs(p)[0]!.id)

    await finish(f.requestChange(p, 'Add shout' + SPELLED))
    assert.equal(change(1).branch, 'ptah/add-shout')
    assert.deepEqual(change(1).along, [])

    // The next one has nothing to do with it, so nothing of the first is in its branch, nor said to be proven there.
    await finish(f.requestChange(p, 'Add note b'))
    assert.equal(change(2).branch, 'ptah/add-note-b')
    assert.ok(files('ptah/add-note-b').includes('notes/b.txt'))
    assert.doesNotMatch(git('show', 'ptah/add-note-b:index.mjs'), /shout/)
    assert.equal(git('rev-parse', 'ptah/add-note-b~1'), git('rev-parse', 'main'))
    assert.deepEqual(titles(2), ['true slug lowers the case', 'false slug trims spaces'])
    assert.equal(change(2).commit, git('rev-parse', 'ptah/add-note-b'))
    assert.equal(app.store.claimState(p, 'text.shout'), 'proven', 'what a branch does not hold is no less true of the product')

    // What readers of the first asked for goes onto the first, although the second came in between.
    const url = 'https://example.com/pr/1'
    await finish(f.requestChange(p, 'Add note a', 'github', undefined, { onto: { change: 'change-1', branch: 'ptah/add-shout', url } }))
    assert.equal(change(3).branch, 'ptah/add-shout')
    assert.equal(change(3).pullRequest, url)
    assert.equal(git('log', '-1', '--format=%s', 'ptah/add-shout'), app.store.node(p, 'change-3')!.title)
    const now = files('ptah/add-shout')
    assert.ok(now.includes('notes/a.txt') && !now.includes('notes/b.txt'))
    assert.ok(titles(3).includes('true shout adds an exclamation mark'))

    // Both added a function at the end of the same file, which git calls a conflict and is none.
    await finish(f.requestChange(p, 'Add note quieter'))
    assert.deepEqual(change(4).along, [])
    assert.equal(git('show', 'ptah/add-note-quieter:index.mjs'), `${EXISTING['index.mjs']}export const quiet = (s) => s`)

    // This one changes a line that is not in main yet, so the others come along, and are named.
    await finish(f.requestChange(p, 'Add note louder'))
    assert.match(git('show', 'ptah/add-note-louder:index.mjs'), /String\(s\)/)
    assert.ok(change(5).along.includes('Add shout'), change(5).along.join())

    // Merged there, the first is the same work as here in another commit, and no conflict with what was built on it since.
    if (squash) {
      git('commit', '-q', '--allow-empty', '-m', 'something of mine before')
      git('merge', '-q', '--squash', 'ptah/add-shout')
      git('commit', '-qm', 'Add shout (#1)')
    } else git('merge', '-q', '--no-edit', 'ptah/add-shout')
    await f.syncSource(p)
    assert.match(await f.repo(p).read('main', 'index.mjs'), /String\(s\)/)

    // The function that was added at the same place now conflicts there. It is put on what was merged, tried, and pushed without force.
    const remote = join(home, 'remote'),
      quiet = 'ptah/add-note-quieter',
      tip = git('rev-parse', quiet)
    execFileSync('git', ['init', '-q', '--bare', remote])
    git('remote', 'add', 'origin', remote)
    assert.throws(() => git('merge-tree', '--write-tree', 'main', quiet))
    assert.equal(await f.origin.behind(p, tip), true)
    await finish(app.engine.start(p, 'refresh', { branchOf: 'change-4' }))
    git('merge-tree', '--write-tree', 'main', quiet)
    assert.deepEqual(git('rev-list', '--parents', '-1', quiet).split(' ').slice(1), [tip, git('rev-parse', 'main')])
    assert.match(git('show', `${quiet}:index.mjs`), /=> s\.toUpperCase\(\)[\s\S]*const quiet/)
    assert.equal(execFileSync('git', ['-C', remote, 'rev-parse', quiet], { encoding: 'utf8' }).trim(), change(4).commit)
    assert.equal(await f.origin.behind(p, change(4).commit), false)
    // Somebody's own commit on a branch is left alone.
    const kept = git('commit-tree', `${quiet}^{tree}`, '-p', quiet, '-m', 'mine')
    git('update-ref', `refs/heads/${quiet}`, kept)
    await finish(app.engine.start(p, 'refresh', { branchOf: 'change-4' }))
    assert.equal(git('rev-parse', quiet), kept)
  })
