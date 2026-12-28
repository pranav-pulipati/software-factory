import { OWNER, type Me } from './people.ts'
import type { FactoryEvent, Flow, FlowLine, FlowRow, FlowWho, Role } from '../kernel/types.ts'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { brief } from '../kernel/text.ts'
import { inbox } from './inbox.ts'
import type { Deps } from './views.ts'

/** What each agent did, in words of our own. Those who only help another one are left out. */
const DID: Partial<Record<Role, string>> = {
  researcher: 'Looked at what there is already',
  architect: 'Planned it',
  designer: 'Drew the pages',
  builder: 'Built it',
  engineer: 'Built the second half',
  qa: 'Wrote the tests',
  referee: 'Judged a test that failed',
  reviewer: 'Read the code',
  security: 'Looked for ways to break in',
  'design-review': 'Looked at the pages',
}
const DOES: Partial<Record<Role, string>> = {
  researcher: 'Looking at what there is already',
  architect: 'Planning',
  designer: 'Drawing the pages',
  builder: 'Building',
  engineer: 'Building the second half',
  qa: 'Writing the tests',
  referee: 'Judging a test that failed',
  reviewer: 'Reading the code',
  security: 'Looking for ways to break in',
  'design-review': 'Looking at the pages',
}
const YOU: FlowWho = { kind: 'you', name: 'You' },
  FACTORY: FlowWho = { kind: 'factory', name: 'Ptah' },
  FIRST = 'first',
  MOST = 80
const change = (id: string) => /^change-\d+/.exec(id)?.[0] ?? null

