import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { mayDiffer } from '../src/factory/commands.ts'
import { Dev, EXISTING, put } from './fixtures/existing.ts'

test('only what says how it is built can make the commands wrong', async () => {
  const told = { install: 'npm ci', build: 'npm run build && cp ./package.cjs.json dist/cjs/package.json', test: 'npm test' },
    pkg = (o: object) => JSON.stringify({ version: '1.0.0', scripts: { build: 'tsc' }, ...o }),
    of = (files: string[], was = '', is = '') => mayDiffer(files, told, async () => [was, is])
  assert.equal(await of(['src/index.ts', 'README.md', 'docs/makefile.md']), false)
  assert.equal(await of(['package.cjs.json']), true, 'a file that the commands name')
  assert.equal(await of(['package.json'], pkg({}), pkg({ version: '2.0.0', dependencies: { a: '1' } })), false)
  assert.equal(await of(['package.json'], pkg({}), pkg({ scripts: { build: 'bun build.ts' } })), true)
  assert.equal(await of(['package.json'], pkg({}), ''), true)
  assert.equal(await of(['native/CMakeLists.txt']), true)
})

test("when the owner's commits change how it is built, the commands are found out again before anybody works on it", async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/com-')),
    src = join(home, 'mine'),
    git = (...a: string[]) =>
      execFileSync('git', ['-C', src, '-c', 'user.name=me', '-c', 'user.email=me@localhost', ...a], { encoding: 'utf8' }),
    commit = (files: Record<string, string>) => {
      for (const [f, c] of Object.entries(files)) put(src, f, c)
      git('add', '-A')
      git('commit', '-qm', 'mine')
    }
  mkdirSync(src)
  git('init', '-q', '-b', 'main')
  commit({ ...EXISTING, 'package.json': '{"type":"module","scripts":{}}' })
  const brain = new Dev(),
    app = await createApp(join(home, 'factory'), [brain])
  brain.peak = 2 // nobody works beside this one
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  app.engine.recover()
  after(async () => {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  })
  const p = (await app.factory.importProject({ path: src })).id,
    finish = async (id: string) => {
      const r = await app.engine.settled(id)
      assert.equal(r.status, 'done', r.error ?? '')
    },
    built = () => app.store.project(p)!.settings.source!.built
  await finish(app.engine.runs(p)[0]!.id)
  const first = built()
  assert.ok(first)

  // Their tests need a file now that only their new build makes.
  commit({
    'package.json': '{"type":"module","scripts":{"build":"node make.mjs"}}',
    'make.mjs': "import { writeFileSync } from 'node:fs'; writeFileSync('made.mjs', 'export default 1')\n",
    'made.test.mjs': "import t from 'node:test'; import './made.mjs'; t('made', () => {})\n",
  })
  await finish(app.factory.requestChange(p, 'Add note a'))
  assert.equal(brain.relearned, 1)
  assert.equal(brain.answers.filter((a) => /They hold/.test(a)).length, 2)
  const now = app.factory.blueprint(p)!.runtime
  assert.deepEqual([now.build, now.test, now.surface], ['node make.mjs', 'node --test', 'library'])
  assert.ok(app.store.events(p, 0, 1e6).some((e) => e.type === 'commands.learned'))
  assert.equal(app.store.node(p, 'change-1')!.status, 'delivered')
  assert.match(git('show', 'factory/add-note-a:notes/a.txt'), /a/)
  assert.notEqual(built(), first)

  // Commits that say nothing about the build cost nothing.
  commit({ 'own.txt': 'x' })
  await finish(app.factory.requestChange(p, 'Add note b'))
  assert.equal(brain.relearned, 1)
})
