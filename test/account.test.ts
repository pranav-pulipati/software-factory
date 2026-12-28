import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Vault } from '../src/ops/vault.ts'
import { createApp } from '../src/app.ts'
import { account, setKey } from '../src/server/account.ts'

const KEY = 'sk-ant-api03-0123456789abcdefWXYZ'
const room = () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  return mkdtempSync(join(homedir(), '.cache/factory-test/account-'))
}

test('values lie encrypted where the system can, and a plain file from before is taken over once', () => {
  const dir = room(),
    v = new Vault(),
    f = join(dir, 'p/secrets.json')
  try {
    assert.deepEqual(v.read(f), {})
    mkdirSync(join(dir, 'p'))
    writeFileSync(f, JSON.stringify({ PAY: 'very-secret' }))
    assert.deepEqual(v.read(f), { PAY: 'very-secret' })
    if (v.sealed) {
      assert.equal(existsSync(f), false)
      assert.equal(readFileSync(`${f}.sealed`, 'latin1').includes('very-secret'), false)
    }
    assert.deepEqual(new Vault().read(f), { PAY: 'very-secret' }, 'after a restart too')
    v.write(f, {})
    assert.equal(existsSync(f) || existsSync(`${f}.sealed`), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a key is tried before it is kept, is used from then on, and is never told again', async () => {
  const dir = room(),
    before = { url: process.env.ANTHROPIC_BASE_URL, key: process.env.ANTHROPIC_API_KEY }
  let asked = ''
  const maker = http.createServer((q, s) => {
    asked = `${q.method} ${q.url} ${q.headers['x-api-key']}`
    s.writeHead(q.headers['x-api-key'] === KEY ? 200 : 401).end('{}')
  })
  await new Promise<void>((ok) => maker.listen(0, '127.0.0.1', ok))
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(maker.address() as AddressInfo).port}`
  delete process.env.ANTHROPIC_API_KEY
  const app = await createApp(join(dir, 'home'))
  try {
    const at = () => account(app, app.ops.vault)
    assert.equal(at().pays, 'plan')
    await assert.rejects(setKey(app, app.ops.vault, 'short'), /does not look like/)
    await assert.rejects(setKey(app, app.ops.vault, KEY.replace('WXYZ', 'abcd')), /does not accept/)
    assert.equal(at().pays, 'plan', 'what was refused is not kept')
    const now = await setKey(app, app.ops.vault, KEY)
    assert.equal(asked, `GET /v1/models?limit=1 ${KEY}`)
    assert.deepEqual([now.pays, now.ends, now.from], ['key', 'WXYZ', 'here'])
    assert.equal(JSON.stringify(now).includes(KEY), false)
    assert.equal(JSON.stringify(app.store.all('SELECT * FROM events')).includes(KEY), false)
    maker.close()
    maker.closeAllConnections()
    await assert.rejects(setKey(app, app.ops.vault, KEY), /no connection/)
    assert.equal(at().ends, 'WXYZ')
    assert.equal((await setKey(app, app.ops.vault, '')).pays, 'plan')
  } finally {
    await app.close()
    maker.close()
    for (const [k, v] of [
      ['ANTHROPIC_BASE_URL', before.url],
      ['ANTHROPIC_API_KEY', before.key],
    ] as const)
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    rmSync(dir, { recursive: true, force: true })
  }
})
