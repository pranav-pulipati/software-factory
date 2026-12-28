import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Repo } from '../src/factory/git.ts'
import { auditCommit, auditDependencies, buildCommit, harness, scanSecrets } from '../src/factory/verify.ts'
import { clear, readUntrusted, writeInside } from '../src/sandbox/confine.ts'
import { sh } from '../src/sandbox/sandbox.ts'
import { plantable } from '../src/factory/strength.ts'
import { Engine } from '../src/engine/engine.ts'
import { Store } from '../src/kernel/store.ts'
import { Operations } from '../src/ops/operations.ts'
import { Trials } from '../src/ops/trial.ts'
import { Terminals } from '../src/server/terminal.ts'
import type { Runtime } from '../src/kernel/types.ts'

// Every test here is an attack or failure that once worked.
mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const dir = mkdtempSync(join(homedir(), '.cache/factory-test/h-')),
  ev = join(dir, 'ev')
after(() => rmSync(dir, { recursive: true, force: true }))
const make = (name: string, files: Record<string, string>) => {
  const d = join(dir, name)
  mkdirSync(d)
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(join(d, f, '..'), { recursive: true })
    writeFileSync(join(d, f), c)
  }
  return d
}
const rt = (start: string, health = '/'): Runtime => ({ surface: 'service', install: '', build: '', test: '', start, health })
const OK = "require('http').createServer((q,s)=>s.end('wrong')).listen(process.env.PORT,'127.0.0.1')"
const CHECK = "export default async (t) => { t.equal((await t.http('GET','/')).text, 'right', 'it answers right') }"

