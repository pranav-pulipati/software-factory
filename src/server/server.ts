import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join, normalize } from 'node:path'
import type { DesignView, FactoryEvent } from '../kernel/types.ts'
import { confine } from '../sandbox/confine.ts'
import type { Workforce } from '../factory/workforce.ts'
import { Terminals } from './terminal.ts'
import { answers } from '../kernel/types.ts'
import { Trials } from '../ops/trial.ts'
import { card, claimTrace, projectView, workView, type Deps } from './views.ts'
import { changeReport } from './report.ts'
import { flow } from './flow.ts'
import { changePage } from './page.ts'
import { anatomy } from './anatomy.ts'
import { inbox, settle } from './inbox.ts'
import { history } from './history.ts'
import { expected, fitness } from './ready.ts'
import { connect, connections } from './connections.ts'
import { allowed, OWNER, People, refusal, type Me } from './people.ts'
import { asking } from '../kernel/asker.ts'
import { account, modelKey, setKey, setLimits } from './account.ts'
import { overTime } from './time.ts'
import { readSteps } from '../factory/own.ts'
import { practice, reword, station, readPolicy } from './practice.ts'

const UI = join(import.meta.dirname, '../../ui/dist')
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.json': 'application/json',
}
class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function ownerToken(home: string): string {
  const f = join(home, 'token')
  if (!existsSync(f)) {
    mkdirSync(home, { recursive: true, mode: 0o700 })
    writeFileSync(f, randomBytes(32).toString('base64url'), { mode: 0o600 })
  }
  return readFileSync(f, 'utf8').trim()
}

