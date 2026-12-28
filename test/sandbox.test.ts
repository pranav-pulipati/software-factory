import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import { exec, sh, BROWSER } from '../src/sandbox/sandbox.ts'

mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const dir = mkdtempSync(join(homedir(), '.cache/factory-test/sb-'))
const ws = join(dir, 'ws')
mkdirSync(join(ws, '.git'), { recursive: true })
writeFileSync(join(ws, 'a.txt'), 'original')
after(() => rmSync(dir, { recursive: true, force: true }))

test('the home directory, credentials and host environment do not exist inside', async () => {
  process.env.CANARY_SECRET = 'leak-me'
  const r = await sh(
    { workspace: ws, mode: 'write' },
    `ls ${homedir()} /root /var 2>&1; ls -A ~; env; cat /etc/passwd /etc/shadow; ls /run`,
  )
  assert.doesNotMatch(r.output, /leak-me|\.ssh|\.claude|ANTHROPIC/)
  assert.doesNotMatch(r.output, new RegExp(`${userInfo().username}.*Projects`))
  assert.match(r.output, /No such file/)
})
test('a command reaches the shell exactly as it was written', async () => {
  const r = await sh({ workspace: dir, mode: 'scratch' }, 'X=1; echo "${X} $((1+1))"; cat <<\'E\'\n`a ${b} $c` $$ %h ${d:-e}\nE')
  assert.equal(r.output, '1 2\n`a ${b} $c` $$ %h ${d:-e}\n')
})
test('there is no network, including the host loopback', async () => {
  const srv = http.createServer((_, res) => res.end('host')).listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const port = (srv.address() as any).port
  const r = await sh(
    { workspace: ws, mode: 'write' },
    `curl -sS -m 3 http://127.0.0.1:${port}; curl -sS -m 3 https://registry.npmjs.org/; curl -sS -m 3 http://1.1.1.1`,
  )
  srv.close()
  assert.notEqual(r.code, 0)
  assert.doesNotMatch(r.output, /^host/m)
})
test('the sandbox knows itself by name, and nothing of the host by name', async () => {
  writeFileSync(
    join(ws, 'names.cjs'),
    `const d = require('dns'), n = require('net')
console.log('user', require('os').userInfo().username)
d.lookup('localhost', (e, a) => { console.log('name', e ? e.code : a)
  const s = n.createServer((c) => c.end('hello')).listen(0, 'localhost', () => n.connect(s.address().port, 'localhost').on('data', (x) => { console.log('said', String(x)); s.close() })) })\n`,
  )
  const r = await sh({ workspace: ws, mode: 'write' }, 'node names.cjs && cat /etc/hosts /etc/passwd', { timeoutMs: 20000 })
  assert.equal(r.code, 0, r.output)
  assert.match(r.output, /name (127\.0\.0\.1|::1)/)
  assert.match(r.output, /said hello/)
  if (process.getuid?.() === 1000) assert.match(r.output, /user dev/)
  assert.ok(!r.output.includes(userInfo().username) && !r.output.includes(hostname()), 'nothing of the host shows')
})
test('a repository that names another pnpm does not make the sandbox wait for it', async () => {
  const at = join(ws, 'pinned')
  mkdirSync(at, { recursive: true })
  writeFileSync(
    join(at, 'package.json'),
    '{"name":"x","packageManager":"pnpm@9.1.2","scripts":{"hi":"echo hello"},"devDependencies":{"left-pad":"1.3.0"}}',
  )
  mkdirSync(join(at, 'node_modules/kept'), { recursive: true })
  const r = await sh({ workspace: at, mode: 'write' }, 'command -v pnpm > /dev/null || { echo no pnpm here; exit 0; }; pnpm run hi', {
    timeoutMs: 15000,
  })
  assert.equal(r.code, 0, r.output)
  assert.match(r.output, /hello|no pnpm here/)
  assert.ok(existsSync(join(at, 'node_modules/kept')), 'what is installed stays')
})
test('registry access goes through the allowlist only', async () => {
  const r = await sh(
    { workspace: ws, mode: 'write', registries: true },
    `curl -s -m 15 -o /dev/null -w '%{http_code} ' https://registry.npmjs.org/left-pad; curl -s -m 5 -o /dev/null -w '%{http_connect} ' https://example.com; curl -s -m 5 -x http://127.0.0.1:3128 http://registry.npmjs.org -o /dev/null -w '%{http_code}'; curl -s -m 3 --noproxy '*' https://1.1.1.1 || echo ' direct-blocked'`,
  )
  assert.match(r.output, /^200 403 403 direct-blocked/)
  assert.match(r.output, /blocked example\.com/)
})
test('write, scratch and read modes behave as named, and git metadata is read-only', async () => {
  await sh({ workspace: ws, mode: 'scratch' }, 'echo changed > a.txt; echo n > new.txt')
  assert.equal(readFileSync(join(ws, 'a.txt'), 'utf8'), 'original')
  assert.equal(existsSync(join(ws, 'new.txt')), false)
  assert.notEqual((await sh({ workspace: ws, mode: 'read' }, 'echo x > a.txt')).code, 0)
  await sh({ workspace: ws, mode: 'write' }, 'echo changed > a.txt; echo "[core]" > .git/config; rm -rf .git; mv .git g')
  assert.equal(readFileSync(join(ws, 'a.txt'), 'utf8'), 'changed\n')
  assert.equal(existsSync(join(ws, '.git/config')), false)
  assert.ok(existsSync(join(ws, '.git')))
})
test('timeouts and cancellation kill every descendant', async () => {
  const mark = `sleep 98${process.pid}`
  const r = await sh({ workspace: ws, mode: 'write' }, `setsid ${mark} & ${mark}`, { timeoutMs: 700 })
  assert.equal(r.timedOut, true)
  const ac = new AbortController()
  const p = sh({ workspace: ws, mode: 'write' }, mark, { signal: ac.signal })
  setTimeout(() => ac.abort(new Error('stop')), 400)
  await assert.rejects(p, /stop/)
  await new Promise((f) => setTimeout(f, 200))
  const { execFileSync } = await import('node:child_process')
  assert.throws(() => execFileSync('pgrep', ['-f', mark]), 'nothing is left running')
})
test('a command that waits for nothing is given up, and one that works in silence is not', async () => {
  const o = { workspace: ws, mode: 'write' as const }
  const [hangs, works, waits] = await Promise.all([
    sh(o, `echo first; node -e "require('net').createServer().listen(0)"`, { idleMs: 3000, timeoutMs: 40_000 }),
    sh(o, `node -e "const end = Date.now() + 6000; while (Date.now() < end); console.log('done')"`, { idleMs: 3000 }),
    sh(o, 'sleep 1.5; echo a; sleep 1.5; echo b; sleep 1.5; echo c', { idleMs: 3000 }),
  ])
  assert.equal(hangs.timedOut, true)
  assert.match(hangs.output, /^first\n[\s\S]*for 3 seconds it printed nothing and did nothing/)
  assert.ok(hangs.ms < 12_000, `given up after ${hangs.ms} ms`)
  assert.deepEqual([works.code, works.output.trim()], [0, 'done'])
  assert.deepEqual([waits.code, waits.output], [0, 'a\nb\nc\n'])
})
test('memory is limited', async () => {
  const r = await exec({ workspace: ws, mode: 'write', memoryMb: 150 }, ['node', '-e', 'const a=[];for(;;)a.push(Buffer.alloc(1e7,1))'], {
    timeoutMs: 20000,
  })
  assert.notEqual(r.code, 0)
  assert.equal(r.timedOut, false)
})
test('a browser works inside without network', { skip: !existsSync(BROWSER) }, async () => {
  writeFileSync(
    join(ws, 'b.mjs'),
    `import {createRequire} from 'node:module';const {chromium}=createRequire('/opt/factory/')('playwright-core');
const b=await chromium.launch({executablePath:'${BROWSER}',args:['--no-sandbox','--disable-gpu']});const p=await b.newPage();await p.setContent('<h1>hi</h1>');console.log('H1='+await p.textContent('h1'));await b.close()`,
  )
  const r = await exec({ workspace: ws, mode: 'scratch', browser: true }, ['node', 'b.mjs'])
  assert.match(r.output, /H1=hi/)
})
