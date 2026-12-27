import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'

mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const home = mkdtempSync(join(homedir(), '.cache/factory-test/imp-')),
  src = join(home, 'mine'),
  bin = join(home, 'bin')
const git = (...a: string[]) =>
  execFileSync('git', ['-C', src, '-c', 'user.name=me', '-c', 'user.email=me@localhost', ...a], { encoding: 'utf8' }).trim()
test('an existing repository is learned, changed and given branches, and its checkout is never touched', async () => {
  mkdirSync(src)
  git('init', '-q', '-b', 'develop')
  const hooked = join(home, 'hooked')
  for (const [f, c] of Object.entries(EXISTING)) put(src, f, c)
  symlinkSync('index.mjs', join(src, 'main.mjs'))
  git('add', '-A')
  git('commit', '-qm', 'one')
  put(src, '.git/hooks/post-receive', `#!/bin/sh\ntouch ${hooked}\n`)
  chmodSync(join(src, '.git/hooks/post-receive'), 0o755)
  put(src, 'draft.txt', 'uncommitted')
  const state = () => [git('rev-parse', 'HEAD'), git('status', '--porcelain'), git('branch', '--show-current')].join('|'),
    before = state()
  const brain = new Dev(),
    app = await createApp(join(home, 'factory'), [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  app.engine.recover()
  after(async () => {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  })
  await assert.rejects(app.factory.importProject({ path: home }), /not the top folder/)
  const p = (await app.factory.importProject({ path: src })).id,
    finish = async (id: string) => {
      const r = await app.engine.settled(id)
      assert.equal(r.status, 'done', r.error ?? '')
      return r
    }
  await finish(app.engine.runs(p)[0]!.id)
  assert.equal(app.store.project(p)!.settings.source!.dirty, true)
  assert.match(brain.answers[0]!, /`exit 3` \(build\) exited with 3/)
  assert.match(brain.answers[1]!, /They hold/)
  assert.ok(!existsSync(app.factory.dir(p, 'agents', 'survey-built')), 'the copy it tried things in is gone')
  assert.equal(app.store.claimState(p, 'text.lower'), 'proven')
  assert.equal(app.store.claimState(p, 'text.trim'), 'refuted') // a fault it arrived with is shown, and does not block other work

  await finish(app.factory.requestChange(p, 'Add shout' + SPELLED))
  const c1 = app.store.node<any>(p, 'change-1')!
  assert.equal(c1.status, 'delivered')
  assert.equal(c1.data.branch, 'factory/add-shout')
  assert.match(git('show', 'factory/add-shout:index.mjs'), /shout/)
  assert.equal(app.store.claimState(p, 'text.shout'), 'proven')
  assert.match(brain.read[0]!, /# The change\n/)
  assert.match(brain.read[0]!, /\+export const shout/)

  git('commit', '-qm', 'mine', '--allow-empty')
  put(src, 'own.txt', 'x')
  git('add', 'own.txt')
  git('commit', '-qm', 'own')
  assert.deepEqual(await app.factory.syncSource(p), { files: 1 })
  assert.equal(app.store.claimState(p, 'text.lower'), 'stale')
  await Promise.all([app.factory.requestChange(p, 'Add note a'), app.factory.requestChange(p, 'Add note b')].map(finish))
  assert.equal(brain.peak, 2)
  assert.equal(app.store.claimState(p, 'text.lower'), 'proven')
  assert.deepEqual(
    (await app.factory.repo(p).files()).filter((f) => f.startsWith('notes/')),
    ['notes/a.txt', 'notes/b.txt'],
  )
  for (const x of ['a', 'b']) assert.equal(git('show', `factory/add-note-${x}:notes/${x}.txt`), x)

  execFileSync('git', ['init', '-q', '--bare', join(home, 'remote')])
  git('remote', 'add', 'origin', join(home, 'remote'))
  put(bin, 'gh', `#!/bin/sh\nprintf '%s\\n' "$@" > ${home}/gh.txt\necho https://example.com/pr/1\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`
  // Git settings of the repository that name a program are shown before they can take effect.
  git('config', 'credential.helper', `!touch ${home}/ran`)
  await assert.rejects(app.factory.openPullRequest(p, 'change-1'), /its own git settings.*credential\.helper/)
  assert.deepEqual(await app.factory.openPullRequest(p, 'change-1'), { url: 'https://example.com/pr/1' })
  const pr = readFileSync(join(home, 'gh.txt'), 'utf8')
  assert.match(pr, /--base\ndevelop/)
  assert.match(pr, /proven: shout adds/)
  assert.match(pr, /\*\*does not hold\*\*: slug trims/)
  assert.equal(
    execFileSync('git', ['-C', join(home, 'remote'), 'branch', '--format=%(refname:short)'], { encoding: 'utf8' }).trim(),
    'factory/add-shout',
  )
  // A regression stops the release every time, not only the first. What was refuted on arrival does not count.
  git('merge', '-q', '--no-edit', 'factory/add-shout')
  put(src, 'index.mjs', readFileSync(join(src, 'index.mjs'), 'utf8').replace('s.toLowerCase()', 's.trim()'))
  git('commit', '-qam', 'break')
  await app.factory.syncSource(p)
  const release = app.engine.start(p, 'release')
  assert.match((await app.engine.settled(release)).error ?? '', /1 broken promise.*\n.*lowers the case/)
  app.engine.retry(release)
  assert.match((await app.engine.settled(release)).error ?? '', /lowers the case/)
  assert.equal(git('branch', '--list', 'factory/work'), '')
  assert.equal(state().split('|').slice(1).join(), before.split('|').slice(1).join())
  assert.equal(existsSync(hooked), false)

  await assert.rejects(app.factory.takeBack(p, 'change-1'), /touch the same lines/)
  assert.equal(app.store.node(p, 'change-1')!.status, 'delivered', 'nothing half done')
  git('revert', '--no-edit', 'HEAD')
  await app.factory.syncSource(p)
  // Taken back, a change takes its requirements with it, and nothing of the others goes.
  const shout = app.store.node<any>(p, 'change-1')!,
    count = () => app.factory.blueprint(p)!.capabilities.flatMap((x) => x.claims).length,
    had = count(),
    contract = app.factory.blueprint(p)!.contract
  await app.factory.takeBack(p, 'change-1')
  assert.doesNotMatch(await app.factory.repo(p).read('main', 'index.mjs'), /shout/)
  assert.equal(app.store.node(p, 'change-1')!.status, 'declined')
  assert.equal(app.store.node(p, 'text.shout')!.status, 'retired')
  assert.equal(count(), had - shout.data.tried.filter((x: any) => x.own).length)
  for (const l of shout.data.wrote) assert.ok(contract.includes(l) && !app.factory.blueprint(p)!.contract.split('\n').includes(l))
  assert.ok(
    app.store
      .nodes(p, 'claim')
      .filter((x) => /note/.test(x.id))
      .every((x) => x.status === 'active'),
  )
  await assert.rejects(app.factory.takeBack(p, 'change-1'), /Only finished work/)
})
