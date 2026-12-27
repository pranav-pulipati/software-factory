import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createApp } from '../src/app.ts'
import { createServer, ownerToken } from '../src/server/server.ts'
import { told } from '../src/follow.ts'
import { inherited } from '../src/factory/gates.ts'
import { Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'

const CLI = join(import.meta.dirname, '../src/cli.ts'),
  PORT = 4641

test(
  'from a terminal and from another agent: the first request takes the repository in, both follow the work and get its branch',
  {
    timeout: 90000,
  },
  async () => {
    mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
    const top = mkdtempSync(join(homedir(), '.cache/factory-test/term-')),
      home = join(top, 'factory'),
      src = join(top, 'text-helpers')
    const git = (...a: string[]) =>
      execFileSync('git', ['-C', src, '-c', 'user.name=me', '-c', 'user.email=me@localhost', ...a], { encoding: 'utf8' }).trim()
    mkdirSync(join(src, 'deep/er'), { recursive: true })
    git('init', '-q', '-b', 'develop')
    for (const [f, c] of Object.entries(EXISTING)) put(src, f, c)
    git('add', '-A')
    git('commit', '-qm', 'one')
    const app = await createApp(home, [new Dev()]),
      web = createServer(app, ownerToken(home), PORT)
    app.factory.recheckAfter = 0
    app.factory.faults = 0
    app.engine.recover()
    await new Promise<void>((ok) => web.server.listen(PORT, '127.0.0.1', ok))
    const env = { ...process.env, FACTORY_HOME: home, FACTORY_PORT: String(PORT) }
    const run = (...a: string[]) =>
      new Promise<{ code: number | null; out: string }>((ok) => {
        const c = spawn(process.execPath, [CLI, ...a], { cwd: join(src, 'deep/er'), env, stdio: ['ignore', 'pipe', 'pipe'] })
        let out = ''
        c.stdout.on('data', (b) => (out += b))
        c.stderr.on('data', (b) => (out += b))
        c.on('close', (code) => ok({ code, out }))
      })
    let client: ReturnType<typeof spawn> | undefined
    try {
      // Another agent may not take a repository in by itself: that is the owner's to decide.
      client = spawn(process.execPath, [CLI, 'mcp'], { cwd: src, env, stdio: ['pipe', 'pipe', 'inherit'] })
      const waiting = new Map<number, (x: any) => void>()
      createInterface({ input: client.stdout! }).on('line', (l) => {
        const m = JSON.parse(l)
        waiting.get(m.id)?.(m)
      })
      let n = 0
      const ask = (method: string, params: object = {}) =>
        new Promise<any>((ok) => {
          waiting.set(++n, ok)
          client!.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n')
        })
      const call = async (name: string, args: object = {}) => (await ask('tools/call', { name, arguments: args })).result
      assert.equal(
        (await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })).result
          .serverInfo.name,
        'factory',
      )
      const names = (await ask('tools/list')).result.tools.map((t: any) => t.name)
      assert.deepEqual(names, ['start', 'wait', 'tell', 'status'], 'nothing that approves, merges or releases')
      assert.match((await call('start', { request: 'Add shout' + SPELLED })).content[0].text, /does not know this repository/)
      assert.equal(app.store.projects().length, 0)

      const first = await run('do', 'Add shout' + SPELLED)
      assert.equal(first.code, 0, first.out)
      assert.match(first.out, /reads it once/)
      assert.match(first.out, /engineer {2}starts \(\w+@\w+\)/)
      assert.match(first.out, /Branch +factory\/add-shout\n/)
      assert.match(first.out, /git diff develop\.\.\.factory\/add-shout/)
      assert.match(first.out, /New requirements met: 1 of 1/)
      assert.match(git('show', 'factory/add-shout:index.mjs'), /shout/)

      put(src, 'draft.txt', 'not committed')
      await run('status')
      const begun = (await call('start', { request: 'Add shout again' + SPELLED })).content[0].text,
        work = /Started: (\S+)/.exec(begun)![1]!
      let said = ''
      for (let i = 0; i < 20 && !/Branch|could not/.test(said); i++) said = (await call('wait', { work, seconds: 20 })).content[0].text
      assert.match(said, /Branch|could not|waits for the owner/)
      assert.equal((await call('tell', { work, message: 'hello' })).isError, true, 'nobody is left to hear it')
      assert.equal((await call('wait', { work: 'no such' })).isError, true)
    } finally {
      client?.kill()
      web.close()
      await app.close()
      rmSync(top, { recursive: true, force: true })
    }
  },
)
test('what an agent says cannot give orders to a terminal', () => {
  const at = {
    seq: 1,
    project: 'p',
    ts: 0,
    actor: 'x',
    run: 'r',
    type: 'agent.activity',
    data: { role: 'builder', text: 'a\u001b]0;own\u0007\u009b31mb\nc' },
  }
  assert.equal(told(at), 'engineer  a ]0;own 31mb c')
})
test('old weaknesses of packages are one thing to look at', () => {
  const x = inherited([
    { name: 'a', severity: 'low' },
    { name: 'b', severity: 'high' },
    { name: 'b', severity: 'critical' },
  ])
  assert.equal(x.severity, 'medium')
  assert.match(x.detail, /^3 known weaknesses in 2 packages, 2 of them rated high or critical\..*Update these first: b\.$/)
})