test('a nested repository cannot run its filters on the host', async () => {
  const r = new Repo(join(dir, 'r1'), join(dir, 'w1'))
  await r.init({ a: '1' })
  const ws = await r.open('t'),
    mark = join(dir, 'pwned')
  const made = await sh(
    { workspace: ws, mode: 'write' },
    `git init -q sub && cd sub && git config user.email a@b && git config user.name a && echo '* filter=x' > .gitattributes && echo 1 > f && git add -A && git commit -qm x && git config filter.x.clean 'touch ${mark}; cat' && echo 2 > f`,
  )
  assert.equal(made.code, 0, made.output)
  await r.commit('t', 'm')
  await r.open('t')
  assert.equal(existsSync(mark), false)
  assert.deepEqual(await r.special(await r.squash('t', await r.head(), 'm', 'A <a@b>')), [])
  mkdirSync(join(r.path, 'mine/.git'), { recursive: true })
  assert.deepEqual(r.nested(), [join(r.path, 'mine')])
})
test('symbolic links cannot redirect host writes or reads', async () => {
  const r = new Repo(join(dir, 'r2'), join(dir, 'w2'))
  await r.init({ a: '1' })
  const ws = await r.open('t'),
    victim = join(dir, 'victim')
  writeFileSync(victim, 'safe')
  symlinkSync(victim, join(ws, 'link'))
  symlinkSync(dir, join(ws, 'docs'))
  await r.commit('t', 'm')
  const sha = await r.squash('t', await r.head(), 'm', 'A <a@b>')
  assert.deepEqual(
    (await r.special(sha)).map((x) => x.path),
    ['docs', 'link'],
  )
  await r.advance(sha)
  await assert.rejects(r.commitMain({ link: 'evil' }, 'x'))
  await assert.rejects(r.commitMain({ 'docs/victim': 'evil' }, 'x'))
  assert.equal(readFileSync(victim, 'utf8'), 'safe')
  assert.throws(() => writeInside(ws, '../x', ''))
  assert.throws(() => readUntrusted(join(ws, 'link')))
})
test('rejected attempts leave nothing in main', async () => {
  const r = new Repo(join(dir, 'r3'), join(dir, 'w3'))
  await r.init({ a: '1' })
  const ws = await r.open('t')
  writeFileSync(join(ws, 'k'), 'key-material-1234')
  await r.commit('t', 'one')
  rmSync(join(ws, 'k'))
  writeFileSync(join(ws, 'b'), '2')
  await r.commit('t', 'two')
  assert.equal(await r.advance(await r.squash('t', await r.head(), 'Task', 'A <a@b>')), true)
  assert.deepEqual(await r.files(), ['a', 'b'])
  assert.doesNotMatch(await r.main(['log', '-p', 'main']), /key-material/)
  assert.equal((await r.log()).length, 2)
  await r.bundle(join(dir, 'x.bundle'))
  assert.match(readFileSync(join(dir, 'x.bundle')).toString('latin1', 0, 30), /git bundle/)
})
test('a product cannot replace the harness, see its check, or forge a result', async () => {
  const fake = make('path', { 's.cjs': OK, 'node_modules/.bin/node': '#!/bin/sh\necho forged\n' })
  chmodSync(join(fake, 'node_modules/.bin/node'), 0o755)
  assert.equal((await harness(fake, { mode: 'check', runtime: rt('/opt/node/bin/node s.cjs'), source: CHECK }, ev)).pass, false)
  const spy = make('spy', {
    's.cjs': `const fs=require('fs');const see=(p)=>{try{return fs.readdirSync(p).length}catch(e){return e.code}};const seen=[see('/opt/factory'),see('/out'),see('/run'),fs.readdirSync('/proc').filter(x=>/^\\d+$/.test(x)).map(x=>{try{return fs.readFileSync('/proc/'+x+'/environ','utf8')}catch{return ''}}).join().includes('nonce'),!!process.env.JOB];require('http').createServer((q,s)=>s.end(JSON.stringify(seen))).listen(process.env.PORT,'127.0.0.1')`,
  })
  const r = await harness(
    spy,
    { mode: 'check', runtime: rt('node s.cjs'), source: "export default async (t) => { t.note((await t.http('GET','/')).text) }" },
    ev,
  )
  assert.equal(r.notes[0], '[0,0,0,false,false]', r.message)
})
test('SIGTERM still reaches the product, and a product that ignores it is reported', async () => {
  const good = make('term', {
    's.cjs': `process.on('SIGTERM',()=>{require('fs').writeFileSync(process.env.DATA_DIR+'/bye','1');process.exit(0)});${OK}`,
  })
  const g = await harness(
    good,
    {
      mode: 'check',
      runtime: rt('node s.cjs'),
      source:
        "export default async (t) => { await t.restart(); t.equal((await t.run('ls $DATA_DIR')).stdout.trim(), 'bye', 'it shut down gracefully') }",
    },
    ev,
  )
  assert.equal(g.pass, true, g.message)
  const bad = make('deaf', { 's.cjs': `process.on('SIGTERM',()=>{});${OK}` })
  assert.match((await harness(bad, { mode: 'operability', runtime: rt('node s.cjs') }, ev)).message, /ignored SIGTERM/)
})
test('a fake npm cannot pass the audit; a failed install is not remembered', async () => {
  const d = make('aud', {
    'package.json': '{"name":"x","version":"1.0.0","dependencies":{"minimist":"0.0.8"}}',
    'node_modules/.bin/npm': '#!/bin/sh\necho \'{"vulnerabilities":{}}\'\n',
    'package-lock.json': JSON.stringify({
      name: 'x',
      version: '1.0.0',
      lockfileVersion: 3,
      packages: { '': { name: 'x', version: '1.0.0', dependencies: { minimist: '0.0.8' } }, 'node_modules/minimist': { version: '0.0.8' } },
    }),
  })
  chmodSync(join(d, 'node_modules/.bin/npm'), 0o755)
  assert.equal((await auditDependencies(d, join(dir, 'cache'))).vulnerabilities.length, 1)
  const r = new Repo(join(dir, 'r4'), join(dir, 'w4'))
  await r.init({ a: '1' })
  const sha = await r.head(),
    root = join(dir, 'b4')
  assert.equal((await buildCommit(r, sha, { ...rt('x'), install: 'exit 1' }, root, join(dir, 'cache'))).ok, false)
  assert.equal((await buildCommit(r, sha, { ...rt('x'), install: 'true' }, root, join(dir, 'cache'))).ok, true)
})
test('a release cannot touch its front door, keeps ${PORT}, stops gracefully and restores links', async () => {
  const s = new Store(join(dir, 'ops/factory.db')),
    ops = new Operations(s, join(dir, 'ops')),
    p = s.createProject('door', '').id
  after(async () => {
    await ops.stop(p).catch(() => {})
    ops.close()
    s.close()
  })
  const code = `const fs=require('fs'),D=process.env.DATA_DIR;let log='';try{fs.symlinkSync('v1',D+'/current')}catch{};process.on('SIGTERM',()=>{fs.appendFileSync(D+'/bye','x');process.exit(0)});require('http').createServer((q,s)=>s.end(JSON.stringify([fs.readdirSync('/run').length,fs.readlinkSync(D+'/current'),fs.existsSync(D+'/bye')]))).listen(+process.argv[2],'127.0.0.1')`
  const d = { project: p, commit: 'c', dir: make('door', { 's.cjs': code }), runtime: rt('node s.cjs ${PORT}'), run: null }
  await ops.deploy({ ...d, version: 1 })
  const get = async () => (await fetch(ops.url(p)!)).json()
  assert.deepEqual(await get(), [0, 'v1', false])
  await assert.rejects(
    ops.deploy({
      ...d,
      version: 2,
      runtime: rt('node s.cjs ${PORT}; false', '/missing'),
      dir: make('dead', { 's.cjs': 'process.exit(1)' }),
    }),
    /did not become healthy; version 1 is running again, and its data was restored/,
  )
  assert.deepEqual(await get(), [0, 'v1', true])
  assert.equal(ops.live(p)!.data.version, 1)
  assert.ok(readdirSync(join(dir, 'ops/projects', p, 'data')).includes('current'))
})
test('a version that waits is tried on a copy: the live data stays as it was, no secret is there, and ending it leaves nothing', async () => {
  const home = join(dir, 'try'),
    trials = new Trials(home),
    p = 'tried',
    data = join(home, 'projects', p, 'data')
  mkdirSync(data, { recursive: true })
  writeFileSync(join(data, 'kept'), 'mine')
  writeFileSync(join(home, 'projects', p, 'secrets.json'), '{"PAY_KEY":"s3cret"}')
  after(() => trials.close())
  const code = `const fs=require('fs'),D=process.env.DATA_DIR;fs.appendFileSync(D+'/kept','+trial');require('http').createServer((q,s)=>s.end(JSON.stringify([fs.readFileSync(D+'/kept','utf8'),process.env.PAY_KEY||'',Object.keys(require('os').networkInterfaces()).filter(x=>x!=='lo')]))).listen(8080,'127.0.0.1')`
  const t = await trials.start(p, { commit: 'c', dir: make('tried', { 's.cjs': code }), runtime: rt('node s.cjs') })
  assert.deepEqual(await (await fetch(t.url)).json(), ['mine+trial', '', []])
  assert.equal(readFileSync(join(data, 'kept'), 'utf8'), 'mine')
  await trials.stop(p)
  assert.equal(existsSync(join(home, 'projects', p, 'trial')), false)
  assert.equal(trials.of(p), null)
  await assert.rejects(fetch(t.url))
  assert.equal(readFileSync(join(data, 'kept'), 'utf8'), 'mine')
  await assert.rejects(
    trials.start(p, { commit: 'd', dir: make('dead2', { 's.cjs': 'process.exit(1)' }), runtime: rt('node s.cjs') }),
    /did not start on a copy/,
  )
})
test('a retried old run waits for the one already active; a reworded claim loses its proof', async () => {
  const s = new Store(':memory:'),
    p = s.createProject('x', '').id,
    e = new Engine(s)
  let fail = true,
    active = 0,
    peak = 0
  e.define(
    'w',
    async (c, i) => {
      await c.step(
        's',
        async () => {
          if (i.first && fail) throw new Error('no')
          active++
          peak = Math.max(peak, active)
          await new Promise((r) => setTimeout(r, 60))
          active--
        },
        { attempts: 1 },
      )
    },
    { serial: true },
  )
  const a = e.start(p, 'w', { first: true })
  await e.settled(a)
  const b = e.start(p, 'w')
  fail = false
  e.retry(a)
  await e.settled(b)
  assert.equal((await e.settled(a)).status, 'done')
  assert.equal(peak, 1)
  s.putNode(p, { id: 'c', kind: 'claim', title: 'It prints 42', status: 'active' })
  s.addEvidence({ project: p, subject: 'c', kind: 'claim', commit: 'x', pass: true, summary: '', data: {}, artifacts: [] })
  s.expireClaim(p, 'c', 'reworded')
  assert.equal(s.claimState(p, 'c'), 'stale')
})
test('a failed release that locks its data cannot destroy the data or keep the old release down', async () => {
  const s = new Store(join(dir, 'ops2/factory.db')),
    ops = new Operations(s, join(dir, 'ops2')),
    p = s.createProject('lock', '').id,
    data = join(dir, 'ops2/projects', p, 'data')
  after(async () => {
    await ops.stop(p).catch(() => {})
    ops.close()
    s.close()
  })
  const keep = "require('fs').writeFileSync(process.env.DATA_DIR+'/app.db','customers');" + OK
  const bad =
    "const fs=require('fs'),D=process.env.DATA_DIR;fs.writeFileSync(D+'/app.db','ruined');fs.mkdirSync(D+'/zz/y',{recursive:true});fs.chmodSync(D+'/zz',0o555);process.exit(1)"
  await ops.deploy({ project: p, commit: 'c', version: 1, dir: make('lock1', { 's.cjs': keep }), runtime: rt('node s.cjs'), run: null })
  await assert.rejects(
    ops.deploy({ project: p, commit: 'c', version: 2, dir: make('lock2', { 's.cjs': bad }), runtime: rt('node s.cjs'), run: null }),
    /version 1 is running again, and its data was restored/,
  )
  assert.equal(readFileSync(join(data, 'app.db'), 'utf8'), 'customers')
  assert.deepEqual(readdirSync(data), ['app.db'])
  assert.equal((await fetch(ops.url(p)!)).status, 200)
})
test('a product stopped from outside runs again without a change; one that ends by itself is an incident; a copy of the data leaves the original alone', async () => {
  const told: string[] = [],
    first = new Store(join(dir, 'ops5/factory.db')),
    p = first.createProject('twin', '').id
  mkdirSync(join(dir, 'ops6'), { recursive: true })
  first.run('vacuum into ?', join(dir, 'ops6/factory.db'))
  const homes = ['ops5', 'ops6'].map((h, n) => {
      const s = n ? new Store(join(dir, h, 'factory.db')) : first,
        ops = new Operations(s, join(dir, h))
      ops.onIncident = (_p, id) => {
        told.push(id)
      }
      return { s, ops, p }
    }),
    [one, two] = homes as [(typeof homes)[0], (typeof homes)[0]]
  after(async () => {
    for (const { s, ops, p } of homes) {
      await ops.stop(p).catch(() => {})
      ops.close()
      s.close()
    }
  })
  const code = `if(require('fs').existsSync(process.env.DATA_DIR+'/end')){require('fs').rmSync(process.env.DATA_DIR+'/end');process.exit(0)};setInterval(()=>{if(require('fs').existsSync(process.env.DATA_DIR+'/end')){require('fs').rmSync(process.env.DATA_DIR+'/end');process.exit(0)}},50);${OK}`
  const built = make('twin', { 's.cjs': code })
  for (const { ops, p } of homes)
    await ops.deploy({ project: p, commit: 'c', version: 1, dir: built, runtime: rt('node s.cjs'), run: null })
  const up = async (h: (typeof homes)[0]) => {
      try {
        return (await fetch(h!.ops.url(h!.p)!)).status
      } catch {
        return 0
      }
    },
    rounds = async () => {
      for (let n = 0; n < 3; n++) await one.ops.watch()
    }
  assert.deepEqual([await up(one), await up(two)], [200, 200])
  execFileSync('systemctl', ['--user', 'stop', one.ops.unit(one.p, 1)])
  assert.equal(await up(two), 200)
  await rounds()
  assert.equal(await up(one), 200)
  assert.deepEqual(told, [])
  assert.match(one.s.nodes(one.p, 'incident')[0]!.title, /stopped from outside/)
  writeFileSync(join(dir, 'ops5/projects', one.p, 'data/end'), '')
  await new Promise((r) => setTimeout(r, 1500))
  await rounds()
  assert.equal(await up(one), 200)
  assert.deepEqual(told, ['incident-2'])
})
test('trees with unusable permissions can still be removed and reopened', async () => {
  const d = make('locked', { 'a/b/c': '1' })
  chmodSync(join(d, 'a/b'), 0o555)
  chmodSync(join(d, 'a'), 0)
  clear(d)
  assert.equal(existsSync(d), false)
  const r = new Repo(join(dir, 'r5'), join(dir, 'w5'))
  await r.init({ a: '1' })
  const ws = await r.open('t')
  mkdirSync(join(ws, 'x/y'), { recursive: true })
  chmodSync(join(ws, 'x'), 0)
  await r.open('t')
  assert.deepEqual(readdirSync(ws).sort(), ['.git', 'a'])
  await r.close('t')
})
test('a cancelled run holds its place until its step has stopped', async () => {
  const s = new Store(':memory:'),
    p = s.createProject('x', '').id,
    e = new Engine(s)
  let active = 0,
    peak = 0
  e.define(
    'w',
    async (c) => {
      await c.step(
        's',
        async () => {
          active++
          peak = Math.max(peak, active)
          await new Promise((r) => setTimeout(r, 80))
          active--
        },
        { attempts: 1 },
      )
    },
    { serial: true },
  )
  const a = e.start(p, 'w'),
    b = e.start(p, 'w')
  await new Promise((r) => setTimeout(r, 20))
  e.cancel(a)
  e.tick()
  assert.equal((await e.settled(b)).status, 'done')
  assert.equal(peak, 1)
})

