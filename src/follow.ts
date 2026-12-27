import { dirname, resolve } from 'node:path'
import type { AgentSession, Attention, ChangeReport, FactoryEvent, ProjectCard, Run } from './kernel/types.ts'

/** How a program on this machine talks to the running factory, with the owner's token. */
export interface Door {
  api(method: string, path: string, body?: unknown): Promise<any>
  /** Every event of a product after one of them, until the signal ends it. */
  events(project: string, after: number, signal: AbortSignal): AsyncIterable<FactoryEvent>
}
export function door(base: string, token: string): Door {
  const headers = { authorization: `Bearer ${token}` },
    gone = () => {
      throw new Error('Factory is not running. Start it with: factory serve')
    }
  return {
    async api(method, path, body) {
      const r: Response = await fetch(`${base}/api${path}`, {
        method,
        headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }).catch(gone)
      const v: any = await r.json()
      if (!r.ok) throw new Error(v.error)
      return v
    },
    async *events(project, after, signal) {
      const r: Response = await fetch(`${base}/api/stream?project=${encodeURIComponent(project)}&after=${after}`, {
        headers,
        signal,
      }).catch((e) => (signal.aborted ? Promise.reject(e) : gone()))
      let rest = ''
      const text = new TextDecoder()
      for await (const b of r.body!) {
        rest += text.decode(b as Uint8Array, { stream: true })
        const lines = rest.split('\n')
        rest = lines.pop()!
        for (const l of lines) if (l && !l.startsWith('{"type":"ping"')) yield JSON.parse(l)
      }
    },
  }
}

/** The product that came from the repository a folder is in: the nearest one above it. */
export async function productAt(d: Door, folder: string): Promise<ProjectCard | null> {
  const all: ProjectCard[] = (await d.api('GET', '/state')).projects
  for (let at = resolve(folder); ; at = dirname(at)) {
    const found = all.find((c) => !c.project.archived && c.project.settings.source?.path === at)
    if (found) return found
    if (dirname(at) === at) return null
  }
}

/** Takes the newest commits of the owner in, and asks for a change on top of them. */
export async function begin(d: Door, project: string, request: string): Promise<{ run: string; after: number }> {
  await d.api('POST', `/projects/${project}/sync`, {})
  const last: FactoryEvent[] = await d.api('GET', `/projects/${project}/events?limit=1`)
  const { run } = await d.api('POST', `/projects/${project}/changes`, { request })
  return { run, after: last.at(-1)?.seq ?? 0 }
}

const WHO: Record<string, string> = {
  builder: 'engineer',
  qa: 'tester',
  reviewer: 'reviewer',
  referee: 'referee',
  architect: 'architect',
  historian: 'notes',
  helper: 'helper',
}
const line = (s: unknown, n = 150) => {
  const t = String(s ?? '')
    // What an agent says may hold control characters, and a terminal would obey them.
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}
/** What one event says to somebody who watches, or nothing. */
export function told(e: FactoryEvent): string | null {
  const x = e.data as Record<string, any>,
    who = (WHO[x.role] ?? x.role ?? '').padEnd(9)
  if (e.type === 'agent.started') return `${who} starts (${line(x.model).replace('claude:', '')})`
  if (e.type === 'agent.activity') return `${who} ${line(x.text)}`
  if (e.type === 'agent.told') return `you       ${line(x.text)}`
  if (e.type === 'agent.failed') return `${who} stopped: ${line(x.summary)}`
  if (e.type === 'referee.verdict')
    return `referee   ${line(`the ${x.fault === 'check' ? 'test' : x.fault} was wrong: ${x.reason ?? x.claim}`)}`
  if (e.type === 'task.rejected') return `factory   sent back: ${line(x.reason ?? x.title)}`
  if (e.type === 'change.sent') return `factory   branch ${line(x.branch)}`
  if (e.type === 'run.waiting') return 'factory   waits for you'
  if (e.type === 'run.parked') return `factory   pauses: ${line(x.reason)}`
  return null
}

