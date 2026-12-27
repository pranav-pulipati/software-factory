/**
 * Development fixture only: a stand-in for the Factory server so the interface can be exercised without it.
 * Never shipped and never imported by the app. Run `node ui/dev/fixture.ts` after `vite build ui`;
 * it serves ui/dist with the production CSP on :4699 and a fake "running product" on :4698.
 * `FACTORY_API=http://127.0.0.1:4699 npm run ui:dev` also works.
 */
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import type {
  ClaimState, ClaimTrace, DesignView, Evidence, FactoryEvent, ProductMap, ProjectView, StateView, Attention, Phase,
} from '../../src/kernel/types.ts'

const PORT = Number(process.env['PORT'] ?? 4699), LIVE = PORT - 1
const DIST = join(import.meta.dirname, '..', 'dist')
const now = Date.now(), min = 60_000, hour = 60 * min
const sha = (s: string) => (s + '3f9a1c0d7e2b5a84').slice(0, 40)

type Spec = [string, string, string, [string, string, ClaimState][]]
function product(project: string, spec: Spec[]): ProductMap {
  const counts = { proven: 0, stale: 0, refuted: 0, unproven: 0 }
  return {
    counts,
    capabilities: spec.map(([id, title, summary, claims]) => ({
      id, project, kind: 'capability', title, status: 'active', data: { summary }, created: now - 9 * hour, updated: now,
      claims: claims.map(([cid, statement, state]) => {
        counts[state]++
        return { id: cid, project, kind: 'claim' as const, title: statement, status: 'active', data: {}, created: now - 9 * hour, updated: now, state, evidence: state === 'unproven' ? null : evidence(project, cid, state)[0]! }
      }),
    })),
  }
}
function evidence(project: string, claim: string, state: ClaimState): (Evidence & { stale: boolean })[] {
  if (state === 'unproven') return []
  const pass = state !== 'refuted'
  const one = (i: number, p: boolean, stale: boolean): Evidence & { stale: boolean } => ({
    id: `${claim}-${i}`, project, subject: claim, kind: 'claim', commit: sha(`a${i}c41e`), pass: p, stale, ts: now - (i * 3 + 1) * hour,
    summary: p ? 'The check added an expense of 42.50 and read the new total from the page without reloading.' : 'Expected the balance for Sam to read 14.17, but the page still showed 0.00 after ten seconds.',
    data: { observations: p ? ['POST /api/expenses answered 201', 'Total changed from 0.00 to 42.50'] : ['POST /api/expenses answered 201', 'Balance stayed at 0.00'], output: p ? 'ok 1 - total updates\n# pass 1\n# fail 0' : 'not ok 1 - balance updates\n  expected: 14.17\n  actual: 0.00' },
    artifacts: i === 0 ? ['total.png'] : [],
  })
  return [one(0, pass, state === 'stale'), { ...one(1, false, false), kind: 'attempt' }]
}

const flat: Spec[] = [
  ['expenses', 'Record shared expenses', 'Anyone in the flat can add what they paid for.', [
    ['expenses.add', 'Adding an expense shows it at the top of the list without a reload', 'proven'],
    ['expenses.total', 'Adding an expense updates the total without a reload', 'proven'],
    ['expenses.invalid', 'An expense with no amount is refused and says why next to the field', 'refuted'],
    ['expenses.remove', 'Removing an expense takes it out of the total', 'stale']]],
  ['balances', 'See who owes what', 'One glance says who should pay whom.', [
    ['balances.equal', 'Each person’s balance splits every expense equally between the people in the flat', 'proven'],
    ['balances.settle', 'The settle-up list uses the fewest payments that bring every balance to zero', 'unproven'],
    ['balances.history', 'Marking a payment as made records it and updates both balances', 'unproven']]],
  ['people', 'Manage who lives there', 'Flatmates come and go.', [
    ['people.add', 'Adding a person includes them in expenses dated after they joined, and not before', 'unproven']]],
]
const live: Spec[] = [
  ['loans', 'Lend tools and get them back', 'A shared shed, without the notebook.', [
    ['loans.borrow', 'Borrowing a tool marks it as out and names the borrower', 'proven'],
    ['loans.return', 'Returning a tool makes it available again straight away', 'proven'],
    ['loans.double', 'A tool that is already out cannot be borrowed by someone else', 'proven']]],
  ['catalogue', 'Know what the shed has', 'A searchable list of every tool.', [
    ['catalogue.search', 'Searching by part of a name lists only the matching tools', 'proven'],
    ['catalogue.add', 'Adding a tool with a name already in use is refused with a plain explanation', 'proven'],
    ['catalogue.phone', 'The list is usable on a 390 pixel wide phone without sideways scrolling', 'stale']]],
]

