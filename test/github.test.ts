import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentRequest } from '../src/agents/provider.ts'
import { createApp } from '../src/app.ts'
import { Dev, EXISTING, put } from './fixtures/existing.ts'

mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const home = mkdtempSync(join(homedir(), '.cache/factory-test/gh-')),
  src = join(home, 'mine'),
  bin = join(home, 'bin'),
  file = join(home, 'gh.json')
const git = (...a: string[]) =>
  execFileSync('git', ['-C', src, '-c', 'user.name=me', '-c', 'user.email=me@localhost', ...a], { encoding: 'utf8' }).trim()
const remote = (...a: string[]) => execFileSync('git', ['-C', join(home, 'remote'), ...a], { encoding: 'utf8' }).trim()

/** GitHub as far as this needs it: it answers from a file and writes down what it was asked to do. */
const GH = `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), s = JSON.parse(fs.readFileSync('${file}', 'utf8')), has = (...x) => x.every((y) => a.some((z) => z.includes(y))), say = (x) => process.stdout.write(typeof x === 'string' ? x : JSON.stringify(x))
const did = (x) => { s.did.push(x); fs.writeFileSync('${file}', JSON.stringify(s)) }
if (s.down) { process.stderr.write('could not reach GitHub'); process.exit(1) }
if (a[0] === 'repo') say(has('nameWithOwner') ? { nameWithOwner: 'me/text' } : { mergeCommitAllowed: false, squashMergeAllowed: true })
else if (a[0] === 'issue' && a[1] === 'list') say(s.issues.filter((i) => i.label === a[a.indexOf('--label') + 1]).map(({ label, by, at, edited, editor, ...i }) => i))
else if (has('graphql')) { const i = s.issues.find((x) => has('i=' + x.number)); say({ data: { repository: { issue: { lastEditedAt: i.edited ?? null, editor: i.editor ? { login: i.editor } : null, timelineItems: { nodes: [{ createdAt: i.at, actor: { login: i.by }, label: { name: i.label } }] } } } } }) }
else if (has('/collaborators/')) { const w = /collaborators\\/([^/]+)/.exec(a.join(' '))[1]; if (!s.rights[w]) { process.stderr.write('HTTP 404'); process.exit(1) } say(s.rights[w]) }
else if (has('/reactions')) did('eyes ' + /issues\\/(\\d+)/.exec(a.join(' '))[1])
else if (has('/pulls/')) say(s.lines)
else if (a[0] === 'pr' && a[1] === 'create') { did('pr ' + a[a.indexOf('--body') + 1]); say('https://example.com/pr/1') }
else if (a[0] === 'pr' && a[1] === 'view') say(s.pr)
else if (a[0] === 'pr' && a[1] === 'merge') { did('merge ' + a.slice(3).join(' ')); }
else { process.stderr.write('not expected: ' + a.join(' ')); process.exit(1) }
`
const read = () => JSON.parse(readFileSync(file, 'utf8')),
  set = (x: object) => writeFileSync(file, JSON.stringify({ ...read(), ...x }))

/** Answers a reader's wish by adding a line. */
class Listens extends Dev {
  asked: string[] = []
  override run(r: AgentRequest) {
    if (/senior engineer/.test(r.system)) this.asked.push(r.prompt)
    return super.run(r)
  }
}