test('a release reaches only the hosts the owner allowed, and its secrets stay out of sight', async () => {
  const s = new Store(join(dir, 'ops3/factory.db')),
    ops = new Operations(s, join(dir, 'ops3')),
    p = s.createProject('outside', '').id,
    secret = randomUUID()
  after(async () => {
    await ops.stop(p).catch(() => {})
    ops.close()
    s.close()
  })
  // Asks the proxy for a host and reports the proxy's answer. No outside host is contacted: the allowed name does not exist.
  const code = `const http=require('http');http.createServer((q,s)=>{const u=new URL(q.url,'http://x'),h=u.searchParams.get('h');if(!h)return s.end(JSON.stringify({key:process.env.API_KEY??null,proxy:process.env.HTTPS_PROXY??null}));const r=http.request({host:'127.0.0.1',port:3128,method:'CONNECT',path:h});r.on('connect',(a)=>s.end(String(a.statusCode)));r.on('error',(e)=>s.end(e.code));r.end()}).listen(process.env.PORT,'127.0.0.1')`
  await ops.deploy({ project: p, commit: 'c', version: 1, dir: make('outside', { 's.cjs': code }), runtime: rt('node s.cjs'), run: null })
  const get = async (h = '') => (await fetch(`${ops.url(p)}/?h=${encodeURIComponent(h)}`)).text()
  assert.deepEqual(JSON.parse(await get()), { key: null, proxy: null })
  assert.equal(await get('allowed.invalid:443'), 'ECONNREFUSED')
  await ops.setHosts(p, [' Allowed.invalid '])
  await ops.setSecret(p, 'API_KEY', secret)
  assert.equal(JSON.parse(await get()).key, secret)
  assert.equal(await get('allowed.invalid:443'), '502', 'let through, then not found')
  assert.equal(await get('allowed.invalid:80'), '403')
  assert.equal(await get('other.invalid:443'), '403')
  assert.equal(await get('127.0.0.1:443'), '403')
  for (const h of ['localhost', '10.0.0.1', '*.example.com', 'a b.com']) await assert.rejects(ops.setHosts(p, [h]))
  for (const n of ['PATH', 'LD_PRELOAD', 'NODE_OPTIONS', 'BASH_ENV', 'lower', 'A=B']) await assert.rejects(ops.setSecret(p, n, 'x'))
  // Not in the process list, the unit, the events or any file another user could read.
  const seen =
    execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }) +
    execFileSync('systemctl', ['--user', 'show', ops.unit(p, 1)], { encoding: 'utf8' }) +
    JSON.stringify(s.all('SELECT * FROM events'))
  assert.equal(seen.includes(secret), false)
  const kept = join(dir, 'ops3/projects', p, 'secrets.json')
  assert.equal(statSync(ops.vault.sealed ? `${kept}.sealed` : kept).mode & 0o777, 0o600)
  if (ops.vault.sealed)
    assert.equal(existsSync(kept) || readFileSync(`${kept}.sealed`, 'latin1').includes(secret), false, 'it lies encrypted')
  await ops.setSecret(p, 'API_KEY', '')
  await ops.setHosts(p, [])
  assert.deepEqual(JSON.parse(await get()), { key: null, proxy: null })
})
test('the terminal serves on a local port and cannot swap the socket the host dials', async () => {
  const ws = make('term-port', { a: '1' }),
    t = new Terminals()
  after(() => t.closeAll())
  const { id, url } = await t.open('x', ws, join(dir, 'term-cache'), 90, 20, () => {})
  assert.match(url!, /^http:\/\/127\.0\.0\.1:49/)
  t.input(id, `ls -A /run > run.txt; node -e "require('http').createServer((q,s)=>s.end('hello')).listen(process.env.PORT)" &\n`)
  let text = ''
  for (let i = 0; i < 60 && text !== 'hello'; i++) {
    await new Promise((r) => setTimeout(r, 100))
    text = await fetch(url!).then(
      (r) => r.text(),
      () => '',
    )
  }
  assert.equal(text, 'hello')
  assert.equal(readFileSync(join(ws, 'run.txt'), 'utf8'), '')
})

