import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { connect, connections, messenger } from '../src/server/connections.ts'

mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const dir = mkdtempSync(join(homedir(), '.cache/factory-test/connections-')),
  KEY = 'lin_api_0123456789abcdefWXYZ',
  got: { url: string; key?: string; body: any }[] = []
let issues: object[] = [],
  down = false
/** Linear and a place for messages, as far as this needs them. */
const there = http.createServer((q, s) => {
  let t = ''
  q.on('data', (x) => (t += x))
  q.on('end', () => {
    const body = JSON.parse(t),
      say = (code: number, x: object) => s.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(x))
    got.push({ url: q.url!, body })
    if (down) return say(500, {})
    if (q.url !== '/graphql') return say(200, {})
    if (q.headers.authorization !== KEY) return say(400, { errors: [{ message: 'Authentication required, not authenticated' }] })
    say(200, {
      data: /viewer/.test(body.query)
        ? { viewer: { id: 'me' } }
        : /commentCreate/.test(body.query)
          ? { commentCreate: { success: true } }
          : { issues: { nodes: issues } },
    })
  })
})
await new Promise<void>((ok) => there.listen(0, '127.0.0.1', ok))
const at = `http://127.0.0.1:${(there.address() as AddressInfo).port}`
process.env.LINEAR_API_URL = `${at}/graphql`
after(() => {
  there.close()
  delete process.env.LINEAR_API_URL
  rmSync(dir, { recursive: true, force: true })
})

test('issues in Linear with the label become work once, and hear how it ended', async () => {
  const app = await createApp(join(dir, 'one'), []),
    { store: s, factory: f } = app,
    v = app.ops.vault
  try {
    const p = s.createProject('Hearth', '').id,
      other = s.createProject('Bench', '').id
    for (const x of [p, other]) s.putNode(x, { id: 'blueprint', kind: 'brief', title: 'b', status: 'approved', data: {} })
    assert.throws(() => f.linear.connect(p, {}), /under Account first/)
    await assert.rejects(connect(app, v, { linear: 'short' }), /does not look like/)
    await assert.rejects(connect(app, v, { linear: KEY.replace('WXYZ', 'abcd') }), /does not accept/)
    assert.equal(connections(app, v).linear, null, 'what was refused is not kept')
    assert.deepEqual(await connect(app, v, { linear: KEY }), { linear: 'WXYZ', messages: null })
    f.linear.connect(p, { answer: true })
    assert.throws(() => f.linear.connect(other, { label: 'PTAH' }), /Hearth takes the label/)
    issues = [
      { id: 'b', identifier: 'HOM-2', title: 'Export as CSV', description: null, url: 'https://linear.app/x/HOM-2', creator: null },
      {
        id: 'a',
        identifier: 'HOM-1',
        title: 'Dark version',
        description: 'As on the phone',
        url: 'https://linear.app/x/HOM-1',
        creator: { name: 'Ada' },
      },
    ]
    const begun: string[] = []
    f.linear.begin = (project, request, about) => {
      begun.push(request)
      s.putNode(project, { id: `change-${begun.length}`, kind: 'change', title: request, status: 'requested', data: { request, ...about } })
    }
    await f.linear.look()
    await f.linear.look()
    assert.deepEqual(begun, ['Dark version\n\nAs on the phone', 'Export as CSV'], 'the older one first, and each once')
    const comments = () =>
      got.filter((x) => /commentCreate/.test(x.body.query ?? '')).map((x) => [x.body.variables.id, x.body.variables.body])
    assert.deepEqual(comments(), [])
    s.setStatus(p, 'change-1', 'released')
    await f.linear.look()
    await f.linear.look()
    assert.deepEqual(comments(), [['a', 'This is built, tried and released in Hearth.']])
    down = true
    await f.linear.look()
    assert.match(f.linear.state(p).problem!, /answered 500/)
    down = false
    await f.linear.look()
    assert.equal(f.linear.state(p).problem, null)
    assert.equal(JSON.stringify(s.all('SELECT * FROM events')).includes(KEY), false)
    const seen = got.length
    await connect(app, v, { linear: '' })
    await f.linear.look()
    assert.equal(got.length, seen, 'without a key nothing is asked')
  } finally {
    await app.close()
  }
})

test('messages go where the owner says, tried first, and the address is as secret as a password', async () => {
  const app = await createApp(join(dir, 'two'), []),
    v = app.ops.vault,
    to = `${at}/T0/secret-part`,
    wait = () => new Promise((ok) => setTimeout(ok, 100))
  try {
    for (const bad of ['http://example.com/x', 'file:///etc/passwd', 'nonsense'])
      await assert.rejects(connect(app, v, { messages: bad }), /begins with https/)
    down = true
    await assert.rejects(connect(app, v, { messages: to }), /answered 500/)
    down = false
    assert.equal(connections(app, v).messages, null)
    const now = await connect(app, v, { messages: to })
    assert.equal(now.messages, '127.0.0.1')
    assert.equal(JSON.stringify(now).includes('secret-part'), false)
    messenger(app, v)('Hearth is live', 'Dark version', [])
    await wait()
    assert.deepEqual(got.at(-1)!.body, { title: 'Hearth is live', text: 'Dark version' })
    if (v.sealed)
      for (const f of readdirSync(join(dir, 'two')).filter((x) => x.startsWith('keys')))
        assert.equal(readFileSync(join(dir, 'two', f), 'latin1').includes('secret-part'), false)
    await connect(app, v, { messages: '' })
    const seen = got.length
    messenger(app, v)('x', 'y', [])
    await wait()
    assert.equal(got.length, seen)
  } finally {
    await app.close()
  }
})
