import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Repo } from '../src/factory/git.ts'
import { auditLocked, lockedPackages } from '../src/factory/audit.ts'
import { auditDependencies, buildCommit, harness, outgrown, runsAlone, scanSecrets, Turns } from '../src/factory/verify.ts'
import { lintBlueprint, spellIds } from '../src/factory/contracts.ts'
import type { Blueprint, Runtime } from '../src/kernel/types.ts'

mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const dir = mkdtempSync(join(homedir(), '.cache/factory-test/v-')),
  ev = join(dir, 'ev')
after(() => rmSync(dir, { recursive: true, force: true }))
const web: Runtime = {
  surface: 'web',
  install: '',
  build: '',
  test: 'node --check server.mjs',
  start: 'node server.mjs',
  health: '/healthz',
}
const SERVER = `import http from 'node:http';import fs from 'node:fs';const f=process.env.DATA_DIR+'/n';
const n=()=>fs.existsSync(f)?+fs.readFileSync(f,'utf8'):0;
http.createServer((q,s)=>{if(q.url==='/healthz')return s.end('ok');if(q.method==='POST'){fs.writeFileSync(f,String(n()+1))}
s.setHeader('content-type','text/html');s.end('<!doctype html><html lang=en><title>Counter</title><main><h1>Count</h1><p role=status>'+n()+'</p><form method=post><button>Add</button></form></main>')}).listen(process.env.PORT,'127.0.0.1')`
const app = join(dir, 'app')
mkdirSync(app)
writeFileSync(join(app, 'server.mjs'), SERVER)
const CHECK = `export default async t=>{const p=await t.page();await p.getByRole('button',{name:'Add'}).click();
await t.until(async()=>await p.getByRole('status').textContent()==='1','the count is 1');await t.restart();
await p.goto('/');t.equal(await p.getByRole('status').textContent(),'1','the count survives a restart')}`

