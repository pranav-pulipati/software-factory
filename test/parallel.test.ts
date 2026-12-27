import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { AgentError, type AgentRequest, type AgentResult } from '../src/agents/provider.ts'
import { approved, Scripted } from './fixtures/scripted.ts'

const contract =
  'GET /a answers 200 with JSON {"route":"a"}. GET /b answers 200 with JSON {"route":"b"}. GET /health answers 200. Any other path answers 404 with JSON {"error":"not found"}. ' +
  'All responses are JSON encoded in UTF-8. '.repeat(3)
const claim = (r: string) => ({ id: `routes.${r}`, statement: `Asking for /${r} returns route ${r}`, importance: 'must' })
const task = (id: string, dependsOn: string[], owns: string[]) => ({
  id,
  title: `Task ${id}`,
  instructions: id,
  claims: id === 'core' ? [] : [`routes.${id}`],
  dependsOn,
  owns,
})
const plan = {
  name: 'Routes',
  summary: 'Two routes',
  users: 'Programs',
  outOfScope: [],
  stack: 'Node',
  contract,
  risks: [],
  decisions: [],
  runtime: { surface: 'service', install: '', build: '', test: 'node --check server.mjs', start: 'node server.mjs', health: '/health' },
  capabilities: [{ id: 'routes', title: 'Routes', summary: '', claims: [claim('a'), claim('b')] }],
  tasks: [task('core', [], ['server.mjs']), task('a', ['core'], ['routes/a.mjs']), task('b', ['core'], ['routes/b.mjs'])],
}
const SERVER = `import http from 'node:http'; import { readdirSync } from 'node:fs'
const routes = {}; try { for (const f of readdirSync('routes')) routes['/' + f.replace('.mjs', '')] = (await import('./routes/' + f)).default } catch {}
http.createServer((q, s) => { const r = q.url === '/health' ? {} : routes[q.url]; s.writeHead(r ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(r ?? { error: 'not found' })) }).listen(process.env.PORT, '127.0.0.1')`

/** Two builders overlap in time on purpose: each waits until the other has started. */
class Pair extends Scripted {
  active = 0
  peak = 0
  cut = false
  resumed = false
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }),
      put = (f: string, c: string) => {
        mkdirSync(join(r.cwd, f, '..'), { recursive: true })
        writeFileSync(join(r.cwd, f), c)
      }
    if (/into a blueprint/.test(r.system)) return done(plan)
    if (/You are independent QA/.test(r.system)) {
      put(
        'checks/setup.mjs',
        `export const says = async (t, x) => t.equal((await t.http('GET', '/' + x)).json, { route: x }, 'route ' + x + ' answers')`,
      )
      for (const x of ['a', 'b'])
        put(`checks/routes.${x}.mjs`, `import { says } from './setup.mjs'\nexport default async (t) => { await says(t, '${x}') }`)
      return done({ summary: '', written: [] })
    }
    if (/senior engineer/.test(r.system)) {
      const id = /# Task: Task (\w+)/.exec(r.prompt)![1]!
      this.peak = Math.max(this.peak, ++this.active)
      if (id !== 'core') for (let i = 0; i < 100 && this.peak < 2; i++) await new Promise((f) => setTimeout(f, 20))
      // The first session dies halfway through its work; the next one must find that work and be told.
      if (id === 'core' && !this.cut) {
        this.cut = true
        this.active--
        this.peak = 0
        put('server.mjs', '// half')
        throw new AgentError('The agent did not finish within 40 minutes')
      }
      if (id === 'core')
        this.resumed = /earlier session was interrupted/.test(r.prompt) && readFileSync(join(r.cwd, 'server.mjs'), 'utf8') === '// half'
      put(id === 'core' ? 'server.mjs' : `routes/${id}.mjs`, id === 'core' ? SERVER : `export default { route: '${id}' }\n`)
      this.active--
      return done({ summary: id, concerns: [] })
    }
    return super.run(r)
  }
}
test('independent tasks of a service build at the same time and both land on a verified main', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/par-'))
  const brain = new Pair(),
    app = await createApp(home, [brain])
  brain.findings = 0
  app.engine.recover()
  const p = await approved(app, 'Two routes')
  after(async () => {
    await app.ops.stop(p).catch(() => {})
    await app.close()
    rmSync(home, { recursive: true, force: true })
  })
  const run = await app.engine.settled(app.engine.runs(p)[0]!.id)
  assert.equal(run.status, 'done', run.error ?? '')
  assert.equal(brain.peak, 2)
  assert.equal(brain.resumed, true)
  assert.deepEqual(app.store.productMap(p).counts, { proven: 2, unproven: 0, stale: 0, refuted: 0 })
  assert.deepEqual(
    app.factory.gates(p).map((g) => `${g.id}:${g.state}`),
    ['correctness:pass', 'build:pass', 'security:pass', 'operability:pass', 'review:pass'],
  )
  const url = app.ops.url(p)!
  for (const r of ['a', 'b']) assert.deepEqual(await (await fetch(`${url}/${r}`)).json(), { route: r })
  assert.equal(existsSync(join(home, 'projects', p, 'worktrees', 'a')), false)
  // Afterwards the checks themselves are tested: the claims say nothing about unknown paths, and that gap is found.
  assert.equal((await app.engine.settled(app.engine.runs(p).find((r) => r.workflow === 'strength')!.id)).status, 'done')
  const strength = app.factory.gates(p).find((g) => g.id === 'strength')!
  assert.match(strength.detail, /^\d+ of \d+ planted faults/)
})