export function createServer(d: Deps & { workforce: Workforce; home: string }, token: string, port: number) {
  function missing(what: string): never {
    throw new HttpError(404, `There is no such ${what}`)
  }
  const { store, engine, factory, ops } = d,
    terminals = new Terminals(),
    trials = new Trials(d.home),
    people = new People(store),
    want = Buffer.from(token)
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])

  // Prototypes are framed as ordinary pages, so they carry a ticket in the URL instead of the owner's token.
  const ticket = (p: string, v: number) => createHmac('sha256', token).update(`${p}/${v}`).digest('base64url').slice(0, 32)
  const designView = (p: string): DesignView => {
    const x = factory.design(p) ?? missing('design'),
      { html: _, ...rest } = x,
      url = (v: number) => `/prototype/${p}/${v}/${ticket(p, v)}`
    return { ...rest, url: url(x.version), versions: x.versions.map((v) => ({ ...v, url: url(v.version) })) }
  }
  const prototype = (path: string, s: ServerResponse) => {
    const [, , p = '', v = '', t] = path.split('/'),
      html = store.project(p) && t === ticket(p, Number(v)) ? factory.designHtml(p, Number(v)) : null
    if (html === null) throw new HttpError(404, 'There is no such prototype')
    const inspector = existsSync(join(UI, 'inspector.js'))
      ? readFileSync(join(UI, 'inspector.js'), 'utf8').replace(/<\/script/gi, '<\\/script')
      : ''
    s.removeHeader('x-frame-options')
    s.writeHead(200, {
      'content-type': MIME['.html']!,
      'cache-control': 'no-store',
      'content-security-policy':
        "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-ancestors 'self'",
    }).end(html.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `<script>${inspector}</script></body>`))
  }

  const body = async (q: IncomingMessage) => {
    if (!/^application\/json\b/.test(q.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON')
    const parts: Buffer[] = []
    let n = 0
    for await (const c of q) {
      n += c.length
      if (n > 8e6) throw new HttpError(413, 'That is too large')
      parts.push(c)
    }
    try {
      const v = JSON.parse(Buffer.concat(parts).toString() || '{}')
      if (v && typeof v === 'object' && !Array.isArray(v)) return v
    } catch {}
    throw new HttpError(400, 'The request is not a JSON object')
  }
  const need = (v: unknown, name: string): string => {
    if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${name} is required`)
    return v
  }

  type Handler = (x: { me: Me; p: string; a: string[]; q: IncomingMessage; s: ServerResponse; url: URL; b: any }) => unknown
  const routes: [string, RegExp, Handler][] = []
  const on = (method: string, path: string, h: Handler) =>
    routes.push([method, new RegExp(`^/api${path.replace(/:project/, '(?<project>[^/]+)').replace(/:\w+/g, '([^/]+)')}$`), h])

  on('GET', '/state', ({ me }) => {
    const asks = inbox(d)
    return {
      projects: store
        .projects()
        .map((p) => ({ ...card(d, p.id), doubt: asks.find((a) => a.project === p.id && a.kind === 'release')?.doubt ?? null })),
      working: Number(store.get("SELECT count(*) n FROM sessions WHERE status='running'")!.n),
      asks: asks.length,
      capacity: d.workforce.capacity(),
      models: d.workforce.models,
      owner: { home: me.may === 'own' ? d.home : '' },
      me,
      people: people.list(),
      here: people.others(me),
    }
  })
  on('GET', '/work', () => workView(d))
  on('GET', '/time', () => overTime(d))
  on('GET', '/ready', () => fitness(d.home, !!modelKey(ops.vault, d.home)))
  on('GET', '/account', () => account(d, ops.vault))
  on('GET', '/connections', () => connections(d, ops.vault))
  on('PUT', '/connections', ({ b }) => connect(d, ops.vault, b))
  on('PUT', '/account/awake', ({ b }) => {
    store.setSetting('awake', b.on === true)
    return account(d, ops.vault)
  })
  on('PUT', '/account/limits', ({ b }) => setLimits(d, ops.vault, b))
  on('PUT', '/account/key', ({ b }) => setKey(d, ops.vault, typeof b.key === 'string' ? b.key.trim() : ''))
  on('GET', '/expected', () => expected(d))
  on('GET', '/inbox', () => people.given(inbox(d)))
  on('PUT', '/projects/:project/assign', ({ p, b }) => {
    people.assign(inbox(d), p, need(b.id, 'What is to be decided'), typeof b.to === 'string' ? b.to : null)
    return { ok: true }
  })
  on('GET', '/people', () => people.list())
  on('POST', '/people', ({ b }) => people.invite(b.name, b.may))
  on('PUT', '/people/:id', ({ a, b }) => people.change(a[0]!, b.may))
  on('DELETE', '/people/:id', ({ a }) => people.remove(a[0]!))
  on('GET', '/projects/:project/trial', ({ p }) => ({ trial: trials.of(p), able: answers(factory.blueprint(p)?.runtime.surface ?? 'cli') }))
  on('POST', '/projects/:project/trial', async ({ p }) => ({ trial: await trials.start(p, await factory.candidate(p)) }))
  on('DELETE', '/projects/:project/trial', async ({ p }) => {
    await trials.stop(p)
    return { trial: null }
  })
  on('POST', '/projects/:project/settle', async ({ p, b, me }) => {
    const what = me.name && inbox(d).find((x) => x.project === p && x.id === b.id)
    if (trials.of(p)) await trials.stop(p)
    await settle(
      d,
      p,
      need(b.id, 'What is decided'),
      typeof b.choice === 'string' ? b.choice : null,
      typeof b.text === 'string' ? b.text.slice(0, 8000) : '',
    )
    if (what) store.emit(p, 'ask.settled', { title: what.title }, 'owner')
    return { left: inbox(d).length }
  })
  on('GET', '/practice', () => practice(d))
  on('GET', '/practice/:station', ({ a }) => station(d, a[0]!) ?? missing('step'))
  on('PUT', '/practice/:station', ({ a, b }) => reword(d, a[0]!, b.text))
  on('PUT', '/way', ({ b }) => {
    const steps = b.steps ? readSteps(b.steps) : null,
      policy = b.policy ? readPolicy(b.policy, factory.policy) : null
    store.tx(() => {
      if (steps) factory.own.set(steps)
      if (policy) store.setSetting('policy', policy)
    })
    return practice(d)
  })
  on('POST', '/way/draft', ({ b, s }) => {
    const gone = new AbortController()
    s.on('close', () => {
      if (!s.writableEnded) gone.abort()
    })
    return factory.own.draft(
      need(b.text, 'What should be different').slice(0, 2000),
      readSteps(b.steps ?? factory.own.steps()),
      readPolicy(b.policy, factory.policy),
      AbortSignal.any([gone.signal, AbortSignal.timeout(120000)]),
    )
  })
  on('PUT', '/policy', ({ b }) => {
    store.setSetting('policy', readPolicy(b, factory.policy))
    return practice(d)
  })
  on('POST', '/rules', ({ b }) => {
    factory.addRule(need(b.text, 'The rule').slice(0, 1000))
    return practice(d)
  })
  on('DELETE', '/rules/:id', ({ a }) => {
    factory.setRules(factory.rules().filter((r) => r.id !== a[0]))
    return practice(d)
  })
  on('POST', '/projects', ({ b }) =>
    typeof b.path === 'string'
      ? factory.importProject({
          path: need(b.path, 'The folder of the repository'),
          autonomy: b.autonomy === 'autonomous' ? 'autonomous' : 'guided',
        })
      : factory.createProject({
          idea: need(b.idea, 'A description'),
          name: typeof b.name === 'string' ? b.name : undefined,
          autonomy: b.autonomy === 'autonomous' ? 'autonomous' : 'guided',
          research: b.research === true,
        }),
  )
  on('GET', '/projects/:project', ({ p }) => projectView(d, p))
  on('PATCH', '/projects/:project', ({ p, b }) => {
    const patch: any = {}
    if (typeof b.name === 'string' && b.name.trim()) patch.name = b.name.trim().slice(0, 80)
    for (const k of ['paused', 'archived']) if (typeof b[k] === 'boolean') patch[k] = b[k]
    if (patch.archived) patch.paused = true
    if (b.settings) {
      const s = b.settings,
        o: any = {}
      if (['guided', 'autonomous'].includes(s.autonomy)) o.autonomy = s.autonomy
      if (typeof s.research === 'boolean') o.research = s.research
      if (typeof s.deadline === 'string') o.deadline = s.deadline
      if (s.models && typeof s.models === 'object') o.models = s.models
      patch.settings = o
    }
    store.updateProject(p, patch)
    if (patch.paused) engine.interrupt(p)
    else engine.tick()
    return store.project(p)
  })
  on('GET', '/projects/:project/events', ({ p, url }) => store.events(p, 0, Math.min(2000, Number(url.searchParams.get('limit')) || 300)))
  on('POST', '/projects/:project/answers', ({ p, b }) => {
    factory.answer(p, Object.fromEntries(Object.entries(b.answers ?? {}).filter(([, v]) => typeof v === 'string')) as any)
    return { ok: true }
  })
  on('POST', '/projects/:project/approve', async ({ p, b }) => {
    if (!['blueprint', 'design', 'release'].includes(b.what)) throw new HttpError(400, 'what must be blueprint, design or release')
    await factory.approve(p, b.what, b.approved === true, typeof b.note === 'string' ? b.note : undefined)
    return { ok: true }
  })
  on('POST', '/projects/:project/changes', ({ p, b }) => ({
    run: factory.requestChange(p, need(b.request, 'A description of the change'), 'owner', b.at),
  }))
  on('GET', '/projects/:project/history', ({ p }) => history(d, p))
  on('GET', '/projects/:project/flow', ({ p, me }) => flow(d, p, me))
  on('GET', '/projects/:project/anatomy', async ({ p }) => (await anatomy(d, p)) ?? missing('code'))
  on('GET', '/projects/:project/changes/:node', async ({ p, a }) => (await changeReport(d, p, a[0]!)) ?? missing('change'))
  on('POST', '/projects/:project/trace', ({ p }) => {
    if (!store.counts(p).proven) throw new HttpError(409, 'No requirement is met yet')
    return { run: factory.trace(p) }
  })
  on('POST', '/projects/:project/deploy', ({ p, b }) => ({ run: factory.deploy(p, b) }))
  on('GET', '/projects/:project/view', async ({ p }) => ({
    url: await d.ops.viewer(p, [`http://127.0.0.1:${port}`, `http://localhost:${port}`]),
  }))
  on('POST', '/projects/:project/sessions/:session/message', ({ p, a, b }) => {
    factory.tell(p, a[0]!, need(b.text, 'A message'))
    return { ok: true }
  })
  on('POST', '/projects/:project/open-editor', ({ p }) => factory.openEditor(p))
  on('POST', '/projects/:project/sync', ({ p }) => factory.syncSource(p))
  on('GET', '/projects/:project/changes/:node/page', async ({ p, a }) => (await changePage(d, p, a[0]!)) ?? missing('change'))
  on('POST', '/projects/:project/changes/:node/take-back', ({ p, a }) => factory.takeBack(p, a[0]!))
  on('GET', '/projects/:project/changes/:node/pull-request', ({ p, a }) => factory.pullRequest(p, a[0]!))
  on('GET', '/projects/:project/problems', ({ p }) => factory.problems(p))
  on('GET', '/projects/:project/search', async ({ p, url }) => {
    const q = need(url.searchParams.get('q'), 'Text to find')
    if (/[\0\n]/.test(q)) throw new HttpError(400, 'Search for one line of text')
    return existsSync(join(factory.repo(p).path, '.git')) ? factory.repo(p).search(q) : { total: 0, found: [] }
  })
  on('POST', '/projects/:project/commits/:sha/undo', ({ p, a, b }) => {
    if (!/^[0-9a-f]{7,40}$/.test(a[0]!)) missing('commit')
    return factory.undo(p, a[0]!, typeof b.file === 'string' ? b.file : undefined, Number.isInteger(b.hunk) ? b.hunk : undefined)
  })
  on('GET', '/projects/:project/orders', ({ p }) => factory.orders.list(p))
  on('PUT', '/projects/:project/orders', ({ p, b }) => factory.orders.set(p, b))
  on('POST', '/projects/:project/orders/:id/look', ({ p, a }) => ({ run: factory.orders.start(p, a[0]!) }))
  on('DELETE', '/projects/:project/orders/:id', ({ p, a }) => factory.orders.drop(p, a[0]!))
  on('GET', '/projects/:project/linear', ({ p }) => factory.linear.state(p))
  on('PUT', '/projects/:project/linear', ({ p, b }) => factory.linear.connect(p, b.off === true ? null : b))
  on('GET', '/projects/:project/github', ({ p }) => factory.github.state(p))
  on('PUT', '/projects/:project/github', ({ p, b }) => factory.github.connect(p, b.off === true ? null : b))
  on('POST', '/projects/:project/changes/:node/talk', ({ p, a, b }) => ({ run: factory.talk.ask(p, a[0]!, need(b.text, 'The question')) }))
  on('POST', '/projects/:project/changes/:node/prove', async ({ p, a }) => {
    await factory.proveRest(p, a[0]!)
    return { ok: true }
  })
  on('POST', '/projects/:project/changes/:node/pull-request', ({ p, a }) => factory.openPullRequest(p, a[0]!))
  on('POST', '/projects/:project/verify', ({ p }) => {
    if (!factory.blueprint(p)) throw new HttpError(409, 'There is nothing to verify yet')
    return { run: engine.start(p, 'verify') }
  })
  on('POST', '/projects/:project/try', ({ p, b }) => {
    const args = String(b.args ?? ''),
      input = String(b.input ?? '')
    if (/[\n\0]/.test(args) || args.length > 4000 || Buffer.byteLength(input) > 1e6)
      throw new HttpError(400, 'Use one line of options and less than 1 MB of input')
    return ops.tryOut(p, args, input)
  })
  on('POST', '/projects/:project/request', ({ p, b }) => {
    const method = String(b.method ?? 'GET'),
      path = String(b.path ?? ''),
      body = String(b.body ?? ''),
      key = String(b.authorization ?? '')
    if (
      !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ||
      !/^\/[\x21-\x7e]{0,2000}$/.test(path) ||
      /[^\x20-\x7e]/.test(key) ||
      key.length > 4000 ||
      Buffer.byteLength(body) > 1e6
    )
      throw new HttpError(400, 'Use a path that starts with /, and less than 1 MB of body')
    return ops.ask(p, { method, path, body, headers: key ? { authorization: key } : {} })
  })
  on('POST', '/projects/:project/strength', ({ p }) => {
    if (!store.counts(p).proven) throw new HttpError(409, 'No requirement is met yet')
    return { run: factory.testChecks(p) }
  })
  on('POST', '/projects/:project/release', ({ p }) => {
    if (!factory.blueprint(p)) throw new HttpError(409, 'There is nothing to release yet')
    return { run: engine.start(p, 'release') }
  })
  on('POST', '/projects/:project/releases/:node/rollback', async ({ p, a }) => {
    await ops.rollback(p, a[0]!)
    return { ok: true }
  })
  on('GET', '/projects/:project/nearby', ({ p }) => d.ops.nearby(p))
  on('PUT', '/projects/:project/nearby', async ({ p, b }) => {
    if (typeof b.on !== 'boolean') throw new HttpError(400, 'on must be true or false')
    await ops.setNearby(p, b.on)
    return ops.nearby(p)
  })
  on('POST', '/projects/:project/stop', async ({ p }) => {
    await ops.stop(p)
    return { ok: true }
  })
  on('GET', '/projects/:project/logs', async ({ p }) => ({ text: await ops.logs(p) }))
  on(
    'GET',
    '/projects/:project/claims/:claim',
    ({ p, a }) => claimTrace(d, p, a[0]!) ?? missing('requirement. It may have been taken out since'),
  )
  on('GET', '/projects/:project/sessions/:session', ({ p, a }) => {
    if (!/^[0-9a-f-]{36}$/.test(a[0]!)) missing('session')
    return { lines: d.workforce.log(p, a[0]!) }
  })
  on('GET', '/projects/:project/artifacts/:name', ({ p, a, s }) => {
    const f = factory.dir(p, 'evidence', a[0]!)
    if (!/^[\w-]+\.(png|jpg|json)$/.test(a[0]!) || !existsSync(f)) missing('file')
    s.writeHead(200, { 'content-type': MIME[extname(f)]!, 'cache-control': 'private, max-age=31536000' })
    createReadStream(f).pipe(s)
  })
  on('POST', '/runs/:run/cancel', ({ a }) => {
    if (!engine.get(a[0]!)) missing('run')
    engine.cancel(a[0]!)
    return { ok: true }
  })
  on('POST', '/runs/:run/retry', ({ a, b }) => {
    const r = engine.get(a[0]!)
    if (!r) return missing('run')
    engine.retry(r.id, {
      retries: Number(r.input.retries ?? 0) + 1,
      ...(typeof b.guidance === 'string' && b.guidance.trim() ? { guidance: b.guidance } : {}),
    })
    return { ok: true }
  })
  on('GET', '/projects/:project/tree', async ({ p }) => (existsSync(join(factory.repo(p).path, '.git')) ? factory.repo(p).files() : []))
  on('GET', '/projects/:project/file', ({ p, url }) => {
    const f = confine(factory.repo(p).path, need(url.searchParams.get('path'), 'path'))
    if (!existsSync(f) || !statSync(f).isFile()) return missing('file')
    const b = readFileSync(f),
      binary = b.subarray(0, 8000).includes(0)
    return { content: binary ? '' : b.toString(), binary }
  })
  on('PUT', '/projects/:project/file', ({ p, b }) => {
    if (typeof b.content !== 'string') throw new HttpError(400, 'content is required')
    confine(factory.repo(p).path, need(b.path, 'path'))
    return factory.editFile(p, b.path, b.content, typeof b.message === 'string' ? b.message : undefined)
  })
  on('GET', '/projects/:project/commits', async ({ p }) => (existsSync(join(factory.repo(p).path, '.git')) ? factory.repo(p).log() : []))
  on('GET', '/projects/:project/commits/:sha', async ({ p, a }) => {
    if (!/^[0-9a-f]{7,40}$/.test(a[0]!)) missing('commit')
    return { diff: await factory.repo(p).diff(a[0]!) }
  })
  on('GET', '/projects/:project/design', ({ p }) => designView(p))
  on('POST', '/projects/:project/design/edit', ({ p, b }) => {
    factory.editDesign(
      p,
      (Array.isArray(b.edits) ? b.edits : []).map((e: any) => ({
        fid: need(e?.fid, 'fid'),
        styles: Object.fromEntries(Object.entries(e.styles ?? {}).map(([k, v]) => [k, String(v)])),
        ...(typeof e.text === 'string' ? { text: e.text } : {}),
      })),
      Object.fromEntries(Object.entries(b.tokens ?? {}).map(([k, v]) => [k, String(v)])),
    )
    return designView(p)
  })
  on('POST', '/projects/:project/design/try', ({ p }) => ({ run: factory.tryDesign(p) }))
  on('POST', '/projects/:project/design/ask', ({ p, b }) => ({
    run: factory.askDesign(p, need(b.request, 'A description of the change'), typeof b.fid === 'string' ? b.fid : undefined),
  }))
  on('POST', '/projects/:project/design/restore', ({ p, b }) => {
    factory.restoreDesign(p, Number(b.version))
    return designView(p)
  })
  on('POST', '/projects/:project/lessons/:node/promote', ({ p, a }) => {
    factory.promoteLesson(p, a[0]!)
    return { ok: true }
  })
  on('POST', '/projects/:project/terminals', ({ p, b }) => {
    const r = factory.repo(p)
    if (!existsSync(join(r.path, '.git'))) throw new HttpError(409, 'There is no code yet')
    return terminals.open(p, r.path, factory.dir(p, 'cache'), b.cols, b.rows, () => void factory.adoptOwnerChanges(p).catch(() => {}))
  })
  on('PUT', '/projects/:project/secrets', async ({ p, b }) => {
    await ops.setSecret(p, need(b.name, 'A name'), typeof b.value === 'string' ? b.value : '')
    return { secrets: ops.secretNames(p) }
  })
  on('PUT', '/projects/:project/hosts', async ({ p, b }) => {
    if (!Array.isArray(b.hosts)) throw new HttpError(400, 'hosts must be a list')
    await ops.setHosts(p, b.hosts.map(String))
    return { hosts: store.project(p)!.settings.hosts }
  })
  on('GET', '/terminals/:id/output', ({ a, s }) => {
    if (!terminals.attach(a[0]!, s)) missing('terminal')
  })
  on('POST', '/terminals/:id/input', ({ a, b }) => {
    if (!terminals.input(a[0]!, String(b.data ?? ''))) missing('terminal')
    return { ok: true }
  })
  on('POST', '/terminals/:id/resize', ({ a, b }) => {
    if (!terminals.resize(a[0]!, b.cols, b.rows)) missing('terminal')
    return { ok: true }
  })
  on('DELETE', '/terminals/:id', ({ a }) => {
    terminals.close(a[0]!)
    return { ok: true }
  })
  on('GET', '/stream', ({ s, url, me }) => {
    const only = url.searchParams.get('project'),
      after = Number(url.searchParams.get('after'))
    s.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    s.flushHeaders()
    // It may have been ended from here, when somebody's key was taken away.
    const say = (line: string) => {
      if (!s.writableEnded) s.write(line)
    }
    const send = (e: FactoryEvent) => {
      if (!only || e.project === only) say(JSON.stringify(e) + '\n')
    }
    if (only && after) store.events(only, after, 1000).forEach(send)
    const off = store.subscribe(send),
      gone = people.arrive(
        me,
        only,
        () => s.end(),
        () => say('{"type":"here"}\n'),
      ),
      ping = setInterval(() => say('{"type":"ping"}\n'), 15000)
    say('{"type":"ping"}\n')
    s.on('close', () => {
      off()
      gone()
      clearInterval(ping)
    })
  })

  const server = http.createServer(async (q, s) => {
    s.setHeader('x-content-type-options', 'nosniff')
    s.setHeader('referrer-policy', 'no-referrer')
    s.setHeader('x-frame-options', 'DENY')
    s.setHeader('cross-origin-resource-policy', 'same-origin')
    try {
      // A name other than ours means DNS rebinding; a foreign origin means another local page.
      if (!hosts.has(q.headers.host ?? '')) throw new HttpError(421, 'Unknown host')
      if (q.headers.origin && !hosts.has(q.headers.origin.replace(/^http:\/\//, '')))
        throw new HttpError(403, 'Requests from other pages are not allowed')
      const url = new URL(q.url ?? '/', `http://127.0.0.1:${port}`)
      if (url.pathname.startsWith('/prototype/')) return prototype(url.pathname, s)
      if (!url.pathname.startsWith('/api/')) return page(url.pathname, q, s)
      const key = (q.headers.authorization ?? '').replace(/^Bearer /, ''),
        given = Buffer.from(key),
        me = given.length === want.length && timingSafeEqual(given, want) ? OWNER : people.whose(key)
      if (!me) throw new HttpError(401, 'Open Ptah with "ptah open" to sign in')
      if (!allowed(me.may, q.method ?? '', url.pathname)) throw new HttpError(403, refusal(me.may))
      for (const [method, path, h] of routes) {
        if (method !== q.method) continue
        const m = path.exec(url.pathname)
        if (!m) continue
        const p = m.groups?.project ? decodeURIComponent(m.groups.project) : ''
        if (p && !store.project(p)) missing('project')
        const a = m.slice(p ? 2 : 1).map((x) => decodeURIComponent(x))
        const b = ['POST', 'PUT', 'PATCH'].includes(method) ? await body(q) : undefined,
          asker = { id: me.id, name: me.name, over: false },
          out = await asking
            .run(asker, async () => h({ me, p, a, q, s, url, b }))
            .finally(() => {
              asker.over = true
            })
        if (out !== undefined && !s.headersSent)
          s.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(out))
        return
      }
      missing('endpoint')
    } catch (e: any) {
      if (!s.headersSent)
        s.writeHead(e instanceof HttpError ? e.status : e instanceof URIError ? 400 : 409, { 'content-type': 'application/json' }).end(
          JSON.stringify({ error: String(e?.message ?? e) }),
        )
      else s.end()
    }
  })
  const page = (path: string, q: IncomingMessage, s: ServerResponse) => {
    if (q.method !== 'GET' && q.method !== 'HEAD') throw new HttpError(405, 'Not allowed')
    const rel = normalize(decodeURIComponent(path)).replace(/^(\.\.(\/|$))+/, '')
    let f = join(UI, rel)
    if (!f.startsWith(UI) || !existsSync(f) || !statSync(f).isFile()) f = join(UI, 'index.html')
    if (!existsSync(f)) {
      s.writeHead(503, { 'content-type': 'text/plain' }).end('The interface has not been built. Run: npm run ui:build\n')
      return
    }
    s.writeHead(200, {
      'content-type': MIME[extname(f)] ?? 'application/octet-stream',
      'cache-control': f.endsWith('index.html') ? 'no-store' : 'max-age=31536000, immutable',
      'content-security-policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' data: blob: http://127.0.0.1:*; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    })
    createReadStream(f).pipe(s)
  }
  return {
    server,
    close: () => {
      void trials.close()
      terminals.closeAll()
      server.closeAllConnections()
      server.close()
    },
  }
}
