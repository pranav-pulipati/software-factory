import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentRequest, AgentResult, Provider } from '../../src/agents/provider.ts'
import { CapacityError } from '../../src/agents/provider.ts'
import type { createApp } from '../../src/app.ts'

type App = Awaited<ReturnType<typeof createApp>>

const runtime = { surface: 'web', install: '', build: '', test: 'node --test', start: 'node server.mjs', health: '/healthz' }
const contract = 'GET / shows a page with a level-1 heading "Counter", an element with role status holding the number, and a button named "Add". Pressing Add increases the number by one and shows the page again. GET /healthz answers 200 with the body ok. The number is kept in $DATA_DIR/count and survives a restart. An unknown path answers 404.'
const claims = [
  { id: 'count.add', statement: 'Pressing Add increases the number by one', importance: 'must' },
  { id: 'count.keep', statement: 'The number is still there after a restart', importance: 'must' },
]
const plan = {
  name: 'Counter', summary: 'Counts things.', users: 'People who count', outOfScope: ['Accounts'], stack: 'Node, no dependencies', runtime, contract, risks: [],
  capabilities: [{ id: 'count', title: 'Count', summary: 'Keep a number', claims }], decisions: [{ title: 'Storage', choice: 'A file', reason: 'One number', alternatives: 'SQLite' }],
  tasks: [{ id: 'app', title: 'Build the counter', instructions: 'Build it', claims: claims.map((c) => c.id), dependsOn: [], owns: ['/'] }],
}
export const server = (o: { step?: number; persist?: boolean; reset?: boolean } = {}) => `import http from 'node:http'; import fs from 'node:fs'
const file = (process.env.DATA_DIR ?? '.') + '/count'; let memory = 0
const read = () => ${o.persist === false ? 'memory' : "fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0"}
const write = (n) => { ${o.persist === false ? 'memory = n' : 'fs.writeFileSync(file, String(n))'} }
http.createServer((q, s) => {
  if (q.url === '/healthz') return s.end('ok')
  if (q.method === 'POST' && q.url === '/add') { write(read() + ${o.step ?? 1}); s.writeHead(303, { location: '/' }).end(); return }
  ${o.reset ? "if (q.method === 'POST' && q.url === '/reset') { write(0); s.writeHead(303, { location: '/' }).end(); return }" : ''}
  if (q.url !== '/') { s.writeHead(404).end('Not found'); return }
  s.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html lang="en"><title>Counter</title><main><h1>Counter</h1><p role="status">' + read() + '</p><form method="post" action="/add"><button>Add</button></form>${o.reset ? '<form method="post" action="/reset"><button>Reset</button></form>' : ''}</main></html>')
}).listen(Number(process.env.PORT), '127.0.0.1')
`
const press = (extra: string) => `export default async (t) => { const p = await t.page(); const value = () => p.getByRole('status').textContent()
await p.getByRole('button', { name: 'Add' }).click(); await t.until(async () => await value() === '1', 'the number is 1 after pressing Add once')
${extra} }`
const CHECKS: Record<string, string> = {
  'count.add': press(''), 'count.keep': press("await t.restart(); await p.goto('/'); t.equal(await value(), '1', 'the number survives a restart')"),
  'count.reset': press("await p.getByRole('button', { name: 'Reset' }).click(); await t.until(async () => await value() === '0', 'the number is 0 after Reset')"),
}
const PROTOTYPE = `<!doctype html><html lang="en"><head><title>Counter</title><style id="tokens">:root { --ink: #1b2a33; --size: 18px; --face: Georgia, serif }</style><style>body{color:var(--ink);font:var(--size) var(--face)}</style></head>
<body><main data-fid="page"><h1 data-fid="title">Counter</h1><p data-fid="value" role="status">0</p><button data-fid="add">Add</button><small data-fid="hint">Kept on this device</small></main><script>document.querySelector('[data-fid=add]').onclick=()=>{const v=document.querySelector('[data-fid=value]');v.textContent=+v.textContent+1}</script></body></html>`

