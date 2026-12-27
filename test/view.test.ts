import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Viewer } from '../src/ops/view.ts'

test('the control centre can show a product that forbids frames, and only pages are added to', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'view-')),
    sock = join(dir, 's'),
    bytes = Buffer.from([0, 255, 128, 60]),
    deny = { 'content-security-policy': "default-src 'none'; frame-ancestors 'none'", 'x-frame-options': 'DENY' }
  const product = http.createServer((q, s) => {
    if (q.url === '/bin') s.writeHead(200, { ...deny, 'content-type': 'image/png', 'content-length': 4 }).end(bytes)
    else if (q.url === '/echo') {
      let b = ''
      q.on('data', (x) => (b += x)).on('end', () =>
        s.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ b, host: q.headers.host, origin: q.headers.origin })),
      )
    } else if (q.url === '/away') s.writeHead(303, { location: '/' }).end()
    else s.writeHead(200, { ...deny, 'content-type': 'text/html; charset=utf-8', 'content-length': 9, etag: 'x' }).end('<p>hi</p>')
  })
  product.on('upgrade', (_, c) => {
    c.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
    c.on('data', (x) => c.end(x))
    c.on('error', () => {})
  })
  await new Promise<void>((ok) => product.listen(sock, ok))
  const v = new Viewer(sock, ['http://127.0.0.1:4600'])
  await v.listen(4960, 4999)
  const at = `http://127.0.0.1:${v.port}`
  try {
    const page = await fetch(at + '/', { headers: { accept: 'text/html' } })
    assert.equal(await page.text(), '<p>hi</p><script src="/__factory/point.js"></script>')
    assert.equal(page.headers.get('content-security-policy'), 'frame-ancestors http://127.0.0.1:4600')
    assert.equal(page.headers.get('x-frame-options'), null)
    assert.match(await (await fetch(at + '/__factory/point.js')).text(), /pointed/)
    assert.deepEqual(Buffer.from(await (await fetch(at + '/bin')).arrayBuffer()), bytes)
    const r = await fetch(at + '/echo', { method: 'POST', body: 'x=1', headers: { origin: at } })
    assert.equal(r.status, 201)
    assert.deepEqual(await r.json(), { b: 'x=1', host: `127.0.0.1:${v.port}`, origin: at })
    assert.equal((await fetch(at + '/away', { redirect: 'manual' })).headers.get('location'), '/')
    const foreign = await new Promise<number>((ok) =>
      http.get({ port: v.port, host: '127.0.0.1', headers: { host: 'evil.example' } }, (s) => {
        s.resume()
        ok(s.statusCode!)
      }),
    )
    assert.equal(foreign, 403)
    const said = await new Promise<string>((ok) => {
      let b = '',
        sent = false
      const c = net.connect(v.port, '127.0.0.1', () =>
        c.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${v.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`),
      )
      c.on('data', (x) => {
        b += x
        if (!sent && b.includes('\r\n\r\n')) {
          sent = true
          c.write('ping')
        }
      }).on('close', () => ok(b))
    })
    assert.match(said, /101 [\s\S]*ping$/)
    product.close()
    product.closeAllConnections()
    assert.equal((await fetch(at + '/')).status, 502)
  } finally {
    v.close()
    product.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
