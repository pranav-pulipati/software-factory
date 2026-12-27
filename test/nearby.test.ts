import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { welcomes } from '../src/ops/nearby.ts'
import { Front } from '../src/ops/operations.ts'
import { qr } from '../ui/src/qr.ts'

const get = (host: string, port: number) =>
  new Promise<string>((ok) => {
    const r = http.get({ host, port, path: '/', timeout: 2000 }, (a) => {
      let t = ''
      a.on('data', (x) => {
        t += x
      })
      a.on('end', () => ok(t))
    })
    r.on('error', () => ok('closed'))
    r.on('timeout', () => r.destroy())
  })

test('a product is opened at one address, and closing it shows out whoever is still connected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'near-')),
    socket = join(dir, 's'),
    app = http.createServer((q, a) => {
      if (q.url === '/slow') return void a.write('first')
      a.writeHead(q.headers.host === 'refused' ? 403 : 200).end('hello')
    })
  await new Promise<void>((ok) => app.listen(socket, ok))
  const port = 40000 + (process.pid % 20000),
    front = new Front(port, socket, 500)
  try {
    await front.listen()
    assert.equal(await get('127.0.0.1', port), 'hello')
    assert.equal(await get('127.0.0.2', port), 'closed', 'it is this machine only until the owner says otherwise')
    await front.open('127.0.0.2')
    assert.equal(await get('127.0.0.2', port), 'hello')
    assert.equal(await get('127.0.0.3', port), 'closed', 'never every address')
    const guest = http.get({ host: '127.0.0.2', port, path: '/slow' }),
      left = new Promise<void>((ok) =>
        guest.on('response', (a) => {
          a.once('data', () => void front.open(''))
          a.on('error', () => ok())
          a.on('close', () => ok())
        }),
      )
    await left
    assert.equal(await get('127.0.0.2', port), 'closed')
    assert.equal(await get('127.0.0.1', port), 'hello', 'the owner goes on')
    assert.equal(await welcomes(socket, '192.168.0.2:1'), true)
    assert.equal(await welcomes(socket, 'refused'), false)
  } finally {
    front.close()
    app.closeAllConnections()
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

/** The drawing was read back by an independent decoder (jsQR 1.4.0), along with 244 others, before it was fixed here. */
test('the code for an address is the one that was read back', () => {
  assert.equal(
    qr('http://192.168.0.57:4703')
      .map((r) => parseInt(r.map(Number).join(''), 2).toString(36))
      .join('.'),
    'jun3z.a5ow1.ejmfx.ej5gd.ejqe5.a6w5d.jvfy7.7pc.brag0.b1a3l.8234j.ei63k.e9baj.1o98t.cz95x.783je.ginlo.1jj1.ju8ur.a7g2m.eiodu.ek784.eiyt9.a6ih4.jveg3',
  )
  assert.throws(() => qr('x'.repeat(43)), /Too long/)
})