const PROTO = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style id="tokens">:root{--brand:#14553f;--surface:#ffffff;--text:#1b2420;--radius:10px;--font-body:system-ui, sans-serif}</style><style>body{margin:0;font-family:var(--font-body);color:var(--text);background:var(--surface)}header{padding:24px 40px;border-bottom:1px solid #dde4e0}main{max-width:720px;margin:0 auto;padding:32px 24px}h1{margin:0;font-size:28px}.total{font-size:44px;font-weight:700;margin:8px 0 24px}form{display:flex;gap:8px;flex-wrap:wrap}input{padding:10px 12px;border:1px solid #9aa8a1;border-radius:var(--radius);font:inherit}button{background:var(--brand);color:#fff;border:0;border-radius:var(--radius);padding:10px 18px;font:inherit;font-weight:600}li{display:flex;justify-content:space-between;padding:12px 0;border-bottom:1px solid #e6ebe8}ul{list-style:none;padding:0;margin-top:28px}</style></head><body><header data-fid="header"><h1 data-fid="title">Flat 4 expenses</h1></header><main data-fid="main"><p data-fid="total-label">Spent this month</p><p class="total" data-fid="total">186.40</p><form data-fid="form"><input data-fid="what" aria-label="What was it" placeholder="What was it"><input data-fid="amount" aria-label="Amount" placeholder="Amount"><button data-fid="add">Add expense</button></form><ul data-fid="list"><li data-fid="row-1"><span data-fid="row-1-name">Washing up liquid</span><b data-fid="row-1-amount">3.20</b></li><li data-fid="row-2"><span data-fid="row-2-name">Electricity</span><b data-fid="row-2-amount">118.00</b></li><li data-fid="row-3"><span data-fid="row-3-name">Internet</span><b data-fid="row-3-amount">65.20</b></li></ul></main><script>setTimeout(function(){document.querySelector('[data-fid=list]').insertAdjacentHTML('beforeend','<li data-fid="row-late"><span data-fid="row-late-name">Window cleaner</span><b data-fid="row-late-amount">12.00</b></li>')},400)</script></body></html>`
const design: DesignView = {
  version: 2, url: '/prototype/flat/2/dev', note: 'Larger total, one column', approved: false,
  tokens: [{ name: '--brand', value: '#14553f', kind: 'color' }, { name: '--surface', value: '#ffffff', kind: 'color' }, { name: '--text', value: '#1b2420', kind: 'color' }, { name: '--radius', value: '10px', kind: 'size' }, { name: '--font-body', value: 'system-ui, sans-serif', kind: 'font' }],
  versions: [{ version: 1, note: 'First draft', ts: now - 7 * hour, author: 'designer', url: '/prototype/flat/1/dev' }, { version: 2, note: 'Larger total, one column', ts: now - 2 * hour, author: 'owner', url: '/prototype/flat/2/dev' }],
}

function view(id: string, name: string, idea: string, phase: Phase, map: ProductMap, over: Partial<ProjectView> = {}): ProjectView {
  return {
    project: { id, name, idea, created: now - 26 * hour, archived: false, paused: false, settings: { autonomy: 'guided', research: true } },
    phase, activity: id === 'flat' ? 'Building "Suggest settle-up payments"' : null, proposal: null, map, gates: [], attention: [], brief: null, questions: [], blueprint: null, findings: [], tasks: [], decisions: [], issues: [], incidents: [], releases: [], lessons: [], changes: [], runs: [], sessions: [], liveUrl: null,
    usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, byRole: [] }, hasDesign: false, repoPath: `/home/owner/factory/${id}/repo`, ...over,
  }
}
const node = <D,>(project: string, id: string, kind: any, title: string, status: string, data: D) => ({ id, project, kind, title, status, data, created: now - 5 * hour, updated: now - hour })
const bp = (name: string, summary: string, map: ProductMap) => ({
  name, summary, users: 'People who share a household.', outOfScope: ['Bank connections', 'Currencies other than one'], stack: 'Node and SQLite', contract: '', runtime: { surface: 'web' as const, install: '', build: '', test: 'node --test', start: 'node server.js', health: '/' },
  capabilities: map.capabilities.map((c) => ({ id: c.id, title: c.title, summary: String(c.data['summary']), claims: c.claims.map((x) => ({ id: x.id, statement: x.title, importance: 'must' as const })) })),
  tasks: [], decisions: [], risks: ['Two people adding at once could race on the total.'],
})
const brief = { summary: 'A small web app for flatmates to record shared costs and settle up.', problem: 'The spreadsheet is always out of date and nobody trusts the totals.', users: 'Four people sharing a flat.', success: ['Adding a cost takes under ten seconds', 'Everyone agrees on the balances'], assumptions: ['One currency'], constraints: ['Runs on a machine in the flat'] }