test('a true check passes on the product and fails on the null product', async () => {
  const good = await harness(app, { mode: 'check', runtime: web, source: CHECK }, ev)
  assert.equal(good.pass, true, good.message)
  assert.ok(existsSync(join(ev, good.screenshot!)))
  const none = await harness(app, { mode: 'check', runtime: web, source: CHECK, nullProduct: true }, ev)
  assert.equal(none.pass, false)
  assert.equal(none.failed, 'assertion')
  assert.equal(existsSync(join(app, 'n')), false)
})
test('every cookie an answer sets reaches the check, and a failure shows the answer as it was sent', async () => {
  const site = join(dir, 'cookies')
  mkdirSync(site)
  writeFileSync(
    join(site, 'server.mjs'),
    `import{createServer}from'node:http';createServer((q,r)=>{if(q.url==='/healthz')return r.end('ok');r.setHeader('set-cookie',['device=a=b; HttpOnly','session=c; Expires=Fri, 01 Jan 2027 00:00:00 GMT']);r.end('hello')}).listen(process.env.PORT)`,
  )
  const good = await harness(
    site,
    {
      mode: 'check',
      runtime: web,
      source: `export default async t=>{const r=await t.http('GET','/');t.equal(r.cookies,{device:'a=b',session:'c'},'both cookies');t.assert(/device=/.test(r.headers['set-cookie'])&&/session=/.test(r.headers['set-cookie']),'both in the header')}`,
    },
    ev,
  )
  assert.equal(good.pass, true, good.message)
  assert.deepEqual(good.answers, [])
  const bad = await harness(
    site,
    { mode: 'check', runtime: web, source: `export default async t=>{await t.http('GET','/');t.assert(false,'no')}` },
    ev,
  )
  assert.match(bad.answers![0]!, /^GET \/\n200 OK\n[^]*set-cookie: device=a=b; HttpOnly\nset-cookie: session=c;[^]*hello$/)
})
test('zero is zero, however it was worked out, and nothing else is let through', async () => {
  const tried = (a: string) => harness(app, { mode: 'check', runtime: web, source: `export default async t => { ${a} }` }, ev)
  const good = await tried(
    "t.equal([{ a: 0 }], [{ a: -0 }], 'zero'); t.equal(-0, 0, 'zero'); t.includes({ a: 0, b: 1 }, { a: -0 }, 'zero')",
  )
  assert.equal(good.pass, true, good.message)
  for (const x of [
    "t.equal({ a: 0 }, { a: '0' }, 'text')",
    "t.equal({ a: 0 }, { a: null }, 'nothing')",
    "t.equal([0], [], 'missing')",
    "t.equal({ a: 0 }, { a: 0, b: undefined }, 'one more')",
  ])
    assert.equal((await tried(x)).pass, false, x)
})
test('a person in a check stays signed in, by request and by page, and two of them stay apart', async () => {
  const site = join(dir, 'people')
  mkdirSync(site)
  writeFileSync(
    join(site, 'server.mjs'),
    `import{createServer}from'node:http';createServer((q,r)=>{const c=Object.fromEntries((q.headers.cookie??'').split('; ').filter(Boolean).map(x=>x.split('=')));if(q.url==='/healthz')return r.end('ok');r.setHeader('content-type','text/html');if(q.url.startsWith('/in/')){r.setHeader('set-cookie',['device=d; HttpOnly','sid='+q.url.slice(4)+'; HttpOnly; Path=/']);return r.end('in')}if(q.url==='/out'){r.setHeader('set-cookie','sid=; Max-Age=0; Path=/');return r.end('<h1>out</h1>')}r.statusCode=c.sid?200:401;r.end('<h1>'+(c.sid?'Hello '+c.sid:'Sign in')+'</h1>')}).listen(process.env.PORT)`,
  )
  const r = await harness(
    site,
    {
      mode: 'check',
      runtime: web,
      source: `export default async t=>{const a=t.person(),b=t.person();t.equal((await a.http('GET','/')).status,401,'a stranger first');await a.http('POST','/in/ada');await b.http('POST','/in/bo');
t.equal(await a.cookies(),{device:'d',sid:'ada'},'both are kept');t.assert((await a.http('GET','/')).text.includes('Hello ada'),'ada by request');t.assert((await b.http('GET','/')).text.includes('Hello bo'),'bo by request');
const p=await a.page();t.equal(await p.getByRole('heading').textContent(),'Hello ada','ada by page');await p.goto('/out');t.equal((await a.http('GET','/')).status,401,'signed out by page is signed out');t.equal((await b.http('GET','/')).status,200,'bo is not');
await a.http('POST','/in/eve');await p.goto('/');t.equal(await p.getByRole('heading').textContent(),'Hello eve','signed in by request is signed in on the page');t.equal((await t.http('GET','/')).status,401,'nobody else is')}`,
    },
    ev,
  )
  assert.equal(r.pass, true, r.message)
})
test('after a walk every kind of page is photographed once, and nothing is signed out', async () => {
  const site = join(dir, 'site')
  mkdirSync(site)
  writeFileSync(
    join(site, 'server.mjs'),
    `import{createServer}from'node:http';createServer((q,r)=>{if(q.url==='/healthz')return r.end('ok');r.setHeader('content-type',q.url==='/data'?'application/json':'text/html');r.end('<h1>Page '+q.url+'</h1><a href="/item/1">1</a><a href="/item/2">2</a><a href="/logout">out</a><a href="/data">d</a><a href="https://example.org/">away</a>')}).listen(process.env.PORT)`,
  )
  const r = await harness(
    site,
    {
      mode: 'check',
      runtime: web,
      record: true,
      round: true,
      source: `export default async t=>{const p=await t.page();t.assert(false,'an older version stops here')}`,
    },
    ev,
  )
  assert.equal(r.pass, false)
  assert.deepEqual(
    r.round!.map((x) => [x.path, x.title]),
    [
      ['/', 'Page /'],
      ['/item/1', 'Page /item/1'],
    ],
  )
  for (const x of r.round!) assert.ok(existsSync(join(ev, x.frame)))
})
test('a check can kill the product, and upgrade it from the version released before', async () => {
  const old = join(dir, 'old')
  mkdirSync(old)
  writeFileSync(
    join(old, 'server.mjs'),
    SERVER.replace('<h1>Count', '<h1>Old count').replace("process.env.DATA_DIR+'/n'", "process.env.DATA_DIR+'/n'"),
  )
  const source = `export default async t=>{const head=async()=>(await t.http('GET','/')).text;t.assert((await head()).includes('<h1>Count'),'the new one runs first');
await t.previous();t.assert((await head()).includes('Old count'),'the old one runs');t.assert((await t.run('cat server.mjs')).stdout.includes('Old count'),'commands use the old one');await t.http('POST','/');
await t.restart();const now=await head();t.assert(now.includes('<h1>Count')&&now.includes('status>1<'),'the data came along');await t.http('POST','/');await t.crash();t.assert((await head()).includes('status>2<'),'what was confirmed survives a crash')}`
  const r = await harness(app, { mode: 'check', runtime: web, previous: { dir: old, runtime: web }, source, record: true }, ev)
  assert.equal(r.pass, true, r.message)
  assert.deepEqual(
    r.reel!.filter((x) => x.kind === 'restart').map((x) => x.what),
    ['the version released before this one', 'the product', 'the product after killing it without warning'],
  )
  assert.match((await harness(app, { mode: 'check', runtime: web, source }, ev)).message, /No version was released before/)
  assert.equal(existsSync(join(old, 'n')), false)
})
test('a long recording arrives whole, and points at what each statement rests on', async () => {
  const long = await harness(
    app,
    {
      mode: 'check',
      runtime: web,
      record: true,
      source: `export default async t=>{for(let i=0;i<120;i++)await t.run('head -c 1100 /dev/zero | tr "\\\\0" '+String.fromCharCode(97+i%26)+' #'+'x'.repeat(i));t.assert(true,'done')}`,
    },
    ev,
  )
  assert.equal(long.pass, true, long.message)
  assert.ok(JSON.stringify(long.reel).length > 130000)
  const seen = await harness(app, { mode: 'check', runtime: web, record: true, source: CHECK }, ev),
    held = seen.reel!.filter((x) => x.kind === 'hold')
  assert.equal(held.length, 2)
  for (const h of held) {
    assert.ok(h.frame && h.box, JSON.stringify(h))
    assert.ok(h.box![1]! > 0.05 && h.box![1]! < 0.4, 'the box is where the number stands')
  }
})
test('many requests of one kind are one step that tells what each of them got', async () => {
  const shop = join(dir, 'shop')
  mkdirSync(shop)
  writeFileSync(
    join(shop, 's.mjs'),
    `import http from 'node:http';let n=0;http.createServer((q,s)=>s.end(q.method==='POST'?JSON.stringify({job:n<5?{id:String(++n)}:null}):'ok')).listen(process.env.PORT,'127.0.0.1')`,
  )
  const source = (n: number) =>
    `export default async t=>{const all=await Promise.all(Array.from({length:${n}},(_,i)=>t.http('POST','/lease/'+i)));for(const a of all)t.equal(a.status,200,'every worker is answered');t.equal(all.filter(a=>a.json.job).length,Math.min(5,${n}),'five jobs are given out')}`
  const r = await harness(
    shop,
    { mode: 'check', record: true, runtime: { ...web, surface: 'service', start: 'node s.mjs', build: 'true' }, source: source(300) },
    ev,
  )
  assert.equal(r.pass, true, r.message)
  assert.deepEqual(
    r.reel!.map((x) => `${x.kind} ${x.what ?? ''}`),
    ['ask POST /lease/0', 'hold every worker is answered', 'hold five jobs are given out', 'end '].slice(0, r.reel!.length),
  )
  const crowd = r.reel![0]!.crowd!
  assert.equal(crowd.length, 300)
  assert.deepEqual(
    crowd
      .filter((x) => x.got === 'some')
      .map((x) => x.id)
      .sort(),
    ['1', '2', '3', '4', '5'],
  )
  assert.equal(crowd.filter((x) => x.got === 'none').length, 295)
  const few = await harness(
    shop,
    { mode: 'check', record: true, runtime: { ...web, surface: 'service', start: 'node s.mjs', build: 'true' }, source: source(3) },
    ev,
  )
  assert.equal(few.reel!.filter((x) => x.kind === 'ask').length, 3)
})
test('a check that only waits for things states what it waited for, and shows it', async () => {
  const r = await harness(
    app,
    {
      mode: 'check',
      runtime: web,
      record: true,
      source: `export default async t=>{const p=await t.page();await p.getByRole('heading',{level:1}).waitFor();await p.getByRole('heading',{name:'Count'}).waitFor()}`,
    },
    ev,
  )
  assert.equal(r.pass, true, r.message)
  const held = r.reel!.filter((x) => x.kind === 'hold')
  assert.deepEqual(
    held.map((x) => x.what),
    ['\u201cCount\u201d is on the page'],
  )
  assert.ok(held[0]!.frame && held[0]!.box)
})
test('things read together are ringed together', async () => {
  const table = join(dir, 'table')
  mkdirSync(table)
  writeFileSync(
    join(table, 's.mjs'),
    `import http from 'node:http';http.createServer((q,s)=>{s.setHeader('content-type','text/html');s.end('<!doctype html><title>T</title><table style="position:absolute;left:128px;top:80px;width:1024px"><tr><td>one<td>two<td>three</table>')}).listen(process.env.PORT,'127.0.0.1')`,
  )
  const r = await harness(
      table,
      {
        mode: 'check',
        record: true,
        runtime: { ...web, start: 'node s.mjs', build: 'true' },
        source: `export default async t=>{const p=await t.page();const c=await p.locator('td').allTextContents();t.equal(c.length,3,'three cells')}`,
      },
      ev,
    ),
    box = r.reel!.find((x) => x.kind === 'hold')!.box!
  assert.ok(box[0]! < 0.11 && box[2]! > 0.78, `the whole row: ${box}`)
})
test('a check can start the product with another setting, and take it away again', async () => {
  const dated = join(dir, 'dated')
  mkdirSync(dated)
  writeFileSync(
    join(dated, 's.mjs'),
    `import http from 'node:http';http.createServer((q,s)=>s.end(JSON.stringify([process.env.APP_NOW??null,process.env.DATA_DIR]))).listen(process.env.PORT,'127.0.0.1')`,
  )
  const r = await harness(
    dated,
    {
      mode: 'check',
      record: true,
      runtime: { ...web, start: 'node s.mjs', build: 'true' },
      source: `export default async t=>{const now=async()=>(await t.http('GET','/')).json;t.equal(await now(),[null,'/data'],'today');await t.restart({env:{APP_NOW:'2030-01-02',DATA_DIR:'/tmp/x'}});t.equal(await now(),['2030-01-02','/data'],'later');await t.crash();t.equal((await now())[0],'2030-01-02','still later');await t.restart();t.equal((await now())[0],null,'today again')}`,
    },
    ev,
  )
  assert.equal(r.pass, true, r.message)
  assert.ok(r.reel!.some((x) => x.what?.startsWith('the product with APP_NOW=2030-01-02')))
})
test('failures say what was observed, and broken checks are told apart', async () => {
  const f = await harness(
    app,
    {
      mode: 'check',
      runtime: web,
      source: `export default async t=>{const r=await t.http('GET','/');t.equal(r.status,404,'missing pages are 404')}`,
    },
    ev,
  )
  assert.equal(f.failed, 'assertion')
  assert.match(f.message, /expected: 404\nobserved: 200/)
  const b = await harness(app, { mode: 'check', runtime: web, source: `export default async t=>{undefinedThing()}` }, ev)
  assert.equal(b.failed, 'error')
  const d = await harness(app, { mode: 'check', runtime: { ...web, start: 'node -e "process.exit(3)"' }, source: CHECK }, ev)
  assert.match(d.message, /stopped during start-up/)
})
test('accessibility, operability and screenshots', async () => {
  const [a, bad, files, o, s] = await Promise.all([
    harness(app, { mode: 'accessibility', runtime: web }, ev),
    (() => {
      const x = join(dir, 'bad')
      mkdirSync(x)
      writeFileSync(join(x, 'server.mjs'), SERVER.replace('<button>Add</button>', '<button></button><img src=x>'))
      return harness(x, { mode: 'accessibility', runtime: web }, ev)
    })(),
    // Links to a download and to data are not pages: they are passed over, and the pages after them are still examined.
    (() => {
      const x = join(dir, 'files')
      mkdirSync(x)
      writeFileSync(
        join(x, 'server.mjs'),
        SERVER.replace(
          "s.setHeader('content-type','text/html')",
          "if(q.url==='/x.csv'){s.setHeader('content-disposition','attachment');s.setHeader('content-type','text/csv');return s.end('a')}if(q.url==='/d.json'){s.setHeader('content-type','application/json');return s.end('{}')};s.setHeader('content-type','text/html')",
        ).replace('</form>', '</form><a href=/x.csv>File</a> <a href=/d.json>Data</a> <a href=/two>Two</a>'),
      )
      return harness(x, { mode: 'accessibility', runtime: web }, ev)
    })(),
    harness(app, { mode: 'operability', runtime: web }, ev),
    harness(app, { mode: 'shot', runtime: web, path: '/', width: 390 }, ev),
  ])
  assert.equal(a.pass, true, a.message)
  assert.equal(bad.pass, false)
  assert.match(bad.message, /button-name/)
  assert.equal(files.pass, true, files.message)
  assert.deepEqual(files.data.pages, ['/', '/two'])
  assert.equal(o.pass, true, o.message)
  assert.ok(o.data.startMs > 0)
  assert.ok(s.screenshot)
})
test('a check that held shows the pages behind the sign-in to the accessibility rules', async () => {
  const door = join(dir, 'door')
  mkdirSync(door)
  writeFileSync(
    join(door, 's.mjs'),
    `import http from 'node:http';const page=(b)=>'<!doctype html><html lang=en><title>Door</title><main><h1>Door</h1>'+b+'</main>';http.createServer((q,s)=>{s.setHeader('content-type','text/html');if(q.url==='/in'){s.setHeader('set-cookie','in=1');s.statusCode=303;s.setHeader('location','/notes/17');return s.end()}if(q.url.startsWith('/notes')){if(!/in=1/.test(q.headers.cookie??'')){s.statusCode=401;return s.end(page('Sign in first'))}return s.end(page('<p>Your note</p><button></button>'))}s.end(page('<form method=post action=/in><button>Sign in</button></form>'))}).listen(process.env.PORT,'127.0.0.1')`,
  )
  const seen = await harness(
    door,
    {
      mode: 'shot',
      runtime: { ...web, start: 'node s.mjs', build: 'true' },
      setup: "fetch('/in')",
      shots: [
        { path: '/notes/17', width: 390 },
        { path: '/notes/17', script: 'nothing.here' },
        { path: '/', dark: true },
      ],
    },
    ev,
  )
  assert.deepEqual(
    seen.images!.map((x) => !!x.png),
    [true, true, true],
  )
  assert.deepEqual(
    [seen.images![0]!.said, seen.images![2]!.said].map((x) => x.replace(/^Measured: .*36px high.*$/, '')),
    ['', ''],
    'signed in once for all pictures',
  )
  assert.match(seen.images![1]!.said, /nothing is not defined/)
  const source = `export default async t=>{const p=await t.page();await p.getByRole('button',{name:'Sign in'}).click();await p.getByText('Your note').waitFor()}`,
    runtime = { ...web, start: 'node s.mjs', build: 'true' }
  const [walk, look, done] = await Promise.all([
    harness(door, { mode: 'accessibility', runtime }, ev),
    harness(door, { mode: 'check', runtime, source, record: true, examined: [] }, ev),
    harness(door, { mode: 'check', runtime, source, examined: ['/', '/notes/*'] }, ev),
  ])
  assert.equal(walk.pass, true, 'a stranger sees nothing wrong')
  assert.equal(look.pass, true, 'what is seen afterwards never changes the result')
  assert.deepEqual(look.data.around.pages.sort(), ['/', '/notes/*'])
  assert.deepEqual(
    look.data.around.violations.map((x: any) => x.id),
    ['button-name'],
  )
  assert.deepEqual(
    look.reel!.map((x) => `${x.kind} ${x.what ?? ''}`),
    ['open /', 'click Sign in', 'hold “Your note” is on the page', 'end '],
  )
  assert.deepEqual(done.data.around.pages, [])
})
test('command-line products', async () => {
  const c = join(dir, 'cli')
  mkdirSync(c)
  writeFileSync(join(c, 'up.mjs'), 'process.stdout.write((process.argv[2]??"").toUpperCase()+"\\n")')
  const rt: Runtime = { surface: 'cli', install: '', build: '', test: 'true', start: 'node up.mjs', health: '' }
  const source = `export default async t=>{const r=await t.cli('"a b"');t.equal(r.stdout,'A B\\n','upper case')}`
  assert.equal((await harness(c, { mode: 'check', runtime: rt, source }, ev)).pass, true)
  assert.equal((await harness(c, { mode: 'check', runtime: rt, source, nullProduct: true }, ev)).pass, false)
})
test('git: task branches, merges, conflicts, clean builds and hostile work trees', async () => {
  const r = new Repo(join(dir, 'repo'), join(dir, 'wt'))
  await r.init({ 'server.mjs': SERVER, 'a.txt': '1\n' })
  const a = await r.open('a'),
    b = await r.open('b')
  const start = await r.head()
  writeFileSync(join(a, 'a.txt'), '2\n')
  const sa = await r.commit('a', 'two')
  assert.equal(await r.advance(sa), true)
  assert.equal(await r.head(), sa)
  assert.deepEqual(await r.changed(start, sa), ['a.txt'])
  writeFileSync(join(b, 'a.txt'), '3\n')
  const sb = await r.commit('b', 'three')
  assert.equal(await r.advance(sb), false, 'main has moved')
  assert.deepEqual(await r.absorb('b'), ['a.txt'])
  // A builder replaces .git with one that points at its own hooks: the host must not follow it.
  rmSync(join(b, '.git'))
  mkdirSync(join(b, '.git/hooks'), { recursive: true })
  writeFileSync(join(b, '.git/hooks/pre-commit'), `#!/bin/sh\ntouch ${dir}/pwned`, { mode: 0o755 })
  writeFileSync(join(b, '.git/config'), `[core]\nfsmonitor=touch ${dir}/pwned\nbare=false`)
  writeFileSync(join(b, 'c.txt'), 'c')
  await r.commit('b', 'more').catch(() => {})
  assert.equal(existsSync(join(dir, 'pwned')), false)
  await r.close('b')
  await r.open('b')
  const build = await buildCommit(r, sa, web, join(dir, 'builds'), join(dir, 'cache'))
  assert.equal(build.ok, true, JSON.stringify(build.stages))
  assert.equal(existsSync(join(build.dir, '.git')), false)
  assert.equal((await r.log())[0]!.subject, 'two')
  const s = await r.commitMain({ 'k.txt': 'AKIA' + 'ABCDEFGHIJKLMNOP' }, 'key')
  assert.equal((await scanSecrets(r, s)).length, 1)
  assert.equal((await scanSecrets(r, sa)).length, 0)
})
test('dependency audit reports known vulnerabilities and an SBOM', async () => {
  const p = join(dir, 'audit')
  mkdirSync(p)
  writeFileSync(join(p, 'package.json'), '{"name":"x","version":"1.0.0","dependencies":{"minimist":"0.0.8"}}')
  writeFileSync(
    join(p, 'package-lock.json'),
    JSON.stringify({
      name: 'x',
      version: '1.0.0',
      lockfileVersion: 3,
      packages: {
        '': { name: 'x', version: '1.0.0', dependencies: { minimist: '0.0.8' } },
        'node_modules/minimist': { version: '0.0.8', resolved: 'https://registry.npmjs.org/minimist/-/minimist-0.0.8.tgz' },
      },
    }),
  )
  const a = await auditDependencies(p, join(dir, 'cache'))
  assert.equal(a.vulnerabilities[0]?.severity, 'critical', JSON.stringify(a))
  assert.ok(a.sbom)
})
test('the spelling of ids is put right without asking for the whole plan again', () => {
  const b = {
    capabilities: [{ id: 'A', claims: [{ id: 'A1' }, { id: 'Sign_In.Works ' }, { id: 'a1' }] }],
    tasks: [
      { id: 'Build It', claims: ['A1', 'Sign_In.Works ', 'a1'], dependsOn: [] },
      { id: 'later', claims: [], dependsOn: ['Build It'] },
    ],
  } as unknown as Blueprint
  spellIds(b)
  assert.deepEqual(
    b.capabilities[0]!.claims.map((c) => c.id),
    ['A1', 'sign-in.works', 'a1'],
    'two that would become one are left for the planner',
  )
  assert.equal(b.capabilities[0]!.id, 'a')
  assert.deepEqual(
    b.tasks.map((t) => [t.id, t.claims, t.dependsOn]),
    [
      ['build-it', ['A1', 'sign-in.works', 'a1'], []],
      ['later', [], ['build-it']],
    ],
  )
})
test('the blueprint linter catches plans that cannot work', () => {
  const b: Blueprint = {
    name: 'x',
    summary: '',
    users: '',
    outOfScope: [],
    stack: '',
    risks: [],
    decisions: [],
    runtime: web,
    contract: 'c'.repeat(300),
    capabilities: [
      {
        id: 'cap',
        title: '',
        summary: '',
        claims: [
          { id: 'cap.a', statement: 'a', importance: 'must' },
          { id: 'cap.b', statement: 'b', importance: 'must' },
        ],
      },
    ],
    tasks: [
      { id: 't1', title: '', instructions: '', claims: ['cap.a'], dependsOn: [], owns: ['src/'] },
      { id: 't2', title: '', instructions: '', claims: ['cap.b'], dependsOn: [], owns: ['src/ui'] },
    ],
  }
  assert.match(lintBlueprint(b).join(), /both own/)
  b.tasks[1]!.dependsOn = ['t1']
  assert.deepEqual(lintBlueprint(b), [])
  b.tasks[0]!.dependsOn = ['t2']
  assert.match(lintBlueprint(b).join(), /depends on itself/)
  b.tasks = [b.tasks[0]!]
  b.tasks[0]!.dependsOn = []
  assert.match(lintBlueprint(b).join(), /no task implements claim cap\.b/)
  assert.deepEqual(
    lintBlueprint(b, [{ id: 'cap', title: '', summary: '', claims: [{ id: 'cap.b', statement: 'b', importance: 'must' }] }]),
    [],
  )
})

