import { spawn } from 'node:child_process'
import type { Ask, FactoryEvent } from '../kernel/types.ts'
import type { Store } from '../kernel/store.ts'
import { inbox, settle as decide } from './inbox.ts'
import { attention, type Deps } from './views.ts'

/** Something that can be done straight from a notification. */
export interface Offer {
  label: string
  act: () => void
}
/** Shows it, and gives back how to take it away again. */
export type Send = (title: string, body: string, offers: Offer[]) => (() => void) | void

export const desktop: Send = (title, body, offers) => {
  const child = spawn('notify-send', ['--app-name=Ptah', ...offers.map((o, i) => `--action=${i}=${o.label}`), '--', title, body], {
    stdio: ['ignore', offers.length ? 'pipe' : 'ignore', 'ignore'],
  })
  let out = ''
  child.on('error', () => {})
  child.stdout?.on('data', (x) => {
    out += x
  })
  child.on('close', () => {
    if (/^\d+\s*$/.test(out)) offers[Number(out)]?.act()
  })
  // notify-send takes its notification away when it is interrupted.
  return () => {
    child.kill('SIGINT')
  }
}
const plain = (t: string, max = 240) => {
  const s = t.replace(/[<>&\s]+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}\u2026` : s
}
/**
 * Tells the owner, away from the interface, when a project needs them or something has been delivered.
 * Each reason is told once. One open decision can be settled there and then, but only the way that is recommended:
 * whoever wants something else should see why. It goes away when it was decided elsewhere. Turned off with "notify": false in config.json.
 */
export function notify(d: Deps & { store: Store }, open: (route: string) => void, send: Send = desktop, pause = 600): () => void {
  const told = new Set<string>(),
    timers = new Map<string, NodeJS.Timeout>(),
    up = new Map<string, () => void>()
  const keys = (p: string) => attention(d, p).map((a) => ({ a, key: `${p} ${a.kind} ${a.run ?? a.node} ${a.since}` })),
    waiting = (p: string) => inbox(d).filter((x) => x.project === p && x.kind !== 'rule')
  for (const p of d.store.projects()) for (const { key } of keys(p.id)) told.add(key)
  const show = (title: string, body: string, offers: Offer[], as?: string) => {
    const away = send(
      plain(title),
      plain(body),
      offers.map((o) => ({ ...o, label: plain(o.label, 40) })),
    )
    if (as && away) {
      up.get(as)?.()
      up.set(as, away)
    }
  }
  const answers = (a: Ask): Offer[] => {
    const best = a.choices.find((c) => c.id === a.recommended)
    return best ? [{ label: best.label, act: () => void decide(d, a.project, a.id, best.id, '').catch(() => open('inbox')) }] : []
  }
  const look = (p: string) => {
    timers.delete(p)
    const project = d.store.project(p)
    if (!project || project.archived) return
    const asks = waiting(p),
      ids = new Set(asks.map((a) => `${p} ${a.id}`))
    for (const [id, away] of up)
      if (id.startsWith(`${p} `) && !ids.has(id)) {
        up.delete(id)
        away()
      }
    const fresh = keys(p).filter((x) => !told.has(x.key))
    for (const { key } of fresh) told.add(key)
    const only = fresh.length === 1 && asks.length === 1 ? asks[0]! : null
    if (only?.choices.length)
      return show(
        `${project.name}: ${only.title}`,
        [only.why, only.because].filter(Boolean).join(' '),
        [...answers(only), { label: 'Look at it', act: () => open('inbox') }],
        `${p} ${only.id}`,
      )
    for (const { a } of fresh) show(`${project.name}: ${a.title}`, a.detail, [{ label: 'Look at it', act: () => open('inbox') }])
  }
  const stop = d.store.subscribe((e: FactoryEvent) => {
    if (e.type === 'release.live' || e.type === 'change.sent') {
      const name = d.store.project(e.project)?.name ?? '',
        live = e.type === 'release.live'
      show(live ? `${name} is live` : `${name}: a branch is ready`, String(e.data.title ?? e.data.branch ?? ''), [
        { label: live ? 'Look at it' : 'Read it', act: () => open(`p/${e.project}/${live ? 'product' : 'changes'}`) },
      ])
    }
    if (/^(run|question|incident|design|proposal)\./.test(e.type) && !timers.has(e.project))
      timers.set(
        e.project,
        setTimeout(() => look(e.project), pause),
      )
  })
  return () => {
    stop()
    for (const t of timers.values()) clearTimeout(t)
    for (const away of up.values()) away()
  }
}
