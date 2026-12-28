import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { createServer } from '../src/server/server.ts'
import { allowed } from '../src/server/people.ts'

test('every route is closed to other people unless their right names it', () => {
  const routes = [
    ...readFileSync(join(import.meta.dirname, '../src/server/server.ts'), 'utf8').matchAll(/\bon\(\s*'([A-Z]+)',\s*'([^']+)'/g),
  ].map(([, m, p]) => [m!, `/api${p!.replace(/:\w+/g, 'x')}`] as const)
  assert.ok(routes.length > 90)
  const may = (who: 'look' | 'ask' | 'decide') =>
    routes.filter(([m, p]) => m !== 'GET' && allowed(who, m, p)).map(([m, p]) => `${m} ${p.replace('/api/projects/x', '')}`)
  assert.deepEqual(may('look'), [])
  assert.deepEqual(may('ask').sort(), [
    'POST /changes',
    'POST /changes/x/prove',
    'POST /changes/x/talk',
    'POST /design/ask',
    'POST /sessions/x/message',
    'POST /strength',
    'POST /trace',
    'POST /verify',
  ])
  assert.deepEqual(
    may('decide')
      .filter((x) => !may('ask').includes(x))
      .sort(),
    [
      'DELETE /trial',
      'POST /answers',
      'POST /api/runs/x/cancel',
      'POST /api/runs/x/retry',
      'POST /approve',
      'POST /changes/x/take-back',
      'POST /design/edit',
      'POST /design/restore',
      'POST /design/try',
      'POST /release',
      'POST /releases/x/rollback',
      'POST /request',
      'POST /settle',
      'POST /trial',
      'POST /try',
      'PUT /assign',
    ],
  )
  for (const p of ['account', 'connections', 'people', 'ready', 'terminals/x/output'])
    for (const who of ['look', 'ask', 'decide'] as const) assert.equal(allowed(who, 'GET', `/api/${p}`), false, p)
})

test('somebody who is invited has a key of their own, is named for what they do, is seen, and is gone at once', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const dir = mkdtempSync(join(homedir(), '.cache/factory-test/people-')),
    app = await createApp(join(dir, 'home'), []),
    port = 4790 + Math.floor(Math.random() * 100),
    web = createServer(app, 'owner-key', port),
    s = app.store
  await new Promise<void>((ok) => web.server.listen(port, '127.0.0.1', ok))
  assert.equal((web.server.address() as AddressInfo).port, port)
  const call = async (key: string, method: string, path: string, body?: object) => {
    const r = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    return { status: r.status, ...(r.headers.get('content-type')?.includes('ndjson') ? {} : { body: (await r.json()) as any }) }
  }
  try {
    const p = s.createProject('Hearth', '').id
    s.putNode(p, {
      id: 'blueprint',
      kind: 'decision',
      title: 'b',
      status: 'current',
      data: { name: 'Hearth', capabilities: [], runtime: { surface: 'web' } },
    })
    s.putNode(p, {
      id: 'q1',
      kind: 'question',
      title: 'Which day?',
      status: 'open',
      data: { question: 'Which day?', why: '', options: ['Monday', 'Sunday'], recommended: 'Monday' },
    })
    app.engine.define('ask', async (c) => {
      await c.wait('answers:1')
    })
    app.engine.start(p, 'ask')
    await new Promise((ok) => setTimeout(ok, 50))
    const invite = async (name: string, may: string) => (await call('owner-key', 'POST', '/people', { name, may })).body
    assert.match((await invite('Ada', 'everything')).error, /look, ask or decide/)
    const ada = await invite('Ada', 'decide'),
      bo = await invite('Bo', 'look')
    assert.match((await invite('ada', 'look')).error, /already/)
    assert.equal(JSON.stringify(s.all('SELECT * FROM settings')).includes(ada.key), false, 'the key is not kept')
    assert.equal((await call('nonsense', 'GET', '/state')).status, 401)
    const state = (await call(ada.key, 'GET', '/state')).body
    assert.ok(state.me, state.error)
    assert.deepEqual([state.me.name, state.me.may, state.owner.home], ['Ada', 'decide', ''])

    assert.equal((await call(bo.key, 'GET', `/projects/${p}`)).status, 200)
    assert.equal((await call(bo.key, 'POST', `/projects/${p}/settle`, { id: 'question:q1', choice: 'Monday' })).status, 403)
    assert.equal((await call(ada.key, 'PUT', '/account/limits', { day: 1 })).status, 403)
    assert.equal((await call(ada.key, 'POST', '/people', { name: 'Eve', may: 'decide' })).status, 403)

    // Whose decision it is.
    const adaId = ada.people.find((x: any) => x.name === 'Ada').id,
      boId = bo.people.find((x: any) => x.name === 'Bo').id,
      give = (to: string | null) => call('owner-key', 'PUT', `/projects/${p}/assign`, { id: 'question:q1', to })
    assert.match((await give(boId)).body.error, /who may decide/)
    assert.equal((await give(adaId)).status, 200)
    assert.deepEqual((await call(bo.key, 'GET', '/inbox')).body[0].with, { id: adaId, name: 'Ada' })

    // Who is here.
    const open = await fetch(`http://127.0.0.1:${port}/api/stream?project=${p}`, { headers: { authorization: `Bearer ${ada.key}` } })
    assert.deepEqual((await call('owner-key', 'GET', '/state')).body.here, [{ id: adaId, name: 'Ada', project: p }])
    assert.deepEqual((await call(ada.key, 'GET', '/state')).body.here, [])

    assert.equal((await call(ada.key, 'POST', `/projects/${p}/settle`, { id: 'question:q1', choice: 'Monday' })).status, 200)
    const settled = s.events(p).find((e) => e.type === 'ask.settled')!
    assert.deepEqual(settled.data, { title: 'Which day?', who: 'Ada', whoId: adaId })
    app.factory.requestChange(p, 'A dark version')
    assert.equal(s.events(p).findLast((e) => e.type === 'change.requested')!.data['who'], undefined, 'the owner has no name on the record')
    assert.equal((await call(ada.key, 'POST', `/projects/${p}/changes`, { request: 'Export as CSV' })).status, 200)
    const asked = (await call('owner-key', 'GET', `/projects/${p}/flow`)).body.rows.filter((r: any) => r.kind === 'asked')
    assert.deepEqual(asked.map((r: any) => r.who.name).sort(), ['Ada', 'You'])

    // Taking the key away ends what is open.
    const ended = (async () => {
      for await (const _ of open.body!);
      return true
    })()
    assert.equal((await call('owner-key', 'DELETE', `/people/${adaId}`)).status, 200)
    assert.equal(await Promise.race([ended, new Promise((ok) => setTimeout(() => ok(false), 2000))]), true)
    assert.equal((await call(ada.key, 'GET', '/state')).status, 401)
  } finally {
    web.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