test('Python, Rust and Go dependencies are audited by exact version', async () => {
  const make = (n: string, files: Record<string, string>) => {
    const d = join(dir, n)
    mkdirSync(d)
    for (const [f, c] of Object.entries(files)) writeFileSync(join(d, f), c)
    return d
  }
  const cargo =
    '[[package]]\nname = "me"\nversion = "0.1.0"\n\n[[package]]\nname = "time"\nversion = "0.1.43"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n'
  const all = make('locked-all', {
    'requirements.txt': '# c\nJinja2==2.10 --hash=sha256:aa\nflask[async]==3.0.0 ; python_version > "3"\n',
    'Cargo.lock': cargo,
    'go.mod': 'module m\n\ngo 1.22\n\nrequire golang.org/x/text v0.3.0\nrequire (\n\tgithub.com/a/b v1.2.3 // indirect\n)\n',
  })
  assert.deepEqual(
    lockedPackages(all)
      .packages.map((p) => `${p.ecosystem} ${p.name} ${p.version}`)
      .sort(),
    ['Go github.com/a/b 1.2.3', 'Go golang.org/x/text 0.3.0', 'PyPI flask 3.0.0', 'PyPI jinja2 2.10', 'crates.io time 0.1.43'],
  )
  for (const [n, f] of [
    ['l1', { 'requirements.txt': 'flask>=2\n' }],
    ['l2', { 'pyproject.toml': '[project]\ndependencies = ["flask"]\n' }],
    ['l3', { 'Cargo.toml': '[dependencies]\ntime = "0.1"\n' }],
  ] as const)
    assert.equal(lockedPackages(make(n, f)).problems.length, 1, n)
  assert.deepEqual(lockedPackages(make('l4', { 'pyproject.toml': '[project]\ndependencies = []\n' })), {
    packages: [],
    problems: [],
    npm: [],
  })
  // The live database knows a fault in each of the three; a database that does not answer is an error, not a pass.
  const a = await auditLocked(all)
  assert.equal(a.error, undefined)
  for (const n of ['jinja2', 'time', 'golang.org/x/text'])
    assert.ok(
      a.vulnerabilities.some((v) => v.name === n),
      n,
    )
  assert.ok(a.vulnerabilities.some((v) => v.name === 'jinja2' && v.severity === 'high'))
  assert.match((await auditLocked(all, undefined, 'http://127.0.0.1:9')).error!, /could not be asked/)
})