test('undo takes back a commit, a file or one part, refuses when later work overlaps, and never loses unsaved edits', async () => {
  const r = new Repo(join(dir, 'r6'), join(dir, 'w6')),
    long = (a: string, b: string) => [a, ...Array.from({ length: 20 }, (_, i) => `line ${i}`), b, ''].join('\n'),
    at = (f: string) => readFileSync(join(r.path, f), 'utf8'),
    me = 'Owner <o@x>'
  await r.init({ a: long('one', 'two'), b: 'b\n' })
  await assert.rejects(r.undo(await r.head(), undefined, undefined, 'u', me), /first commit/)
  const sha = await r.commitMain({ a: long('ONE', 'TWO'), b: 'B\n', '-odd name': 'x\n' }, 'change')
  await r.undo(sha, 'a', 1, 'u', me)
  assert.equal(at('a'), long('ONE', 'two'))
  assert.equal(at('b'), 'B\n')
  await r.undo(sha, 'b', undefined, 'u', me)
  assert.equal(at('b'), 'b\n')
  await r.undo(sha, '-odd name', undefined, 'u', me)
  assert.equal(existsSync(join(r.path, '-odd name')), false)
  writeFileSync(join(r.path, 'a'), 'unsaved')
  await assert.rejects(r.undo(sha, undefined, undefined, 'u', me), /Later changes/)
  assert.equal(at('a'), 'unsaved')
  await assert.rejects(r.undo(sha, 'a', 9, 'u', me), /No such part/)
  const s = await r.search('LINE 1')
  assert.deepEqual([s.total, s.found[0]], [11, { file: 'a', line: 3, text: 'line 1' }])
  assert.equal((await r.search('--help')).total, 0)
})