/** Plays every role with fixed answers, including the mistakes the factory has to catch. */
const RESET = { summary: '', runtime: plan.runtime, contractEdits: [], contractAdd: 'A button named "Reset" sets the number to 0.', decisions: [], retire: [], risks: [], inScopeNow: [], capabilities: [{ id: plan.capabilities[0]!.id, title: '', summary: '', claims: [{ id: 'count.reset', statement: 'Reset sets the number to zero', importance: 'must' }] }], sensitive: false }
/** What a tool lent to an agent answers. */
export const use = async (r: AgentRequest, name: string, input: unknown) => (await r.tools.find((t) => t.name === name)!.run(input, r.signal)).text
export class Scripted implements Provider {
  name = 'claude'; capabilities = { web: true, images: true }
  calls: { role: string; prompt: string; cwd: string }[] = []
  /** Whether the owner of a first version looks at it before handing in. */ looks = false; limitOnce = false; findings = 1; answers: string[] = []; /** What people saw who tried the prototype. */ walks: string[] = []
  async run(r: AgentRequest): Promise<AgentResult> {
    const role = /founding engineer/.test(r.system) ? 'owner' : /You interview/.test(r.system) ? 'interviewer' : /You investigate/.test(r.system) ? 'researcher' : /into a blueprint/.test(r.system) ? 'architect' : /product designer/.test(r.system) ? 'designer' : /You try a prototype/.test(r.system) ? 'visitor' : /You are independent QA/.test(r.system) ? 'qa' : /senior engineer/.test(r.system) ? 'builder'
      : /An independent check failed/.test(r.system) ? 'referee' : /most experienced engineer/.test(r.system) ? 'reviewer' : /security reviewer/.test(r.system) ? 'security' : /against its approved prototype/.test(r.system) ? 'design-review' : /read the record/.test(r.system) ? 'historian' : /added a step of their own/.test(r.system) ? 'own' : 'unknown'
    this.calls.push({ role, prompt: r.prompt, cwd: r.cwd }); r.onActivity(`${role} at work`)
    if (this.limitOnce) { this.limitOnce = false; throw new CapacityError('limit reached', Date.now() + 300) }
    const n = this.calls.filter((c) => c.role === role).length, put = (f: string, c: string) => { mkdirSync(join(r.cwd, f, '..'), { recursive: true }); writeFileSync(join(r.cwd, f), c) }
    const found = () => this.findings-- > 0 ? [{ title: 'Any site can add to the counter', severity: 'high', detail: 'No origin check', file: 'server.mjs' }, { title: 'No limit on requests', severity: 'low', detail: 'x', file: '' }] : []
    const output = await ({
      interviewer: () => /product brief/.test(r.prompt) ? { summary: 'Counts', problem: 'Losing count', users: 'Anyone', success: ['It counts'], constraints: [], assumptions: ['One counter'], followUps: [] }
        : { name: 'Counting', summary: 'Counts', questions: [{ id: 'who', question: 'Who counts?', why: 'Decides the language', options: ['Me', 'A team'], recommended: 'Me' }] },
      researcher: () => ({ findings: [{ title: 'Tally counters', url: 'https://example.com/tally', insight: 'People press one large button', implication: 'One main action' }], recommendation: 'Keep it to one action' }),
      architect: () => plan,
      visitor: async () => { this.walks.push(await use(r, 'use', { steps: [] })); return { goals: [{ goal: 'Count', reached: true, way: 'Pressed the button', unsure: '' }], troubles: [] } },
      designer: () => { put('prototype.html', PROTOTYPE); return { note: 'First version', rationale: '' } },
      qa: async () => {
        if (r.tools.some((t) => t.name === 'promise')) { await use(r, 'promise', RESET); this.answers.push(await use(r, 'write_checks', { checks: [{ claim: 'count.reset', source: CHECKS['count.reset'] }] })); return { summary: '', written: ['count.reset'] } }
        const ids = [...r.prompt.matchAll(/^- (count\.\w+): /gm)].map((m) => m[1]!)
        // First try: one check is vacuous. The null product must expose it.
        for (const id of ids) put(`checks/${id}.mjs`, n === 1 && id === 'count.add' ? 'export default async (t) => { const r = await t.http("GET", "/"); t.equal(r.status, 200, "the page loads") }' : CHECKS[id]!)
        return { summary: '', written: ids }
      },
      // One engineer for everything: settles the promises, hands in, hears what does not hold, and puts it right.
      owner: async () => {
        const { tasks: _, risks: __, ...lean } = plan; put('server.test.mjs', "import test from 'node:test'; test('starts', () => {})\n"); put('server.mjs', server({ persist: false }))
        for (const [tool, input] of [['hand_in', { summary: 'Counter' }], ['settle', { ...lean, contract: 'Too thin' }], ['settle', lean], ...(this.looks ? [['screenshot', { pictures: [{ target: '/' }] }]] as const : []), ['hand_in', { summary: 'Counter' }]] as const) this.answers.push(await use(r, tool, input))
        // Putting it right takes a while, so the rest of what is wrong arrives before it hands in again.
        const rest = new Promise<void>((ok) => r.inbox?.listen((t) => { if (/now that the rest was tried/.test(t)) ok() })); if (/still being tried/.test(this.answers.at(-1)!)) await Promise.race([rest, new Promise((ok) => setTimeout(ok, 90_000).unref())])
        for (let i = 0; i < 3 && !/^Accepted/.test(this.answers.at(-1)!); i++) { put('server.mjs', `${server()}// ${i}\n`); this.answers.push(await use(r, 'hand_in', { summary: 'Counter' })) }
        return { summary: 'Built it', concerns: [] }
      },
      builder: () => {
        put('server.test.mjs', "import test from 'node:test'; test('starts', () => {})\n")
        const reset = /reset it/i.test(r.prompt) || existsSync(join(r.cwd, 'reset'))
        // First try: the product forgets its number. The hidden check must catch it.
        put('server.mjs', reset ? server({ reset: true }) : server({ persist: n > 1 })); return { summary: 'Built it', concerns: [] }
      },
      referee: () => ({ verdicts: [...r.prompt.matchAll(/^## (count\.\w+)/gm)].map((m) => ({ claim: m[1], fault: 'product', reason: 'The contract requires it', observation: 'After a restart the number is 0 again; it should be kept.' })) }),
      // The serious finding is fixed; the small one is still there when asked, and stays open though it is not listed again.
      security: () => ({ summary: '', touches: [], earlier: [...r.prompt.matchAll(/^## Earlier finding (\d+): (.*)/gm)].map((m) => ({ number: +m[1]!, resolved: !/No limit/.test(m[2]!) })), issues: found() }),
      // The reader of a first version is its security reviewer too.
      reviewer: () => ({ summary: 'Good work', touches: [], earlier: [...r.prompt.matchAll(/^## (\d+): (.*)/gm)].map((m) => ({ number: +m[1]!, resolved: !/No limit/.test(m[2]!) })), issues: /security reviewer as well/.test(r.prompt) ? found() : [] }), 'design-review': () => ({ summary: 'Matches', touches: [], earlier: [], issues: [] }), historian: () => ({ lessons: [{ title: 'Restart', text: 'Try a restart before finishing.', general: true }] }),
      own: () => { const step = /^# Your step: (.*)/m.exec(r.prompt)![1]!, first = this.calls.filter((c) => c.role === 'own' && c.prompt.includes(`# Your step: ${step}`)).length === 1
        return { summary: `${step} looked`, issues: first ? [{ title: `${step} is missing`, severity: 'high', detail: 'x', file: '' }] : [] } },
      unknown: () => { throw new Error('unknown role') },
    } as Record<string, () => unknown>)[role]!()
    return { output, text: '', inputTokens: 10, outputTokens: 5, costUsd: 0.01 }
  }
}

/** A first version whose plan is approved by its owner before anything is built. */
export async function approved(app: App, idea: string): Promise<string> {
  app.store.setSetting('policy', { questions: false, plan: true, design: false })
  const p = app.factory.createProject({ idea, autonomy: 'guided' }).id, run = app.engine.runs(p)[0]!.id
  const seen = await app.engine.settled(run); if (!seen.waitingFor?.startsWith('blueprint')) throw new Error(`No plan to approve: ${seen.status} ${seen.error ?? ''}`)
  await app.factory.approve(p, 'blueprint', true); for (let i = 0; i < 400 && app.engine.get(run)!.status === 'waiting'; i++) await new Promise((f) => setTimeout(f, 10))
  return p
}