test('every way to declare a dependency is either audited or reported', () => {
  let n = 0
  const make = (files: Record<string, string>) => {
    const d = join(dir, `dep${n++}`)
    for (const [f, c] of Object.entries(files)) {
      mkdirSync(join(d, f, '..'), { recursive: true })
      writeFileSync(join(d, f), c)
    }
    return lockedPackages(d)
  }
  const found = (f: Record<string, string>) => {
    const r = make(f)
    assert.deepEqual(r.problems, [], JSON.stringify(f))
    return r.packages.map((p) => `${p.ecosystem} ${p.name} ${p.version}`)
  }
  assert.deepEqual(
    found({ 'uv.lock': 'version = 1\n', 'requirements.txt': 'a==1\n-r requirements/dev.txt\n', 'requirements/dev.txt': 'b_c == 2.0\n' }),
    ['PyPI a 1', 'PyPI b-c 2.0'],
  )
  assert.deepEqual(
    found({ 'go.mod': 'module m\nrequire (\n    github.com/a/b v1.0.0 // indirect\n)\nreplace github.com/a/b => github.com/c/d v2.0.0\n' }),
    ['Go github.com/a/b 1.0.0', 'Go github.com/c/d 2.0.0'],
  )
  assert.deepEqual(
    found({
      Gemfile: "gem 'rack'\n",
      'Gemfile.lock': 'GEM\n  remote: https://rubygems.org/\n  specs:\n    rack (2.0.1)\n      base (>= 1)\n\nDEPENDENCIES\n  rack\n',
    }),
    ['RubyGems rack 2.0.1'],
  )
  assert.deepEqual(
    found({
      'package.json': '{"dependencies":{"a":"1"}}',
      'pnpm-lock.yaml':
        "lockfileVersion: '9.0'\n\npackages:\n\n  '@s/a@1.2.3':\n    resolution: {integrity: x}\n\n  b@4.0.0(c@1.0.0):\n    resolution: {integrity: x}\n",
    }),
    ['npm @s/a 1.2.3', 'npm b 4.0.0'],
  )
  assert.deepEqual(
    found({
      'package.json': '{"dependencies":{"a":"1"}}',
      'yarn.lock': '# yarn lockfile v1\n\n"@s/a@^1.0.0", "@s/a@^1.1.0":\n  version "1.2.3"\n  resolved "x"\n\nb@4:\n  version "4.0.0"\n',
    }),
    ['npm @s/a 1.2.3', 'npm b 4.0.0'],
  )
  assert.deepEqual(found({ 'package.json': '{"name":"x"}' }), [])
  assert.deepEqual(found({ 'Cargo.toml': '[package]\nname = "x"\n\n[dependencies]\n' }), [])
  assert.deepEqual(found({ 'node_modules/a/package.json': '{"dependencies":{"b":"1"}}' }), [])
  const lock = (o: object) => JSON.stringify({ lockfileVersion: 3, packages: o })
  assert.deepEqual(
    make({
      'package.json': '{"workspaces":["p/*"],"dependencies":{"a":"1"}}',
      'package-lock.json': lock({ '': {}, 'p/x': {}, 'node_modules/a': {} }),
      'p/x/package.json': '{"dependencies":{"b":"1"}}',
    }),
    { packages: [], problems: [], npm: [''] },
  )
  for (const f of [
    { 'package.json': '{"dependencies":{"a":"1"}}' },
    { 'web/package.json': '{"devDependencies":{"a":"1"}}' },
    { 'package.json': '{"dependencies":{"a":"1"}}', 'package-lock.json': lock({ '': {} }) },
    { 'pyproject.toml': '[project]\nname = "x"\n\n[project.optional-dependencies]\ndev = ["a"]\n' },
    { 'pyproject.toml': '[tool.poetry.dependencies]\npython = "^3"\nflask = "*"\n' },
    { 'pyproject.toml': '[project]\ndependencies = [\n  "flask",\n]\n', 'uv.lock': '' },
    { 'setup.py': 'setup(install_requires=["a"])' },
    { 'Cargo.toml': '[dependencies.time]\nversion = "1"\n' },
    { 'pom.xml': '<project/>' },
    { 'x/requirements-dev.txt': 'a\n' },
    { Gemfile: "gem 'rack'\n" },
  ])
    assert.equal(make(f as unknown as Record<string, string>).problems.length, 1, JSON.stringify(f))
})