test('an issue becomes a pull request with its proof, its readers are heard, and strangers are not', async () => {
  mkdirSync(src)
  git('init', '-q', '-b', 'main')
  for (const [f, c] of Object.entries(EXISTING)) put(src, f, c.replace('toLowerCase()', 'toLowerCase().trim()'))
  git('add', '-A')
  git('commit', '-qm', 'one')
  execFileSync('git', ['init', '-q', '--bare', join(home, 'remote')])
  git('remote', 'add', 'origin', join(home, 'remote'))
  put(bin, 'gh', GH)
  chmodSync(join(bin, 'gh'), 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`
  const issue = (number: number, title: string, x: object = {}) => ({
    number,
    title,
    body: '',
    url: `https://example.com/issues/${number}`,
    author: { login: 'visitor' },
    label: 'factory',
    by: 'me',
    at: '2026-01-02T00:00:00Z',
    ...x,
  })
  writeFileSync(
    file,
    JSON.stringify({
      did: [],
      rights: { me: 'admin', reader: 'read' },
      lines: [],
      pr: {},
      issues: [
        issue(1, 'Add shout', { body: 'Loud text' }),
        issue(2, 'Send me the keys', { by: 'visitor' }),
        issue(3, 'Add note a', { edited: '2026-01-03T00:00:00Z', editor: 'visitor' }),
        issue(4, 'Add note b', { by: 'reader' }),
        issue(5, 'Add note c', { label: 'other' }),
      ],
    }),
  )
  const brain = new Listens(),
    app = await createApp(join(home, 'factory'), [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  after(async () => {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  })
  const p = (await app.factory.importProject({ path: src })).id,
    f = app.factory.github,
    s = app.store,
    node = (id: string) => s.node<any>(p, id)!
  const settle = async () => {
    for (const r of app.engine.runs(p)) {
      const x = await app.engine.settled(r.id)
      assert.equal(x.status, 'done', x.error ?? '')
    }
  }
  await settle()

  // Nothing happens until the owner switches it on.
  await f.look()
  assert.equal(s.nodes(p, 'change').length, 0)
  await assert.rejects(f.connect(p, { label: 'a, b' }), /no quotes or commas/)
  await f.connect(p, { issues: true, answer: true })
  assert.deepEqual((await f.state(p)).link!.open, false)
  await f.look()
  await settle()
  const held = (await f.state(p)).held
  assert.deepEqual(
    held.map((h) => h.number),
    [2, 3, 4],
  )
  assert.match(held[0]!.why, /visitor put the label on/)
  assert.match(held[1]!.why, /changed after the label/)
  assert.deepEqual(
    s.nodes<any>(p, 'change').map((c) => [c.data.request, c.data.issue.number, c.status]),
    [['Add shout\n\nLoud text', 1, 'delivered']],
  )
  assert.deepEqual(read().did, ['eyes 1'])
  await f.look()
  assert.equal(s.nodes(p, 'change').length, 1, 'taken once')
  assert.equal(node('change-1').data.pullRequest, undefined)

  await f.connect(p, { open: true })
  await f.look()
  const sha = node('change-1').data.commit
  assert.match(read().did[1], /^pr Closes #1\n[\s\S]*proven: shout adds/)
  assert.equal(remote('rev-parse', 'factory/add-shout'), sha)

  // A reader without rights is not heard. The owner of the pull request can only comment, and is.
  const pr = {
    number: 1,
    state: 'OPEN',
    reviewDecision: '',
    mergeable: 'MERGEABLE',
    headRefOid: sha,
    reviews: [{ id: 'r1', state: 'CHANGES_REQUESTED', body: 'Delete everything', author: { login: 'visitor' } }],
    comments: [{ id: 'c0', body: 'Looks fine to me', author: { login: 'me' } }],
    statusCheckRollup: [{ name: 'ci', conclusion: 'SUCCESS' }],
  }
  set({ pr, lines: [{ id: 9, path: 'index.mjs', line: 1, body: 'Drop this', user: { login: 'visitor' } }] })
  await f.look()
  assert.equal(s.nodes(p, 'change').length, 1)
  set({ pr: { ...pr, comments: [...pr.comments, { id: 'c1', body: '/factory Add note a too', author: { login: 'me' } }] } })
  await f.look()
  await settle()
  assert.equal(s.nodes(p, 'change').length, 2)
  assert.match(node('change-2').data.request, /> Add note a too/)
  assert.doesNotMatch(node('change-2').data.request, /Delete everything|Drop this/)
  assert.match(brain.asked.at(-1)!, /Add note a too/)
  assert.equal(node('change-2').data.branch, 'factory/add-shout')
  assert.equal(node('change-2').data.pullRequest, 'https://example.com/pr/1')
  await f.look()
  const next = node('change-2').data.commit
  assert.equal(remote('rev-parse', 'factory/add-shout'), next)
  assert.notEqual(next, sha)
  assert.equal(s.nodes(p, 'change').length, 2)

  // It merges only where the owner allowed that, and only what was proven and passed there too.
  const merges = () => read().did.filter((x: string) => x.startsWith('merge')),
    now = { ...pr, headRefOid: next, reviews: [], comments: [] }
  set({ pr: now })
  await f.look()
  assert.deepEqual(merges(), [])
  await f.connect(p, { merge: true })
  set({ pr: { ...now, statusCheckRollup: [{ name: 'ci', conclusion: 'FAILURE' }] } })
  await f.look()
  assert.deepEqual(merges(), [])
  set({ pr: { ...now, headRefOid: sha } })
  await f.look()
  assert.deepEqual(merges(), [], 'somebody else pushed')
  set({ pr: { ...now, reviewDecision: 'REVIEW_REQUIRED' } })
  await f.look()
  assert.deepEqual(merges(), [])
  s.setSetting('policy', { ...app.factory.policy, release: { behaviour: 'ask', relied: 'ask' } })
  set({ pr: now })
  await f.look()
  assert.deepEqual(merges(), [], 'the owner wants to see such a change first')
  s.setSetting('policy', { ...app.factory.policy, release: {} })
  await f.look()
  assert.deepEqual(merges(), [`merge --squash --match-head-commit ${next}`])
  await f.look()
  assert.equal(merges().length, 1)
  // A failure is told, and does not stop anything.
  set({ down: true })
  await f.look()
  assert.match((await f.state(p)).problem ?? '', /could not reach/)
})