/** Who works on what in one product: a line for each piece of work, what happened on it, and what waits for the owner. All of it is from the record; people are those whose names are on commits and issues. */
export async function flow(d: Deps, p: string, me: Me = OWNER): Promise<Flow> {
  const owner: FlowWho = me.may === 'own' ? YOU : { kind: 'person', name: 'Owner' },
    person = (e: FactoryEvent): FlowWho =>
      typeof e.data['who'] !== 'string' ? owner : e.data['whoId'] === me.id ? YOU : { kind: 'person', name: e.data['who'] }
  const { store: s, engine } = d,
    runs = engine.runs(p),
    project = s.project(p)!,
    of = new Map(
      runs.map((r) => [r.id, r.workflow === 'create' ? FIRST : typeof r.input['change'] === 'string' ? r.input['change'] : null]),
    )
  const rows: FlowRow[] = [],
    lines = new Map<string, FlowLine>(),
    nodes = s.nodes<{ issue?: { number: number; url: string; by: string }; ticket?: { by: string } }>(p, 'change')
  if ([...of.values()].includes(FIRST)) {
    const r = runs.find((x) => x.workflow === 'create')!
    lines.set(FIRST, { id: FIRST, title: 'The first version', from: r.created, to: null, state: 'open', now: null })
    rows.push({ at: r.created, line: FIRST, kind: 'asked', who: owner, what: brief(project.idea), session: null, commit: null })
  }
  for (const n of nodes) {
    lines.set(n.id, { id: n.id, title: brief(n.title), from: n.created, to: null, state: 'open', now: null })
  }
  // A version that is started again after a restart is not a new one.
  const out = new Set<string>()
  for (const e of s.events(p, 0, 1e6)) {
    const id = String(e.data['id'] ?? '')
    if (e.type === 'change.requested' && lines.has(id)) {
      const issue = ((x) => x?.issue ?? x?.ticket)(nodes.find((n) => n.id === id)?.data)
      rows.push({
        at: e.ts,
        line: id,
        kind: 'asked',
        who: issue ? { kind: 'person', name: issue.by } : e.actor === 'owner' ? person(e) : FACTORY,
        what: lines.get(id)!.title,
        session: null,
        commit: null,
      })
    }
    if (e.type === 'task.rejected') {
      const line = change(id) ?? FIRST
      if (lines.has(line))
        rows.push({ at: e.ts, line, kind: 'back', who: FACTORY, what: 'Sent back to be put right', session: null, commit: null })
    }
    if (e.type === 'release.live' && !out.has(id)) {
      out.add(id)
      const line = (e.run && of.get(e.run)) || null,
        l = line ? lines.get(line) : undefined
      if (l && !l.to) {
        l.to = e.ts
        l.state = 'done'
      }
      rows.push({
        at: e.ts,
        line: l ? l.id : null,
        kind: 'released',
        who: FACTORY,
        what: `${String(e.data['title'] ?? 'A version')} is out`,
        session: null,
        commit: null,
      })
    }
  }
  const names = new Map(s.nodes<{ name?: string }>(p, 'claim').map((n) => [n.id, n.data.name ?? brief(n.title)])),
    named = (id: string) => `\u201c${names.get(id) ?? 'something taken out since'}\u201d`,
    verdicts = s.events(p, 0, 1e6).filter((e) => e.type === 'referee.verdict'),
    written = s.events(p, 0, 1e6).filter((e) => e.type === 'check.ready')
  /** What came of it, where the record says so: which test was judged, and who was wrong. */
  const came = (x: { run: string | null; role: Role; step: string | null; started: number; ended: number | null }) => {
    const until = (x.ended ?? 0) + 3000,
      within = (e: { run: string | null; ts: number }, from: number) => e.run === x.run && e.ts >= from && e.ts <= until
    if (x.role === 'referee') {
      const v = verdicts.filter((e) => within(e, x.started))
      if (v.length === 1)
        return v[0]!.data['fault'] === 'check'
          ? `Found the test of ${named(String(v[0]!.data['claim']))} wrong, not the work`
          : `Found the work wrong at ${named(String(v[0]!.data['claim']))}`
      if (v.length) return `Judged ${v.length} tests that failed`
    }
    if (x.role === 'qa') {
      if (x.step?.startsWith('show:')) return 'Took the pictures of before and after'
      const wrong = verdicts.find((e) => e.run === x.run && e.data['fault'] === 'check' && x.started - e.ts < 5000 && x.started >= e.ts),
        made = new Set(written.filter((e) => within(e, x.started)).map((e) => String(e.data['id']).replace(/^check:/, '')))
      if (wrong) return `Corrected the test of ${named(String(wrong.data['claim']))}`
      if (made.size === 1) return `Wrote the test of ${named([...made][0]!)}`
      if (made.size) return `Wrote ${made.size} tests`
    }
    if (x.role === 'reviewer' && x.step === 'talk') return 'Answered your question'
    return DID[x.role]!
  }
  const working = s.all('SELECT id, run, role, step, status, started, ended FROM sessions WHERE project=?', p) as {
    id: string
    run: string | null
    step: string | null
    role: Role
    status: string
    started: number
    ended: number | null
  }[]
  for (const x of working) {
    const l = lines.get((x.run && of.get(x.run)) || '')
    if (!l || !DID[x.role]) continue
    if (x.status === 'running') {
      if (!l.now || x.role === 'builder') l.now = { role: x.role, says: DOES[x.role]!, session: x.id }
      continue
    }
    // Whoever built it says its last word a little after the release; on the map the work comes before it.
    if (x.status === 'done' && x.ended)
      rows.push({
        at: l.to && x.started < l.to ? Math.min(x.ended, l.to - 1) : x.ended,
        line: l.id,
        kind: 'worked',
        who: { kind: 'agent', name: '', role: x.role },
        what: came(x),
        session: x.id,
        commit: null,
        took: x.ended - x.started,
      })
  }
  const waiting = inbox(d)
    .filter((a) => a.project === p && a.kind !== 'rule')
    .map((ask) => {
      const r = ask.id.startsWith('failed:')
        ? of.get(ask.id.slice(7))
        : (ask.change ?? of.get(runs.find((x) => x.status === 'waiting')?.id ?? ''))
      return { ask, line: r && lines.has(r) ? r : null }
    })
  for (const w of waiting) {
    const l = w.line ? lines.get(w.line)! : null
    if (l && l.state === 'open') l.state = w.ask.kind === 'failed' ? 'stopped' : 'waiting'
  }
  // Work that ended without a release: taken out again, or it made nothing new to bring out.
  for (const l of lines.values())
    if (l.state === 'open' && !runs.some((r) => of.get(r.id) === l.id && ['queued', 'running', 'waiting', 'parked'].includes(r.status))) {
      l.to = Math.max(l.from, ...rows.filter((r) => r.line === l.id).map((r) => r.at))
      l.state = nodes.find((n) => n.id === l.id)?.status === 'delivered' ? 'done' : 'stopped'
    }
  const repo = d.factory.repo(p),
    log = existsSync(join(repo.path, '.git')) ? await repo.log(MOST) : []
  for (const c of log)
    if (!/^(Ptah|Factory)\b/.test(c.author))
      rows.push({
        at: c.ts,
        line: null,
        kind: 'committed',
        who: { kind: 'person', name: c.author },
        what: c.subject,
        session: null,
        commit: c.sha,
      })
  rows.sort((a, b) => b.at - a.at)
  const shown = rows.slice(0, MOST),
    oldest = shown.at(-1)?.at ?? 0
  return {
    now: Date.now(),
    waiting,
    rows: shown,
    more: rows.length - shown.length,
    lines: [...lines.values()].filter((l) => l.to === null || l.to >= oldest),
    people: [...new Set(rows.filter((r) => r.who.kind === 'person').map((r) => r.who.name))],
  }
}