test('checks run side by side; one that measures speed goes last and alone, but does not wait for ever', async () => {
  const t = new Turns(),
    log: string[] = [],
    wait = (ms: number) => new Promise((r) => setTimeout(r, ms)),
    job = (n: string, alone = false) =>
      t.take(alone, async () => {
        log.push(`+${n}`)
        await wait(15)
        log.push(`-${n}`)
      })
  await Promise.all([job('a'), job('b'), job('S', true), job('c'), job('d')])
  assert.deepEqual(log.slice(0, 4).sort(), ['+a', '+b', '+c', '+d'], 'nobody waits for it')
  assert.deepEqual(log.slice(-2), ['+S', '-S'])
  const due = new Turns(0),
    seen: string[] = [],
    now = (n: string, alone = false) =>
      due.take(alone, async () => {
        seen.push(`+${n}`)
        await wait(15)
        seen.push(`-${n}`)
      })
  await Promise.all([now('a'), now('S', true), now('b'), now('c')])
  assert.deepEqual(seen.slice(0, 4), ['+a', '-a', '+S', '-S'])
  assert.deepEqual(seen.slice(4, 6).sort(), ['+b', '+c'])
  await assert.rejects(
    t.take(true, async () => {
      throw new Error('x')
    }),
  )
  await job('e')
  assert.equal(log.at(-1), '-e')
  assert.equal(runsAlone('export const alone = true\nexport default async () => {}'), true)
  assert.equal(runsAlone('// export const alone = true\nexport default async () => {}'), false)
})