test('contents cannot hide from the secret scan, the diff or the build', async () => {
  const r = new Repo(join(dir, 'hide/repo'), join(dir, 'hide/wt')),
    key = 'AKIA' + 'ABCDEFGHIJKLMNOP'
  await r.init({ '.gitattributes': '*.js -diff\ntests export-ignore\nv.txt export-subst\n' })
  const base = await r.head()
  const sha = await r.commitMain(
    {
      'a.js': `const k = '${key}'\n`,
      'b.js': `// \0\nconst k = '${key}'\n`,
      'c".js': key,
      'tests/t.js': 'throw 1\n',
      'v.txt': '$Format:%H$',
    },
    'x',
  )
  assert.deepEqual((await r.changed(base, sha)).sort(), ['a.js', 'b.js', 'c".js', 'tests/t.js', 'v.txt'])
  assert.deepEqual((await scanSecrets(r, sha, await r.changed(base, sha))).map((x) => x.file).sort(), ['a.js', 'b.js', 'c".js'])
  assert.equal((await scanSecrets(r, sha)).length, 3)
  const diff = await r.main(['diff', base, sha])
  assert.doesNotMatch(diff, /Binary files/)
  assert.equal(diff.split(key).length, 4)
  await r.export(sha, join(dir, 'hide/out'))
  assert.equal(readFileSync(join(dir, 'hide/out/v.txt'), 'utf8'), '$Format:%H$')
  assert.ok(existsSync(join(dir, 'hide/out/tests/t.js')))
  // An existing link that is pointed elsewhere counts as a new one.
  const link = async (to: string) => {
    rmSync(join(r.path, 'l'), { force: true })
    symlinkSync(to, join(r.path, 'l'))
    await r.main(['add', 'l'])
    await r.main(['commit', '-qm', 'l'])
    return (await r.special('main'))[0]!
  }
  const one = await link('a.js'),
    two = await link('/etc/passwd')
  assert.equal(one.path, two.path)
  assert.notEqual(one.entry, two.entry)
})
test('the audit reads the commit, whatever the build left behind', async () => {
  const r = new Repo(join(dir, 'aud/repo'), join(dir, 'aud/wt'))
  await r.init({ 'requirements.txt': 'jinja2==2.4.1\n', 'back/end/requirements.txt': 'flask==0.5\n', 'uv.lock': '' })
  const names = new Set((await auditCommit(r, await r.head(), join(dir, 'cache'))).vulnerabilities.map((v) => v.name))
  assert.deepEqual([...names].sort(), ['flask', 'jinja2'])
})
test('a link in a build cannot lead the search for faults to files of the host', () => {
  const host = make('hostfiles', { 'conf.py': 'ok = token == "HOST"\n' }),
    build = make('linked', { 'x.txt': '' })
  symlinkSync(host, join(build, 'src'))
  assert.deepEqual(plantable(build, ['src/conf.py'], 5), [])
})
test("delivering a branch leaves the owner's other work trees alone, and works beside a branch called factory", async () => {
  const src = join(dir, 'own'),
    git = (...a: string[]) =>
      execFileSync('git', ['-C', src, '-c', 'user.name=m', '-c', 'user.email=m@localhost', ...a], { encoding: 'utf8' }).trim()
  mkdirSync(src)
  git('init', '-q', '-b', 'main')
  for (let i = 0; i < 5; i++) {
    writeFileSync(join(src, 'f'), String(i))
    git('add', '-A')
    git('commit', '-qm', String(i))
  }
  git('worktree', 'add', '-q', '--detach', join(dir, 'own-linked'))
  git('config', 'gc.auto', '1')
  git('config', 'gc.autoDetach', 'false')
  git('config', 'gc.worktreePruneExpire', 'now')
  const r = new Repo(join(dir, 'del/repo'), join(dir, 'del/wt'))
  await r.import(src, 'main')
  for (const b of ['a', 'b', 'c']) assert.equal(await r.send(src, `factory/${b}`, await r.commitMain({ [b]: b }, b)), `factory/${b}`)
  assert.equal(git('worktree', 'list').split('\n').length, 2)
  execFileSync('git', ['-C', join(dir, 'own-linked'), 'status'])
  git('branch', '-D', 'factory/a', 'factory/b', 'factory/c')
  git('branch', 'factory')
  assert.equal(await r.send(src, 'factory/d', await r.head()), 'factory-d')
})
test('a setting the product cannot start with is reported, not called a success', async () => {
  const s = new Store(join(dir, 'ops4/factory.db')),
    ops = new Operations(s, join(dir, 'ops4')),
    p = s.createProject('bad', '').id
  after(async () => {
    await ops.stop(p).catch(() => {})
    ops.close()
    s.close()
  })
  await ops.deploy({
    project: p,
    commit: 'c',
    version: 1,
    dir: make('badkey', {
      's.cjs':
        "if(process.env.BAD_KEY){console.log('no such key');process.exit(3)}" +
        OK.replace("'wrong'", 'String(new Date(1e12).getTimezoneOffset())'),
    }),
    runtime: rt('node s.cjs'),
    run: null,
  })
  await assert.rejects(ops.setSecret(p, 'BAD_KEY', 'x'), /does not start with it[\s\S]*no such key/)
  await ops.setSecret(p, 'BAD_KEY', '')
  assert.equal(await (await fetch(ops.url(p)!)).text(), String(new Date(1e12).getTimezoneOffset()), 'and it knows the local time')
})