const flatMap = product('flat', flat), liveMap = product('shed', live)
const task = (id: string, title: string, status: string, claims: string[], dependsOn: string[], attempts: number, lastFailure?: string) =>
  node('flat', id, 'task', title, status, { id, title, instructions: `${title}. Keep the public contract as written in the blueprint.`, claims, dependsOn, owns: [`src/${id}/`], attempts, ...(status === 'done' ? { commit: sha('b7d2') } : {}), ...(lastFailure ? { lastFailure } : {}) })
const session = (id: string, role: any, status: any, costUsd: number, summary: string) => ({ id, project: 'flat', run: 'run-1', step: null, role, model: 'claude:sonnet', status, started: now - 40 * min, ended: status === 'running' ? null : now - 30 * min, inputTokens: 48210, outputTokens: 6120, costUsd, summary })

const views: Record<string, ProjectView> = {
  flat: view('flat', 'Flatshare', 'An app where my flatmates and I record shared expenses and see who owes what', 'building', flatMap, {
    brief, blueprint: bp('Flatshare', 'Record shared expenses and see who owes what.', flatMap), hasDesign: true,
    attention: [{ kind: 'failed', title: 'A build task failed twice', detail: 'Validating expense amounts did not pass its check.', run: 'run-2', since: now - 20 * min }],
    findings: [node('flat', 'f1', 'finding', 'Settling debts with few payments', 'recorded', { url: 'https://en.wikipedia.org/wiki/Debt_settlement', insight: 'Greedy matching of the largest creditor and debtor needs at most one payment fewer than the number of people.', implication: 'Good enough for a flat; no solver needed.' })],
    decisions: [node('flat', 'd1', 'decision', 'Where data lives', 'accepted', { title: 'Where data lives', choice: 'SQLite on the flat server', reason: 'One writer, simple backup.', alternatives: 'A hosted database, or a shared spreadsheet.' })],
    tasks: [task('store', 'Store expenses', 'done', ['expenses.add', 'expenses.total', 'expenses.remove'], [], 1), task('validate', 'Validate expense amounts', 'failed', ['expenses.invalid'], ['store'], 2, 'not ok 1 - empty amount is refused\n  expected: 422\n  actual: 201'), task('balances', 'Compute balances', 'done', ['balances.equal'], ['store'], 1), task('settle', 'Suggest settle-up payments', 'running', ['balances.settle', 'balances.history'], ['balances'], 1)],
    issues: [node('flat', 'i1', 'issue', 'No rate limit on adding expenses', 'open', { source: 'security' as const, severity: 'medium' as const, detail: 'A script on the network could fill the database.', file: 'src/store/api.js' })],
    lessons: [node('flat', 'l1', 'lesson', 'Refuse empty numbers explicitly', 'recorded', { text: 'Number("") is 0 in JavaScript, so check for an empty string before converting.', scope: 'project' as const })],
    gates: [{ id: 'correctness', mandatory: true, state: 'fail', detail: '1 claim refuted, 1 stale, 3 unproven.', commit: sha('b7d2') }, { id: 'build', mandatory: true, state: 'pass', detail: 'Install, build and the product’s own tests passed.', commit: sha('b7d2') }, { id: 'security', mandatory: true, state: 'not-evaluated', detail: 'Runs when the build is complete.', commit: null }],
    runs: [{ id: 'run-1', project: 'flat', workflow: 'build', status: 'running', input: {}, waitingFor: null, wakeAt: null, error: null, created: now - hour, updated: now }, { id: 'run-2', project: 'flat', workflow: 'validate-amounts', status: 'failed', input: {}, waitingFor: null, wakeAt: null, error: 'The check for “An expense with no amount is refused” failed after 2 attempts.', created: now - 50 * min, updated: now - 20 * min }],
    sessions: [session('s1', 'builder', 'running', 0.41, ''), session('s2', 'qa', 'done', 0.22, 'Wrote 8 checks from the blueprint.')],
    usage: { costUsd: 1.37, inputTokens: 402000, outputTokens: 51000, byRole: [{ role: 'builder', costUsd: 0.84, sessions: 3 }, { role: 'qa', costUsd: 0.22, sessions: 1 }, { role: 'architect', costUsd: 0.31, sessions: 1 }] },
  }),
  shed: view('shed', 'Tool shed', 'Track who on the allotment has borrowed which tool', 'live', liveMap, {
    liveUrl: `http://127.0.0.1:${LIVE}/`, blueprint: bp('Tool shed', 'Lend and return the allotment’s shared tools.', liveMap),
    releases: [node('shed', 'r2', 'release', 'Version 2', 'live', { version: 2, commit: sha('e91b'), url: `http://127.0.0.1:${LIVE}/`, notes: 'Added search.' }), node('shed', 'r1', 'release', 'Version 1', 'previous', { version: 1, commit: sha('77aa'), url: null, notes: 'First release.' })],
    changes: [node('shed', 'c1', 'change', 'Remind borrowers after two weeks', 'planning', {})],
    gates: [{ id: 'correctness', mandatory: true, state: 'pass', detail: 'All required claims proven at release.', commit: sha('e91b') }, { id: 'accessibility', mandatory: false, state: 'pass', detail: 'No serious violations found.', commit: sha('e91b') }],
    usage: { costUsd: 2.08, inputTokens: 700000, outputTokens: 90000, byRole: [{ role: 'builder', costUsd: 2.08, sessions: 6 }] },
  }),
  bread: view('bread', 'Bake planner', 'Plan sourdough bakes backwards from when I want to eat', 'discovery', product('bread', []), {
    attention: [{ kind: 'questions', title: '2 questions are waiting', detail: 'The blueprint starts once they are answered.', since: now - 5 * min }],
    questions: [
      { id: 'q1', question: 'Should it remember your kitchen temperature?', why: 'Rise times change a great deal with temperature, so this decides how the schedule is calculated.', options: ['Ask each time', 'Remember the last value', 'Read a sensor'], recommended: 'Remember the last value' },
      { id: 'q2', question: 'Who else will use it?', why: 'More than one person means accounts and separate starters.', options: ['Just me', 'My household'], recommended: 'Just me' },
    ],
  }),
  garden: view('garden', 'Seed ledger', 'Keep track of which seeds I have and when to sow them', 'blueprint', product('garden', []), {
    attention: [{ kind: 'approve-blueprint', title: 'The blueprint is ready', detail: 'Building starts when you approve it.', since: now - 9 * min }],
    blueprint: bp('Seed ledger', 'Know what seeds you have and what to sow this month.', product('garden', [['sow', 'See what to sow now', 'A monthly list.', [['sow.month', 'The front page lists the packets whose sowing window includes this month', 'unproven'], ['sow.expired', 'Packets past their year are marked', 'unproven']]]])),
  }),
}
// A change to the live product that waits for approval: one claim reworded, one added, one dropped.
const next = bp('Tool shed', 'Lend and return the allotment’s shared tools, with reminders.', liveMap)
const loans = next.capabilities[0]!.claims
loans[1] = { ...loans[1]!, statement: 'Returning a tool makes it available again and clears its reminder' }
loans.splice(2, 1, { id: 'loans.remind', statement: 'A tool out for more than two weeks is marked as overdue', importance: 'must' })
if (process.env['PROPOSAL']) Object.assign(views['shed']!, { proposal: next, attention: [{ kind: 'approve-blueprint', title: 'This change alters what the product already promises', detail: 'Read it before it is built.', node: 'proposal', since: now - min }] })
const protos = new Map<number, string>([[1, PROTO.replace('class="total"', 'style="font-size:24px"')], [2, PROTO]])
function saveDesign(html: string, note: string) {
  const version = design.version + 1, url = `/prototype/flat/${version}/dev`
  protos.set(version, html)
  Object.assign(design, { version, url, note, approved: false, versions: [...design.versions, { version, note, ts: Date.now(), author: 'owner', url }], tokens: design.tokens.map((t) => ({ ...t, value: html.match(new RegExp(`${t.name}:([^;}]+)`))?.[1] ?? t.value })) })
}
const events: FactoryEvent[] = []
const emit = (project: string, type: string, data: Record<string, unknown>, ago: number, run: string | null = null, actor = 'factory') => events.push({ seq: events.length + 1, project, ts: now - ago, type, actor, run, data })
emit('flat', 'project.created', { name: 'Flatshare' }, 5 * hour)
emit('flat', 'run.running', { workflow: 'build' }, hour, 'run-1')
emit('flat', 'step.started', { key: 'task:store', attempt: 1 }, hour, 'run-1')
emit('flat', 'step.done', { key: 'task:store', attempt: 1 }, 45 * min, 'run-1')
emit('flat', 'evidence.pass', { subject: 'expenses.total', kind: 'claim', commit: sha('b7d2') }, 44 * min)
emit('flat', 'evidence.fail', { subject: 'expenses.invalid', kind: 'claim', commit: sha('b7d2') }, 22 * min)
emit('flat', 'run.failed', { workflow: 'validate-amounts', error: 'A check failed twice.' }, 20 * min, 'run-2')
emit('flat', 'proof.expired', { claims: ['expenses.remove'], reason: 'you saved src/store/api.js' }, 12 * min)
emit('flat', 'step.started', { key: 'task:settle', attempt: 1 }, 4 * min, 'run-1')
emit('flat', 'task.running', { id: 'settle', title: 'Suggest settle-up payments' }, 4 * min)

