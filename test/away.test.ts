import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/kernel/store.ts'
import { keepAwake, plugged } from '../src/server/awake.ts'
import { tunnelTo } from '../src/ops/tunnel.ts'

test('the computer is kept awake only while agents work, if its owner wants that and it is plugged in', async () => {
  const s = new Store(':memory:'),
    p = s.createProject('P', '').id
  let held = 0,
    power = true
  const stop = keepAwake(
      s,
      10,
      () => {
        held++
        return () => {
          held--
        }
      },
      () => power,
    ),
    wait = () => new Promise((ok) => setTimeout(ok, 40))
  const id = s.startSession({ project: p, run: 'r', step: 's', role: 'builder', model: 'm' })
  await wait()
  assert.equal(held, 0, 'nobody asked for it')
  s.setSetting('awake', true)
  await wait()
  assert.equal(held, 1)
  power = false
  await wait()
  assert.equal(held, 0)
  power = true
  await wait()
  s.endSession(id, { ok: true, inputTokens: 0, outputTokens: 0, costUsd: 0, summary: '' })
  await wait()
  assert.equal(held, 0)
  stop()
})
test('a battery alone does not count as plugged in, and a computer without either does', () => {
  const at = mkdtempSync(join(tmpdir(), 'power-')),
    say = (n: string, f: Record<string, string>) => {
      mkdirSync(join(at, n), { recursive: true })
      for (const [k, v] of Object.entries(f)) writeFileSync(join(at, n, k), v + '\n')
    }
  try {
    assert.equal(plugged(at), true)
    say('BAT0', { type: 'Battery' })
    say('AC', { type: 'Mains', online: '0' })
    assert.equal(plugged(at), false)
    say('usb', { type: 'USB', online: '1' })
    assert.equal(plugged(at), true)
  } finally {
    rmSync(at, { recursive: true })
  }
})
test("the Ptah of a server is reached through the owner's ssh, and nothing is guessed when it is not there", async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const bin = mkdtempSync(join(homedir(), '.cache/factory-test/ssh-')),
    before = process.env.PATH,
    TOKEN = 'a'.repeat(43)
  const there = http.createServer((q, s) => s.writeHead(q.headers.authorization === `Bearer ${TOKEN}` ? 200 : 401).end('{"projects":[]}'))
  await new Promise<void>((ok) => there.listen(0, '127.0.0.1', ok))
  const far = (there.address() as AddressInfo).port
  // ssh as far as this needs it: it reads a file, and passes ports on to the "server".
  writeFileSync(
    join(bin, 'ssh'),
    `#!${process.execPath}
const net = require('net'), a = process.argv.slice(2)
if (!a.includes('BatchMode=yes') || a[a.indexOf('--') + 1] !== 'me@server') { process.stderr.write('Permission denied (publickey).'); process.exit(255) }
if (a.includes('cat')) { process.stdout.write('${TOKEN}\\n'); process.exit(0) }
for (const [i, x] of a.entries()) if (x === '-L') net.createServer((c) => { c.on('error', () => {}); const t = net.connect(${far}, '127.0.0.1'); t.on('error', () => {}); c.pipe(t).pipe(c) }).listen(Number(a[i + 1].split(':')[1]), '127.0.0.1')
`,
  )
  chmodSync(join(bin, 'ssh'), 0o755)
  process.env.PATH = `${bin}:${before}`
  try {
    await assert.rejects(
      tunnelTo('-oProxyCommand=x', 4699, async () => []),
      /as you would to ssh/,
    )
    await assert.rejects(
      tunnelTo('me@other', 4699, async () => []),
      /could not reach me@other: Permission denied/,
    )
    await assert.rejects(
      tunnelTo('me@server', far, async () => []),
      /taken here[\s\S]*ptah open me@server/,
    )
    const asked: string[] = [],
      t = await tunnelTo('me@server', 4699, async (token) => {
        asked.push(token)
        return [4698]
      })
    assert.deepEqual(asked, [TOKEN])
    let ok = false
    for (let n = 0; n < 40 && !ok; n++) {
      ok = await fetch('http://127.0.0.1:4698/', { headers: { authorization: `Bearer ${TOKEN}` } }).then(
        (r) => r.ok,
        () => false,
      )
      await new Promise((r) => setTimeout(r, 50))
    }
    assert.ok(ok, 'its products come along')
    t.close()
    await t.over
  } finally {
    process.env.PATH = before
    there.close()
    there.closeAllConnections()
    rmSync(bin, { recursive: true })
  }
})