test('a check that asks for what was promised is not broken by a field added later, and still notices what is missing', async () => {
  const pass = async (actual: string, expected: string) =>
    harness(app, { mode: 'check', runtime: web, source: `export default async t => t.includes(${actual}, ${expected}, 'as promised')` }, ev)
  assert.equal((await pass('[{ a: 1, b: { c: [1, 2], new: null }, more: 1 }]', '[{ a: 1, b: { c: [1, 2] } }]')).pass, true)
  const wrong = await Promise.all([
    pass('{ b: 1 }', '{ a: null }'),
    pass('[1, 2, 3]', '[1, 2]'),
    pass('{ a: { b: "1" } }', '{ a: { b: 1 } }'),
    pass('null', '{ a: 1 }'),
    pass('{ a: {} }', '{ a: [] }'),
  ])
  assert.deepEqual(
    wrong.map((x) => x.pass),
    [false, false, false, false, false],
  )
  assert.match(wrong[0]!.message, /the value\.a is missing/)
  assert.match(wrong[2]!.message, /the value\.a\.b is different/)
})

test('a rule about every input is tried with many made-up cases, the same ones each time, and the first that breaks it is shown', async () => {
  const tried = (holds: string) =>
    harness(
      app,
      {
        mode: 'check',
        runtime: web,
        source: `export default async t => { const seen = []; await t.always('shares add up', (any) => ({ total: any.int(1, 100000), people: any.int(1, 9), names: any.list((x) => x.text(), 5) }), async (v) => { seen.push(v); ${holds} }); t.note(seen.length); t.note(seen.map((x) => x.total + '/' + x.people).join()) }`,
      },
      ev,
    )
  const good =
      'const each = Math.floor(v.total / v.people), rest = v.total - each * v.people; return each * v.people + rest === v.total && rest < v.people',
    [one, two] = await Promise.all([tried(good), tried(good)])
  assert.equal(one.pass, true, one.message)
  assert.equal(one.notes[0], '40')
  assert.equal(one.notes[1], two.notes[1])
  assert.ok(new Set(one.notes[1]!.split(',')).size > 30, 'they differ')
  const lost = await tried("t.equal(Math.floor(v.total / v.people) * v.people, v.total, 'nothing is lost')")
  assert.equal(lost.pass, false)
  assert.equal(lost.failed, 'assertion')
  assert.match(lost.message, /shares add up\ncase \d+: [\s\S]*people[\s\S]*nothing is lost/)
  const broken = await tried("throw new TypeError('my mistake')")
  assert.equal(broken.failed, 'error', 'a mistake in the check is not a fault of the product')
})

