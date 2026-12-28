import type {
  Caught,
  Goes,
  Harm,
  LessonData,
  Policy,
  Practice,
  Role,
  Rule,
  Station,
  StationDetail,
  TaskData,
  Wording,
} from '../kernel/types.ts'
import { STEPS, type Ways, type Workforce } from '../factory/workforce.ts'
import { systemFor } from '../factory/roles.ts'
import type { Deps } from './views.ts'

const CATCHES: Partial<Record<Station['id'], Caught['by'][]>> = {
  build: ['build'],
  try: ['check'],
  review: ['reader', 'security', 'design', 'scan'],
}
const named = (spec: string) => (spec.split(':').pop() ?? spec).split('@')[0]!
const HARMS: Harm[] = ['access', 'stored', 'outside', 'relied', 'behaviour', 'looks'],
  GOES: Goes[] = ['always', 'proven', 'ask']

/** How products are made here: where the owner is asked, which rules hold, and what each part has done so far. Counted over all products. */
export function practice(d: Deps & { workforce: Workforce }): Practice {
  const { store: s, factory } = d,
    projects = s.projects(),
    ways = s.setting<Ways>('ways', {}),
    caught = projects.flatMap((p) => s.nodes<TaskData>(p.id, 'task').flatMap((t) => (t.data.caught ?? []).map((c) => ({ c, p, t }))))
  const sessions = s.all("SELECT role, model, started, ended, cost c FROM sessions WHERE status='done' AND project<>''") as {
    role: Role
    model: string
    started: number
    ended: number | null
    c: number
  }[]
  const stations = (Object.entries(STEPS) as [Station['id'], Role[]][]).map(([id, roles]): Station => {
    const mine = sessions.filter((x) => roles.includes(x.role)),
      took = mine.flatMap((x) => (x.ended ? [(x.ended - x.started) / 1000] : [])).sort((a, b) => a - b),
      models = new Map<string, number>()
    for (const x of mine) {
      const m = named(x.model)
      models.set(m, (models.get(m) ?? 0) + 1)
    }
    const releases = projects.reduce((n, p) => n + s.nodes(p.id, 'release').length, 0),
      tries = Number(s.get("SELECT count(*) n FROM evidence WHERE kind='claim'")!.n)
    return {
      id,
      times: id === 'release' ? releases : id === 'watch' ? tries : mine.length,
      seconds: Math.round(took[Math.floor(took.length / 2)] ?? 0),
      costUsd: mine.reduce((n, x) => n + x.c, 0),
      // Who does it from now on comes first. Who did it most before is history.
      models: [
        ...new Set([...roles.map((r) => named(d.workforce.fits('', r).spec)), ...[...models].sort((a, b) => b[1] - a[1]).map(([m]) => m)]),
      ],
      caught: caught.filter((x) => CATCHES[id]?.includes(x.c.by)).length,
      own: ways[id]?.at(-1)?.text || null,
    }
  })
  const rules = factory.rules().map((r): Rule => {
    const held = caught.filter((x) => x.c.rule === r.id),
      last = held.at(-1)
    return {
      id: r.id,
      title: r.title,
      text: r.data.text,
      by: r.by ?? 'learned',
      from: projects.find((p) => p.id === r.from)?.name ?? null,
      at: r.at ?? null,
      caught: held.length,
      last: last ? { project: last.p.name, what: last.c.title } : null,
    }
  })
  const looked: Practice['looked'] = {}
  for (const e of s.all("SELECT data FROM events WHERE type='step.looked' ORDER BY seq")) {
    const x = JSON.parse(String(e.data)),
      o = (looked[x.step] ??= { times: 0, found: 0, stopped: 0, last: '' })
    o.times++
    o.found += x.found
    o.stopped += x.stopped
    o.last = x.summary
  }
  return {
    ways: factory.own.ways(),
    looked,
    policy: factory.policy,
    stations,
    rules,
    proposals: projects.reduce(
      (n, p) => n + s.nodes<LessonData>(p.id, 'lesson').filter((l) => l.status === 'candidate' && l.data.about === 'product').length,
      0,
    ),
    products: projects.filter((p) => !p.archived).length,
  }
}
/** One step opened: who does it with which words, and what happened under each wording the owner gave it. */
export function station(d: Deps & { workforce: Workforce }, id: string): StationDetail | null {
  if (!Object.hasOwn(STEPS, id)) return null
  const { store: s } = d,
    step = id as Station['id'],
    roles = STEPS[step],
    given = s.setting<Ways>('ways', {})[step] ?? []
  const mine = roles.length
    ? (s.all(
        `SELECT started, ended, cost c FROM sessions WHERE status='done' AND project<>'' AND role IN (${roles.map(() => '?').join()})`,
        ...roles,
      ) as { started: number; ended: number | null; c: number }[])
    : []
  const wordings = [{ text: '', at: null as number | null }, ...given].map((w, i): Wording => {
    const from = w.at ?? 0,
      until = given[i]?.at ?? null,
      now = mine.filter((x) => x.started >= from && (until === null || x.started < until)),
      took = now.flatMap((x) => (x.ended ? [(x.ended - x.started) / 1000] : [])).sort((a, b) => a - b)
    return {
      text: w.text,
      at: w.at,
      until,
      times: now.length,
      seconds: Math.round(took[Math.floor(took.length / 2)] ?? 0),
      costUsd: now.reduce((n, x) => n + x.c, 0),
      back:
        step === 'build'
          ? Number(
              s.get(
                "SELECT count(*) n FROM events WHERE type='task.rejected' AND ts >= ? AND ts < ?",
                from,
                until ?? Number.MAX_SAFE_INTEGER,
              )!.n,
            )
          : 0,
    }
  })
  return {
    id: step,
    wordings,
    roles: roles.map((role) => {
      const f = d.workforce.fits('', role)
      return {
        role,
        model: f.spec,
        why: f.why,
        fits: (
          [
            ['light', { words: 1 }],
            ['usual', {}],
            ['heavy', { whole: true }],
          ] as const
        ).map(([weight, facts]) => {
          const model = d.workforce.fits('', role, facts).spec,
            own = d.workforce.outcomes().filter((o) => o.role === role && o.weight === weight && o.spec === model)
          return { weight, model, tried: own.length, held: own.filter((o) => o.held).length }
        }),
        says: systemFor(role),
      }
    }),
  }
}
/** The owner's words for a step from now on. Work that is under way keeps the ones it began with. */
export function reword(d: Deps & { workforce: Workforce }, id: string, text: unknown): StationDetail {
  const now = station(d, id)
  if (!now) throw new Error('There is no such step')
  if (!now.roles.length) throw new Error('Nobody works on this step, so there is nobody to tell')
  if (typeof text !== 'string' || text.length > 4000) throw new Error('At most 4000 characters')
  const ways = d.store.setting<Ways>('ways', {}),
    had = ways[now.id] ?? []
  if (text.trim() !== (had.at(-1)?.text ?? ''))
    d.store.setSetting('ways', { ...ways, [now.id]: [...had, { text: text.trim(), at: Date.now() }].slice(-50) })
  return station(d, id)!
}
/** Keeps of what the interface sent only what can be meant. */
export function readPolicy(b: any, now: Policy): Policy {
  const release = { ...now.release }
  for (const h of HARMS) if (GOES.includes(b?.release?.[h])) release[h] = b.release[h]
  const on = (k: 'questions' | 'plan' | 'design') => (typeof b?.[k] === 'boolean' ? (b[k] as boolean) : now[k])
  return { questions: on('questions'), plan: on('plan'), design: on('design'), release }
}