const state = (): StateView => ({
  projects: Object.values(views).map((v) => ({ project: v.project, counts: v.map.counts, phase: v.phase, activity: v.activity, attention: v.attention as Attention[], liveUrl: v.liveUrl, costUsd: v.usage.costUsd })),
  capacity: { fiveHour: 0.42, sevenDay: 0.18, resetsAt: now + 3 * hour, at: now - 2 * min }, models: ['claude:sonnet'], owner: { home: '/home/owner' },
})

const FILES: Record<string, string> = {
  'package.json': '{\n  "name": "flatshare",\n  "type": "module"\n}\n',
  'README.md': '# Flatshare\n',
  'src/store/api.js': "import { db } from './db.js'\n\n// Totals are in pence, so no rounding drift.\nexport function addExpense({ what, amount }) {\n  if (!what) throw new Error('say what it was')\n  return db.insert({ what, amount: Math.round(amount * 100) })\n}\n",
  'src/store/db.js': 'export const db = { insert: (row) => row }\n',
  'server.js': "import { createServer } from 'node:http'\n",
}
let shot: Buffer | null = null
const terminals = new Map<string, ServerResponse>()

const json = (res: ServerResponse, body: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
const read = async (req: IncomingMessage) => { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {} }
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' data: blob: http://127.0.0.1:*; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }

async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
  const p = url.pathname.slice(5).split('/'), m = req.method
  if (!req.headers.authorization) return json(res, { error: 'Missing token.' }, 401)
  if (p[0] === 'state') return json(res, state())
  if (p[0] === 'stream') { res.writeHead(200, { 'content-type': 'application/x-ndjson' }); res.write('{"type":"ping"}\n'); const t = setInterval(() => res.write('{"type":"ping"}\n'), 15000); res.on('close', () => clearInterval(t)); return }
  if (p[0] === 'terminals') {
    const out = terminals.get(p[1]!)
    if (p[2] === 'output') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.write('fixture shell (echo only)\r\n$ '); terminals.set(p[1]!, res); return }
    if (p[2] === 'input') { const { data } = await read(req); out?.write(data === '\r' ? '\r\n$ ' : data) }
    else if (p[2] === 'resize') console.log('resize', JSON.stringify(await read(req)))
    else { out?.end(); terminals.delete(p[1]!) }
    return json(res, {})
  }
  if (p[0] === 'runs') return json(res, {})
  if (p[0] !== 'projects') return json(res, { error: 'No such route.' }, 404)
  if (!p[1]) return json(res, views['flat']!.project)
  const v = views[p[1]]
  if (!v) return json(res, { error: 'There is no project with that name.' }, 404)
  const claims = v.map.capabilities.flatMap((c) => c.claims.map((x) => ({ ...x, capability: c.title })))
  switch (p[2]) {
    case undefined: if (m === 'PATCH') { Object.assign(v.project, await read(req)); return json(res, v.project) } return json(res, v)
    case 'events': return json(res, events.filter((e) => e.project === p[1]))
    case 'logs': return json(res, { text: 'listening on $PORT\nGET / 200 3ms\nPOST /loans 201 11ms\nGET /tools?q=spade 200 2ms\n' })
    case 'claims': {
      const c = claims.find((x) => x.id === decodeURIComponent(p[3]!))
      if (!c) return json(res, { error: 'There is no such claim.' }, 404)
      const tasks = v.tasks.filter((t) => t.data.claims.includes(c.id))
      const trace: ClaimTrace = { claim: c, state: c.state, capability: c.capability, tasks, files: tasks.length ? ['src/store/api.js', 'src/store/db.js'] : [], releases: [], evidence: evidence(v.project.id, c.id, c.state), checkSource: c.state === 'unproven' ? null : "test('total updates', async ({ page }) => {\n  await page.goto(BASE)\n  await page.fill('[aria-label=\"Amount\"]', '42.50')\n  await page.click('text=Add expense')\n  await expect(page.locator('.total')).toHaveText('42.50')\n})\n" }
      return json(res, trace)
    }
    case 'artifacts': res.writeHead(200, { 'content-type': 'image/png' }); return res.end(shot ?? Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64'))
    case 'tree': return json(res, v.project.id === 'flat' ? Object.keys(FILES) : [])
    case 'file': if (m === 'PUT') { const b = await read(req); FILES[b.path] = b.content; return json(res, { commit: sha('c0de'), expired: ['expenses.add', 'expenses.total'] }) } { const f = url.searchParams.get('path')!; return f in FILES ? json(res, { content: FILES[f], binary: false }) : json(res, { error: 'There is no such file.' }, 404) }
    case 'commits': return p[3] ? json(res, { diff: 'diff --git a/src/store/api.js b/src/store/api.js\n--- a/src/store/api.js\n+++ b/src/store/api.js\n@@ -3,3 +3,4 @@\n export function addExpense({ what, amount }) {\n+  if (!what) throw new Error(\'say what it was\')\n-  return db.insert({ what, amount })\n }\n' }) : json(res, [{ sha: sha('b7d2'), ts: now - 45 * min, author: 'builder', subject: 'Store expenses in pence', files: 2 }, { sha: sha('11aa'), ts: now - 2 * hour, author: 'architect', subject: 'Start the repository', files: 4 }])
    case 'sessions': return json(res, { lines: [{ ts: now - 6 * min, text: 'Read src/store/api.js' }, { ts: now - 5 * min, text: 'Edited src/settle/plan.js' }, { ts: now - 4 * min, text: 'Ran node --test' }] })
    case 'design': {
      if (m === 'GET') return json(res, design)
      const body = await read(req)
      console.log('design', p[3], JSON.stringify(body))
      if (p[3] === 'edit') {
        let html = protos.get(design.version)!
        for (const [name, value] of Object.entries(body.tokens ?? {})) html = html.replace(new RegExp(`${name}:[^;}]+`), `${name}:${value}`)
        saveDesign(html, 'Changed by hand')
      }
      if (p[3] === 'restore') saveDesign(protos.get(body.version)!, `Restored version ${body.version}`)
      return json(res, p[3] === 'ask' ? { run: 'run-9' } : design)
    }
    case 'approve': {
      const body = await read(req)
      console.log('approve', p[1], JSON.stringify(body))
      if (body.what === 'design') design.approved = body.approved
      v.attention = v.attention.filter((x) => x.kind !== `approve-${body.what}`)
      if (body.what === 'blueprint' && body.approved && v.proposal) { v.blueprint = v.proposal; v.proposal = null }
      return json(res, { ok: true })
    }
    case 'releases': {
      console.log('rollback', p[3])
      for (const r of v.releases) r.status = r.id === p[3] ? 'live' : r.status === 'live' ? 'previous' : r.status
      return json(res, { ok: true })
    }
    case 'terminals': return json(res, { id: `t${terminals.size + 1}` })
    default: await read(req); return json(res, {})
  }
}