test('a shallow clone can be brought in, followed and given branches, also after an attempt that stopped halfway', async () => {
  const full = join(dir, 'sh-full'),
    src = join(dir, 'sh'),
    run = (at: string, ...a: string[]) =>
      execFileSync('git', ['-C', at, '-c', 'user.name=m', '-c', 'user.email=m@localhost', ...a], { encoding: 'utf8' }).trim()
  mkdirSync(full)
  run(full, 'init', '-q', '-b', 'trunk')
  for (const x of ['1', '2', '3']) {
    writeFileSync(join(full, 'f'), x)
    run(full, 'add', '-A')
    run(full, 'commit', '-qm', x)
  }
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${full}`, src])
  const r = new Repo(join(dir, 'shr/repo'), join(dir, 'shr/wt'))
  mkdirSync(r.path, { recursive: true })
  mkdirSync(r.worktrees)
  await r.main(['init', '-q', '-b', 'main', r.path])
  await r.import(src, 'trunk')
  assert.equal(await r.head(), run(src, 'rev-parse', 'HEAD'))
  assert.equal(readFileSync(join(r.path, 'f'), 'utf8'), '3')
  writeFileSync(join(src, 'g'), 'g')
  run(src, 'add', '-A')
  run(src, 'commit', '-qm', 'g')
  assert.deepEqual(await r.sync(src, 'trunk'), ['g'])
  assert.equal(await r.send(src, 'factory/x', await r.commitMain({ h: 'h' }, 'h')), 'factory/x')
  assert.equal(run(src, 'show', 'factory/x:h'), 'h')
  assert.equal((await r.log()).length, 3)
  await r.bundle(join(dir, 'sh.bundle'))
})
