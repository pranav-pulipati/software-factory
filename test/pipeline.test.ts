import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { createServer } from '../src/server/server.ts'
import { Scripted } from './fixtures/scripted.ts'

mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const home = mkdtempSync(join(homedir(), '.cache/factory-test/p-')),
  PORT = 4690 + Math.floor(Math.random() * 9),
  brain = new Scripted()
let app: Awaited<ReturnType<typeof createApp>>, web: ReturnType<typeof createServer>
const boot = async () => {
  app = await createApp(home, [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  web = createServer(app, 'secret', PORT)
  await new Promise<void>((ok) => web.server.listen(PORT, '127.0.0.1', ok))
  await app.ops.resume()
  app.engine.recover()
}
const api = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(`http://127.0.0.1:${PORT}/api${path}`, {
    method,
    headers: { authorization: 'Bearer secret', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, body: (await r.json()) as any }
}
let p = ''
const until = async (what: string, fn: (v: any) => unknown, ms = 60000) => {
  for (const end = Date.now() + ms; ;) {
    const v = (await api('GET', `/projects/${p}`)).body
    if (fn(v)) return v
    const failed = v.attention?.find((a: any) => a.kind === 'failed')
    if (failed || Date.now() > end) throw new Error(`${what}: ${failed?.detail ?? `still ${v.phase} (${v.activity})`}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}
const needs = (kind: string) => (v: any) => v.attention.some((a: any) => a.kind === kind)
const restart = async () => {
  web.close()
  await app.close()
  await boot()
  await fetch(`http://127.0.0.1:${PORT}/`).catch(() => {})
} // the client drops its old connection
before(boot)
after(async () => {
  await app.ops.stop(p).catch(() => {})
  web.close()
  await app.close()
  rmSync(home, { recursive: true, force: true })
})

test('guided delivery: interview, approvals, hidden checks, rejection, review, release', async () => {
  brain.limitOnce = true
  p = (await api('POST', '/projects', { idea: 'Something that counts', autonomy: 'guided' })).body.id
  const asked = await until('questions', needs('questions'))
  assert.equal(asked.project.name, 'Counting')
  await restart() // the owner's answer arrives days later, in another process
  await api('POST', `/projects/${p}/answers`, { answers: { [asked.questions[0].id]: 'A team' } })
  const planned = await until('blueprint', needs('approve-blueprint'))
  assert.equal(planned.questions[0].answer, 'A team')
  assert.equal(planned.proposal.capabilities[0].claims.length, 2)
  assert.equal(planned.blueprint, null)
  await api('POST', `/projects/${p}/approve`, { what: 'blueprint', approved: true })
  await until('design', needs('approve-design'))

  const edited = (
    await api('POST', `/projects/${p}/design/edit`, {
      edits: [{ fid: 'title', styles: { color: '#234567' }, text: 'Counter <b>' }],
      tokens: { '--size': '20px' },
    })
  ).body
  assert.equal(edited.version, 2)
  assert.equal(edited.tokens.find((t: any) => t.name === '--size').value, '20px')
  const frame = await fetch(`http://127.0.0.1:${PORT}${edited.url}`),
    html = await frame.text()
  assert.match(frame.headers.get('content-security-policy')!, /^sandbox allow-scripts/)
  assert.match(html, /Counter &lt;b&gt;/)
  assert.match(html, /\[data-fid="title"\] \{ color: #234567/)
  assert.equal((await fetch(`http://127.0.0.1:${PORT}${edited.url.slice(0, -3)}abc`)).status, 404)
  assert.equal(
    (await api('POST', `/projects/${p}/design/edit`, { edits: [{ fid: 'title', styles: { color: 'red;} body{display:none' } }] })).status,
    409,
  )
  await api('POST', `/projects/${p}/design/restore`, { version: 1 })
  await api('POST', `/projects/${p}/approve`, { what: 'design', approved: true })

  const live = await until('live', (v) => v.phase === 'live')
  assert.equal(live.project.name, 'Counter')
  assert.deepEqual(live.map.counts, { proven: 2, unproven: 0, stale: 0, refuted: 0 })
  assert.deepEqual(
    live.gates.map((g: any) => `${g.id}:${g.state}`),
    ['correctness:pass', 'build:pass', 'security:pass', 'accessibility:pass', 'design:pass', 'operability:pass', 'review:pass'],
  )
  assert.equal(live.tasks[0].data.attempts, 2, 'the forgetful first build was rejected')
  assert.deepEqual(live.issues.map((x: any) => [x.title, x.status]).sort(), [['No limit on requests', 'open']])
  assert.deepEqual(
    live.tasks[0].data.caught.map((x: any) => x.by).sort(),
    ['check', 'reader'],
    'what the reader of the first version found never reached main',
  )
  assert.match(brain.calls.filter((c) => c.role === 'qa')[1]!.prompt, /count\.add: it passes against the null product/)
  assert.match(brain.calls.filter((c) => c.role === 'builder')[1]!.prompt, /After a restart the number is 0 again/)
  for (const c of brain.calls.filter((c) => c.role === 'builder'))
    assert.doesNotMatch(c.prompt, /t\.restart|getByRole|export default/, 'builders never see check source')
  assert.match(await (await fetch(live.liveUrl)).text(), /<h1>Counter/)
  const trace = (await api('GET', `/projects/${p}/claims/count.keep`)).body
  assert.equal(trace.state, 'proven')
  assert.ok(trace.files.includes('server.mjs'))
  assert.ok(trace.evidence.some((e: any) => e.kind === 'attempt' && !e.pass))
  assert.deepEqual(trace.releases, ['Version 1'])
  const shot = trace.evidence[0].artifacts[0]
  assert.equal(
    (
      await fetch(`http://127.0.0.1:${PORT}/api/projects/${p}/artifacts/${shot}`, { headers: { authorization: 'Bearer secret' } })
    ).headers.get('content-type'),
    'image/png',
  )
  for (const f of ['repository.bundle', 'VERIFICATION.md', 'state.json', 'checks/count.keep.mjs', 'deploy/Containerfile'])
    assert.ok(existsSync(join(home, 'projects', p, 'handover', f)), f)
  assert.match(readFileSync(join(home, 'projects', p, 'repo/docs/RUNBOOK.md'), 'utf8'), /node server\.mjs/)
})

test('a change keeps data, adds a claim without re-approval, and can be rolled back', async () => {
  const before = (await api('GET', `/projects/${p}`)).body
  await fetch(before.liveUrl + '/add', { method: 'POST' })
  // Steps of the owner's own: one sends work back, one only takes notes, and one is about something this change does not touch.
  const step = { text: 'Look closely.', when: [], stops: true },
    way = await api('PUT', '/way', {
      steps: [
        { ...step, name: 'Privacy', at: 'work' },
        { ...step, name: 'Plain words', at: 'release', stops: false },
        { ...step, name: 'Sign-in', at: 'work', when: ['access'] },
        { ...step, name: 'Large ones', at: 'work', over: 5000 },
        { ...step, name: 'Simple enough', at: 'plan' },
      ],
    })
  assert.equal(way.status, 200)
  assert.equal(way.body.ways.at(-1).steps.length, 5)
  assert.ok((await api('PUT', '/way', { steps: [{ name: 'x' }] })).status >= 400)
  await api('POST', `/projects/${p}/changes`, { request: 'Let me reset it' })
  const v = await until('second release', (x) => x.releases[0]?.data.version === 2 && x.phase === 'live')
  assert.equal(v.map.counts.proven, 3)
  assert.equal(v.changes[0].status, 'delivered')
  const own = brain.calls.filter((c) => c.role === 'own').map((c) => /^# Your step: (.*)/m.exec(c.prompt)![1])
  assert.deepEqual(
    [...new Set(own)].toSorted(),
    ['Plain words', 'Privacy', 'Simple enough'],
    'a step for sign-in and one for large changes let this one pass',
  )
  // Every look costs money, so none may read again what it has read.
  const read = brain.calls
    .filter((c) => c.role === 'own' && /# Your step: Privacy/.test(c.prompt))
    .map((c) => /```diff\n([\s\S]*?)\n```/.exec(c.prompt)![1])
  assert.equal(read.length, 2, 'stopped once, let pass once, and what it let pass is not read again')
  assert.equal(
    brain.calls.filter((c) => /# Steps of the owner found this in it\n- Simple enough: Simple enough is missing/.test(c.prompt)).length,
    1,
    'what a step finds in the plan goes back once to whoever wrote it',
  )
  assert.match(
    brain.calls.find((c) => c.role === 'own' && /# Your step: Privacy/.test(c.prompt))!.prompt,
    /# The change[\s\S]*\+.*[Rr]eset/,
  )
  assert.ok(
    v.tasks.find((t: any) => /reset/i.test(t.title)).data.caught.some((c: any) => c.title.includes('Privacy')),
    'the step sent the work back',
  )
  assert.deepEqual(
    v.issues.filter((x: any) => x.data.source === 'own').map((x: any) => [x.title, x.status, x.data.severity]),
    [['Plain words is missing', 'open', 'medium']],
    'and what only took notes held nothing back',
  )
  await api('PUT', '/way', { steps: [] })
  const looked = (await api('GET', '/practice')).body.looked,
    id = way.body.ways.at(-1).steps[0].id
  assert.deepEqual([looked[id].times, looked[id].stopped], [read.length, 1])
  const page = await (await fetch(v.liveUrl)).text()
  assert.match(page, /Reset/)
  assert.match(page, /role="status">1</, 'data survived the release')
  assert.equal((await api('POST', `/projects/${p}/releases/release-1/rollback`, {})).status, 200)
  const back = await (await fetch(v.liveUrl)).text()
  assert.doesNotMatch(back, /Reset/)
  assert.match(back, /role="status">1</)
})

test('an owner edit expires proof; verification then finds what it broke', async () => {
  const src = (await api('GET', `/projects/${p}/file?path=server.mjs`)).body.content as string
  const r = (await api('PUT', `/projects/${p}/file`, { path: 'server.mjs', content: src.replace('read() + 1', 'read() + 2') })).body
  assert.equal(r.expired.length, 3)
  assert.equal((await api('GET', `/projects/${p}`)).body.gates[1].state, 'not-evaluated')
  await api('POST', `/projects/${p}/verify`, {})
  const v = await until('verified', (x) => x.runs[0].workflow === 'verify' && x.runs[0].status === 'done')
  assert.ok(v.map.counts.refuted >= 1)
  assert.equal(v.gates[0].state, 'fail')
  for (const path of ['../x', '.git/config', '/etc/passwd', 'a/../../x'])
    assert.equal((await api('PUT', `/projects/${p}/file`, { path, content: '' })).status, 409, path)
})

test('an edit made while checks run is never reported as proven', async () => {
  const src = (await api('GET', `/projects/${p}/file?path=server.mjs`)).body.content as string
  await api('PUT', `/projects/${p}/file`, { path: 'server.mjs', content: src.replace('read() + 2', 'read() + 1') })
  await api('POST', `/projects/${p}/verify`, {})
  await until('checks to start', (v) => v.runs[0].status === 'running')
  await new Promise((r) => setTimeout(r, 400))
  await api('PUT', `/projects/${p}/file`, { path: 'server.mjs', content: src })
  const v = await until('verify to end', (x) => x.runs[0].status === 'done')
  assert.equal(v.map.counts.proven, 0)
  assert.notEqual(v.gates[0].state, 'pass')
})

test('an edit is checked automatically, without a model', async () => {
  const src = (await api('GET', `/projects/${p}/file?path=server.mjs`)).body.content as string,
    spent = app.store.all('SELECT count(*) n FROM sessions')[0]!.n
  app.factory.recheckAfter = 50
  await api('PUT', `/projects/${p}/file`, { path: 'server.mjs', content: src + '\n' })
  const v = await until('automatic check', (x) => x.runs[0].input.quiet && x.runs[0].status === 'done')
  app.factory.recheckAfter = 0
  assert.equal(v.map.counts.stale, 0)
  assert.ok(v.map.counts.refuted >= 1)
  assert.equal(app.store.all('SELECT count(*) n FROM sessions')[0]!.n, spent)
})

test('an edit between review and release is reviewed again, then released', async () => {
  const src = (await api('GET', `/projects/${p}/file?path=server.mjs`)).body.content as string,
    good = src.replace('read() + 2', 'read() + 1')
  await api('PUT', `/projects/${p}/file`, { path: 'server.mjs', content: good })
  let done = false
  const off = app.store.subscribe((e) => {
    if (!done && e.type === 'step.done' && e.data.key === 'review:1') {
      done = true
      void app.factory.editFile(p, 'server.mjs', good.replace('Not found', 'Nothing here'))
    }
  })
  await api('POST', `/projects/${p}/release`, {})
  const v = await until('release', (x) => x.runs[0].workflow === 'release' && x.runs[0].status === 'done')
  off()
  assert.ok(app.engine.steps(v.runs[0].id).some((s) => s.key === 'review:2'))
  assert.match(await (await fetch(v.liveUrl + '/nope')).text(), /Nothing here/)
  assert.ok(v.gates.every((g: any) => g.state === 'pass'))
})

test('a dead product is noticed, restarted and recorded', async () => {
  const { execFileSync } = await import('node:child_process')
  execFileSync('systemctl', ['--user', 'stop', app.ops.unit(p, app.ops.live(p)!.data.version)])
  for (let i = 0; i < 3; i++) await app.ops.watch()
  const v = (await api('GET', `/projects/${p}`)).body
  assert.equal(v.incidents[0].status, 'mitigated')
  assert.equal((await fetch(v.liveUrl)).status, 200)
})

test('the terminal is sandboxed, resizable, and its changes are adopted', async () => {
  const { id } = (await api('POST', `/projects/${p}/terminals`, { cols: 90, rows: 20 })).body
  const out = await fetch(`http://127.0.0.1:${PORT}/api/terminals/${id}/output`, { headers: { authorization: 'Bearer secret' } })
  let text = ''
  const reading = (async () => {
    for await (const b of out.body!) text += Buffer.from(b).toString()
  })()
  const type = (data: string) => api('POST', `/terminals/${id}/input`, { data }),
    sees = async (re: RegExp) => {
      for (let i = 0; i < 80 && !re.test(text); i++) await new Promise((r) => setTimeout(r, 50))
      assert.match(text, re)
    }
  await type('stty size\n')
  await sees(/20 90/)
  await api('POST', `/terminals/${id}/resize`, { cols: 120, rows: 40 })
  await type('stty size\n')
  await sees(/40 120/)
  await type(`ls ${homedir()}; echo x > note.txt; exit\n`)
  await sees(/No such file/)
  await reading
  for (let i = 0; i < 40; i++) {
    if ((await api('GET', `/projects/${p}/tree`)).body.includes('note.txt')) return
    await new Promise((r) => setTimeout(r, 50))
  }
  assert.fail('the change was not committed')
})

test('the local API refuses strangers', async () => {
  assert.equal((await api('GET', '/state', undefined, { authorization: 'Bearer wrong' })).status, 401)
  assert.equal((await api('GET', '/state', undefined, { origin: 'http://127.0.0.1:4700' })).status, 403)
  assert.equal((await api('GET', '/state', undefined, { origin: 'null' })).status, 403)
  const http = await import('node:http')
  assert.equal(
    await new Promise((ok) =>
      http.get(
        { port: PORT, host: '127.0.0.1', path: '/api/state', headers: { host: 'evil.example', authorization: 'Bearer secret' } },
        (r) => ok(r.statusCode),
      ),
    ),
    421,
  )
  assert.equal(
    (
      await fetch(`http://127.0.0.1:${PORT}/api/projects`, {
        method: 'POST',
        headers: { authorization: 'Bearer secret', 'content-type': 'text/plain' },
        body: '{}',
      })
    ).status,
    415,
  )
})