/** The designer does not finish before the builder of the service has started, so waiting for the design would never end. */
class Early extends Scripted {
  order: string[] = []
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }),
      put = (f: string, c: string) => {
        mkdirSync(join(r.cwd, f, '..'), { recursive: true })
        writeFileSync(join(r.cwd, f), c)
      }
    const web = {
      ...plan,
      runtime: { ...plan.runtime, surface: 'web' },
      tasks: [
        { ...task('core', [], ['server.mjs']), claims: ['routes.a'], pages: false },
        { ...task('a', ['core'], ['routes']), claims: ['routes.b'] },
      ],
    }
    if (/into a blueprint/.test(r.system)) return done(web)
    if (/You are independent QA/.test(r.system)) {
      for (const x of ['a', 'b'])
        put(
          `checks/routes.${x}.mjs`,
          x === 'a'
            ? `export default async (t) => { const page = await t.page(); await page.goto('/a'); t.assert((await page.textContent('body')).includes('route'), 'route a can be seen') }`
            : `export default async (t) => { const r = await t.http('GET', '/b'); t.equal(r.json, { route: 'b' }, 'route b answers') }`,
        )
      return done({ summary: '', written: [] })
    }
    if (/You are the product designer/.test(r.system)) {
      for (let i = 0; i < 200 && !this.order.includes('core'); i++) await new Promise((f) => setTimeout(f, 25))
      this.order.push('design')
    }
    if (/senior engineer/.test(r.system)) {
      const id = /# Task: Task (\w+)/.exec(r.prompt)![1]!
      this.order.push(id)
      if (id === 'core') put('server.mjs', SERVER)
      else for (const x of ['a', 'b']) put(`routes/${x}.mjs`, `export default { route: '${x}' }\n`)
      return done({ summary: id, concerns: [] })
    }
    return super.run(r)
  }
}
test('what needs no design is built while the design is made, and pages wait for it', async () => {
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/early-')),
    brain = new Early(),
    app = await createApp(home, [brain])
  brain.findings = 0
  app.engine.recover()
  try {
    const p = await approved(app, 'Two routes')
    for (let i = 0; i < 1200 && !app.store.nodes(p, 'task').some((t) => t.id === 'a' && t.status !== 'planned'); i++)
      await new Promise((f) => setTimeout(f, 50))
    for (let i = 0; i < 1200 && app.store.node(p, 'a')!.status !== 'done' && app.engine.runs(p)[0]!.status === 'running'; i++)
      await new Promise((f) => setTimeout(f, 50))
    const run = app.engine.runs(p)[0]!
    assert.deepEqual(
      brain.order,
      ['core', 'design', 'a'],
      `${run.status} ${run.error ?? ''} ${JSON.stringify(
        app.store
          .events(p, 0)
          .slice(-8)
          .map((e: any) => [e.type, e.data]),
      )}`.slice(0, 3000),
    )
    // The check of route a opens a page: the service is not rejected for it, and the pages answer for it.
    assert.equal(app.store.claimState(p, 'routes.a'), 'proven')
    assert.equal(app.store.claimState(p, 'routes.b'), 'proven')
  } finally {
    await app.ops.stop(app.store.projects()[0]!.id).catch(() => {})
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})