createServer((req, res) => {
  const url = new URL(req.url!, 'http://x')
  if (url.pathname.startsWith('/api/')) return void api(req, res, url).catch((e) => json(res, { error: String(e) }, 500))
  if (url.pathname.startsWith('/prototype/')) {
    // As the real server does: its own content policy, an opaque origin and the inspector inlined before the last </body>.
    const html = protos.get(Number(url.pathname.split('/')[3]))
    if (!html) return void res.writeHead(404).end()
    const inspector = readFileSync(join(DIST, 'inspector.js'), 'utf8').replace(/<\/script/gi, '<\\/script')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-ancestors 'self'" })
    return void res.end(html.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `<script>${inspector}</script></body>`))
  }
  const file = normalize(join(DIST, url.pathname === '/' ? 'index.html' : url.pathname))
  if (!file.startsWith(DIST) || !existsSync(file)) return void res.writeHead(404).end()
  void readFile(file).then((b) => { res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP }); res.end(b) })
}).listen(PORT, '127.0.0.1')

createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:16px system-ui;margin:0;padding:32px;color:#222}li{display:flex;justify-content:space-between;max-width:520px;padding:10px 0;border-bottom:1px solid #ddd}ul{padding:0}input{padding:8px;width:260px}</style><h1>Tool shed</h1><input placeholder="Search tools" aria-label="Search tools"><ul><li><span>Spade</span><span>Out with Priya</span></li><li><span>Hedge trimmer</span><span>Available</span></li><li><span>Wheelbarrow</span><span>Available</span></li></ul>`)
}).listen(LIVE, '127.0.0.1')

if (process.env['SHOT'] && existsSync(process.env['SHOT'])) shot = readFileSync(process.env['SHOT'])
console.log(`fixture on http://127.0.0.1:${PORT}/#token=dev`)