test('a check outgrown by a field the contract names since this change allows that field in that place, and nothing else', async () => {
  const source = `const same = (t, a, b) => t.equal(a, b, 'as listed')\nexport default async t => {\n  t.equal('x', 'x', 'first')\n  t.equal([{ id: 1, ['ra' + 'te']: null }], [{ id: 1 }], 'the list'); same(t, { a: { ['ra' + 'te']: 1 } }, { a: {} })\n}`
  const tried = (s: string) => harness(app, { mode: 'check', runtime: web, source: s }, ev),
    r = await tried(source),
    was = 'A list has `id`.',
    now = 'A list has `id` and `rate`.'
  assert.deepEqual(r.more, { fields: ['rate'], line: 4, column: 5 })
  assert.ok(r.ms! > 0)
  const once = outgrown(source, r, was, now)!
  assert.match(once, /t\.includes\(\[\{ id: 1, /)
  assert.match(once, /t\.equal\('x'/)
  const second = await tried(once),
    twice = outgrown(once, second, was, now)!
  assert.equal(second.more!.line, 1)
  assert.equal((await tried(twice)).pass, true)
  assert.equal(outgrown(source, r, was, was), null, 'nobody promised the field: it may be a leak')
  assert.equal(outgrown(source, r, now, now), null, 'it was promised before, so the check left it out on purpose')
  assert.equal(outgrown(`${source}\n// rate`, r, was, now), null, 'the check knows the field')
  assert.equal(outgrown(source, { more: { fields: ['rate'], line: 99, column: -3 } }, was, now), null)
  const text = "export default async t => t.equal(JSON.stringify([{ id: 1, ['ra' + 'te']: 2 }]), JSON.stringify([{ id: 1 }]), 'as text')"
  assert.equal((await tried(outgrown(text, await tried(text), was, now)!)).pass, true, 'JSON compared as text')
  const other = await tried("export default async t => t.equal({ id: 2, rate: 1 }, { id: 1 }, 'the item')")
  assert.equal(other.pass, false)
  assert.equal(other.more, undefined, 'something expected is wrong as well')
})

test('somebody can walk through a page by the words on it, and hears plainly when something is not there or cannot be used', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'walk-'))
  writeFileSync(
    join(dir, 'prototype.html'),
    `<!doctype html><title>x</title><label>Name <input id=n></label><button onclick="out.textContent='Hello '+n.value; more.hidden=false">Greet</button><button disabled>Send</button><button aria-label="Close"></button><div id=more hidden><button>Greet</button></div><p id=out></p><div style="height:3000px"></div><a href="#x">Help</a><button style="display:none">Secret</button>`,
  )
  const walk = (acts: { do: string; on: string; text?: string }[]) =>
    harness(dir, { mode: 'walk', runtime: web, file: 'prototype.html', width: 390, acts }, ev)
  try {
    const [first, then, lost, off, keys] = await Promise.all([
      walk([]),
      walk([
        { do: 'type', on: 'Name', text: 'Ada' },
        { do: 'press', on: 'Greet' },
      ]),
      walk([
        { do: 'press', on: 'Greet' },
        { do: 'press', on: 'Secret' },
      ]),
      walk([{ do: 'press', on: 'Send' }]),
      walk([
        { do: 'key', on: 'Tab' },
        { do: 'key', on: 'Tab' },
      ]),
    ])
    assert.deepEqual(
      first.data.seen.map((x: any) => x.name),
      ['Name', 'Greet', 'Send', 'Close', 'Help'],
    )
    assert.equal(first.data.seen[4].away, 'below')
    assert.equal(first.data.seen[2].off, true)
    assert.ok(first.screenshot)
    assert.deepEqual(then.data.seen.map((x: any) => [x.name, x.value]).slice(0, 4), [
      ['Name', 'Ada'],
      ['Greet', ''],
      ['Send', ''],
      ['Close', ''],
    ])
    assert.ok(then.data.seen.some((x: any) => x.name === 'Greet (2)'))
    assert.equal(then.data.stuck, undefined)
    assert.deepEqual(lost.data.stuck, { step: 1, why: 'There is nothing called "Secret" on the screen' })
    assert.match(off.data.stuck.why, /cannot be used/)
    assert.equal(keys.data.seen.find((x: any) => x.here).name, 'Greet')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
