import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { Rehearsal } from '../src/factory/rehearsal.ts'
import { Scripted } from './fixtures/scripted.ts'

test('a first version has one owner, who settles the promises first and hears from everyone before it lands', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/owner-')),
    brain = new Scripted(),
    app = await createApp(home, [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  app.engine.recover()
  let p = ''
  try {
    p = app.factory.createProject({ idea: 'Something that counts, on my phone', autonomy: 'autonomous' }).id
    const run = await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal(run.status, 'done', `${run.error} ${brain.answers.join(' | ')}`)
    const by = (role: string) => brain.calls.filter((c) => c.role === role),
      a = brain.answers
    assert.equal(by('owner').length, 1, 'nobody else had to learn the product')
    for (const x of ['architect', 'designer', 'builder', 'security']) assert.equal(by(x).length, 0, x)
    assert.match(by('owner')[0]!.prompt, /on my phone[\s\S]*Who counts\?/)
    assert.match(a[0]!, /^Nothing is settled yet/)
    assert.match(a[1]!, /contract is too thin/)
    assert.match(a[2]!, /^On record/)
    // Whoever writes the checks knows what was settled, and nothing of the code.
    assert.equal(by('qa').length > 0, true)
    for (const x of by('qa')) assert.doesNotMatch(x.prompt, /createServer/)
    const said = a.slice(3).join('\n')
    assert.match(said, /Any site can add to the counter/)
    assert.match(a.at(-1)!, /^Accepted/)
    // The rest of what was wrong reached it while it was already putting the first thing right.
    assert.deepEqual(
      app.store
        .node<any>(p, 'work')!
        .data.caught.map((x: any) => x.by)
        .sort(),
      ['check', 'reader'],
    )
    assert.equal(app.store.nodes<any>(p, 'release').filter((x) => x.status === 'live').length, 1)
    assert.equal(app.store.node(p, 'work')!.status, 'done')
    for (const x of ['count.add', 'count.keep']) assert.equal(app.store.claimState(p, x), 'proven')
  } finally {
    if (p) await app.ops.stop(p).catch(() => {})
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('from its first look at the product on, everybody else tries and reads what its owner is still polishing', async () => {
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/early-')),
    brain = new Scripted(),
    app = await createApp(home, [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  brain.looks = true
  app.engine.recover()
  let p = ''
  try {
    p = app.factory.createProject({ idea: 'Something that counts, on my phone', autonomy: 'autonomous' }).id
    const run = await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal(run.status, 'done', `${run.error} ${brain.answers.join(' | ')}`)
    // Both faults were known before anything was judged for real, so the first hand-in that was judged was accepted.
    const said = brain.answers.slice(4)
    assert.match(said[0]!, /^Not tried again yet[\s\S]*as it stood when you first looked/)
    assert.match(said.join('\n'), /Any site can add/)
    assert.match(said.join('\n'), /after a restart/)
    assert.match(said.at(-1)!, /^Accepted/)
    assert.ok(
      said.slice(0, -1).every((x) => x.startsWith('Not tried again yet')),
      'nothing was judged and refused',
    )
    assert.deepEqual(
      app.store
        .node<any>(p, 'work')!
        .data.caught.map((x: any) => x.by)
        .sort(),
      ['check', 'reader'],
    )
    for (const x of ['count.add', 'count.keep']) assert.equal(app.store.claimState(p, x), 'proven')
  } finally {
    if (p) await app.ops.stop(p).catch(() => {})
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('a hand-in is answered with what was found first, and does not wait for the slowest', async () => {
  const slow = Promise.withResolvers<void>(),
    read = Promise.withResolvers<void>(),
    told: string[] = [],
    s = {
      node: () => ({ title: 'It counts', status: 'doing', data: { id: 'app', key: 'app', claims: ['one'], instructions: '' } }),
      setStatus: () => {},
    }
  const place = {
    store: s,
    engine: {},
    home: '',
    repo: () => ({ commit: async () => {}, head: async () => 'abc', dir: () => '' }),
    blueprint: () => ({ runtime: {} }),
  } as any
  const checks = {
    buildAt: async () => ({ ok: true, dir: '' }),
    runClaims: async () => {
      await slow.promise
      return { failures: ['Claim: It counts\nObserved: It does not'] }
    },
  } as any
  const gates = {
    read: async () => {
      await read.promise
      return { stops: [{ title: 'A door is open', severity: 'high', detail: 'Close it', source: 'review' }] }
    },
  } as any
  const r = new Rehearsal(place, checks, gates),
    info = { run: 'r', key: 'k', attempt: 1, signal: new AbortController().signal }
  assert.equal(await r.rest('p', 'app'), '', 'nothing was begun')
  await r.begin('p', info, 'app', { tell: (t: string) => told.push(t) } as any, Promise.resolve())
  const answer = r.rest('p', 'app')
  read.resolve()
  assert.match(await answer, /A door is open/)
  assert.deepEqual(told, [])
  slow.resolve()
  await new Promise((ok) => setTimeout(ok, 5))
  assert.match(told[0]!, /It does not/, 'what comes while it is put right is said at once')
  assert.equal(await r.rest('p', 'app'), '')
})
