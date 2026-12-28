import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import type { Expected, Fitness } from '../kernel/types.ts'
import { exec } from '../sandbox/sandbox.ts'
import { pieces } from './time.ts'
import type { Deps } from './views.ts'

const run = (cmd: string, args: string[]) =>
  new Promise<{ code: number; out: string }>((ok) => {
    let out = ''
    const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000 })
    c.stdout.on('data', (b) => (out += b))
    c.on('error', () => ok({ code: 1, out }))
    c.on('exit', (x) => ok({ code: x ?? 1, out }))
  })
/** What this computer needs before the factory can work on it, and what to do about what is missing. */
export async function fitness(home: string, key = false): Promise<Fitness[]> {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const has = (path: string, what: string, cure: string): Fitness => ({ what, ok: existsSync(path), cure })
  const [box, claude] = await Promise.all([
    exec({ workspace: home, mode: 'read' }, ['/usr/bin/true'], { timeoutMs: 10_000 }).catch((e) => ({ code: 1, output: String(e) })),
    run('claude', ['auth', 'status']),
  ])
  // The answer also names the account; only whether somebody is signed in is read.
  const signed = /"loggedIn"\s*:\s*true/.test(claude.out),
    installed = claude.code === 0 || !!claude.out || (await run('claude', ['--version'])).code === 0
  return [
    { what: 'Node 26 or newer', ok: Number(process.versions.node.split('.')[0]) >= 26, cure: 'Install Node 26' },
    has('/usr/bin/git', 'Git', 'Install the package git'),
    has('/usr/bin/bwrap', 'Bubblewrap, which keeps agents apart from your files', 'Install the package bubblewrap'),
    has('/usr/bin/systemd-run', 'systemd, which runs your products', 'Ptah needs a Linux system with systemd'),
    has('/usr/bin/python3', 'Python 3, for the terminal', 'Install the package python3'),
    has('/opt/brave.com/brave/brave', 'Brave, in which products are tried', 'Install Brave from brave.com'),
    { what: 'The sandbox starts', ok: box.code === 0, cure: box.output.slice(0, 200) || 'Run ptah doctor in a terminal' },
    { what: 'Claude Code', ok: installed, cure: 'Install Claude Code' },
    // Claude Code refuses to write below its own folder, so no agent could do its work there.
    {
      what: 'A folder that agents may write in',
      ok: !resolve(home).split(sep).includes('.claude'),
      cure: 'Set FACTORY_HOME to a folder that is not inside .claude',
    },
    {
      what: 'Signed in to Claude',
      ok: key || signed || !!process.env.ANTHROPIC_API_KEY,
      cure: 'Run claude in a terminal and sign in',
    },
  ]
}

/** The middle of what comparable work cost and took here. Fewer than three pieces of it say nothing. */
export function expected(d: Deps): { first: Expected | null; change: Expected | null } {
  const s = d.store,
    of = { first: [] as [number, number][], change: [] as [number, number][] }
  for (const p of s.projects()) {
    const by = new Map<string, { kind: 'first' | 'change'; cost: number; spans: { started: number; ended: number | null }[] }>()
    const done = new Set(
      s
        .nodes(p.id, 'change')
        .filter((c) => c.status === 'delivered')
        .map((c) => c.id),
    )
    for (const r of d.engine.runs(p.id)) {
      const id = r.input['change'],
        kind = r.workflow === 'create' && r.status === 'done' ? 'first' : typeof id === 'string' && done.has(id) ? 'change' : null
      if (!kind) continue
      const at = kind === 'first' ? r.id : String(id),
        x = by.get(at) ?? { kind, cost: 0, spans: [] }
      by.set(at, x)
      for (const w of s.all('SELECT started, ended, cost c FROM sessions WHERE project=? AND run=?', p.id, r.id)) {
        x.cost += Number(w.c)
        if (w.ended) x.spans.push({ started: Number(w.started), ended: Number(w.ended) })
      }
    }
    for (const x of by.values())
      if (x.cost > 0 && x.spans.length) of[x.kind].push([x.cost, pieces(x.spans, Date.now()).reduce((n, [a, b]) => n + (b - a) / 1000, 0)])
  }
  const middle = (all: [number, number][]): Expected | null => {
    if (all.length < 3) return null
    const at = (i: 0 | 1, q: number) => {
      const v = all.map((x) => x[i]).sort((a, b) => a - b)
      return v[Math.round((v.length - 1) * q)]!
    }
    return { of: all.length, costUsd: [at(0, 0.25), at(0, 0.75)], seconds: [at(1, 0.25), at(1, 0.75)] }
  }
  return { first: middle(of.first), change: middle(of.change) }
}