/** Follows one run until it ends or waits for the owner. */
export async function follow(
  d: Door,
  project: string,
  run: string,
  after: number,
  say: (text: string, e: FactoryEvent) => void,
  signal: AbortSignal,
): Promise<Run['status']> {
  const over = new AbortController(),
    any = AbortSignal.any([signal, over.signal])
  try {
    for await (const e of d.events(project, after, any)) {
      if (e.run !== run) continue
      const t = told(e)
      if (t) say(t, e)
      const end = /^run\.(done|failed|cancelled|waiting)$/.exec(e.type)
      if (end) return end[1] as Run['status']
    }
    throw new Error('Factory stopped. Work goes on when it is started again')
  } finally {
    over.abort()
  }
}

/** The agent that owns the work of a run now, which is the one that a message is for. */
export async function working(d: Door, project: string, run: string): Promise<AgentSession | null> {
  const all: AgentSession[] = (await d.api('GET', `/projects/${project}`)).sessions.filter(
    (s: AgentSession) => s.run === run && s.status === 'running',
  )
  return all.find((s) => s.role === 'builder' && !s.parent) ?? all.at(-1) ?? null
}

/** Whoever built it says a last word after the work is accepted. What it cost is only known once they are done. */
export async function settled(d: Door, project: string, run: string, ms = 60_000): Promise<boolean> {
  for (const end = Date.now() + ms; ; await new Promise((ok) => setTimeout(ok, 500))) {
    if (!(await working(d, project, run))) return true
    if (Date.now() > end) return false
  }
}

/** What came of a run, in plain text: the branch, what was tried, what was caught, what to read first. */
export async function outcome(d: Door, project: string, run: string): Promise<string> {
  const v = await d.api('GET', `/projects/${project}`),
    r: Run | undefined = v.runs.find((x: Run) => x.id === run)
  if (!r) throw new Error('There is no such work')
  if (r.status === 'failed') return `It could not be finished: ${line(r.error, 1500)}`
  if (r.status === 'waiting') {
    const ask: Attention | undefined = v.attention.find((a: Attention) => a.run === run) ?? v.attention[0]
    return `It waits for the owner${ask ? `: ${line(ask.title)}. ${line(ask.detail, 400)}` : ''}\nOnly the owner decides that: factory approve ${project}, or factory open`
  }
  const change = String(r.input['change'] ?? '')
  if (r.status !== 'done' || !change) return `It is ${r.status}.`
  const c: ChangeReport = await d.api('GET', `/projects/${project}/changes/${change}`),
    node = v.changes?.find?.((x: any) => x.id === change),
    branch = node?.data?.branch as string | undefined,
    base = v.project.settings.source?.branch
  const met = c.promises.filter((x) => x.state === 'proven').length,
    out = [`${c.title}: ${c.status}`]
  if (branch) out.push('', `Branch     ${branch}`, `Read it    git diff ${base}...${branch}`, `Take it    git merge ${branch}`)
  if (c.version) out.push(`Version    ${c.version}`)
  out.push('', `New requirements met: ${met} of ${c.promises.length}. Older ones that still hold: ${c.kept}.`)
  for (const x of c.promises) out.push(`  ${x.state === 'proven' ? 'met    ' : `${x.state}`.padEnd(7)}  ${line(x.title, 200)}`)
  if (c.undone.length) {
    out.push('', 'No longer met since commits that did not come from Factory. This change leaves them alone:')
    for (const x of c.undone) out.push(`  - ${line(x.title, 200)}`)
    out.push('Say so if you want them back, for example: factory do "Make these hold again"')
  }
  if (c.caught.length) {
    out.push('', 'Caught and put right before it reached you:')
    for (const x of c.caught.slice(0, 8)) out.push(`  - ${line(x.title, 200)}`)
  }
  if (c.risk?.reading.length) {
    out.push('', 'Read these first:')
    for (const x of c.risk.reading.slice(0, 5)) out.push(`  ${x.file}${x.untried ? `  (never ran in a test: ${line(x.untried, 80)})` : ''}`)
  }
  out.push(
    '',
    `${c.seconds === null ? '' : `${Math.round(c.seconds)} s, `}$${c.costUsd.toFixed(2)}${(await settled(d, project, run, 0)) ? '' : ' so far, somebody is still finishing'}`,
  )
  return out.join('\n')
}
