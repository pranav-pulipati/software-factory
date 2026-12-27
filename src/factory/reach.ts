import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GraphNode } from '../kernel/types.ts'
import { Fatal, all, type StepInfo } from '../engine/engine.ts'
import { clear, writeInside } from '../sandbox/confine.ts'
import { Part } from './place.ts'
import { copyTree, harness, sideBySide } from './verify.ts'
import { keepRan, type Ran } from './spans.ts'
import { removedIn, riskOf, type Fault, type Touched } from './risk.ts'
import type { Checks } from './checks.ts'
import type { ReelStep, ReleaseData, TaskData, Was } from '../kernel/types.ts'

export interface Reached {
  sha: string
  at: number
  claims: Record<string, Ran>
}

export type Risk = ReturnType<typeof riskOf> & { followed: string | null }
/** Has the bundler of a copy say which file each part of the bundle came from. What ships is built as its builder wrote it. */
const MAPPED = `import { registerHooks } from 'node:module'
registerHooks({ load(url, context, next) { const r = next(url, context); return /\\/node_modules\\/esbuild\\/lib\\/main\\.js$/.test(url) && r.source ? { ...r, source: r.source + "\\n;{ const x = module.exports, on = (f) => (o) => f({ ...o, sourcemap: o?.sourcemap || 'linked' }); module.exports = { ...x, build: on(x.build), buildSync: on(x.buildSync) } }" } : r } })`
const MAPS = '.factory-maps.mjs'

/**
 * Follows every promise into the code: what its check really runs. It says how well a change is proven, which code no
 * promise answers for, and which checks can notice a fault at all. It costs no model, and nothing is released or held back by it alone.
 */
/** What was asked last before a statement, all of it. */
export function askedFor(reel: ReelStep[], at: number): ReelStep[] {
  const out: ReelStep[] = []
  let i = at
  while (i > 0 && !/^(ask|run)$/.test(reel[i]!.kind)) i--
  for (; i >= 0 && /^(ask|run)$/.test(reel[i]!.kind) && out.length < 12; i--) if (!reel[i]!.crowd) out.unshift(reel[i]!)
  return out
}
/** Of two trials that asked the same things, the question whose answers differ: how it ended first, then what it said. Numbers alone, such as times, are no difference. */
export function differing(before: ReelStep[], after: ReelStep[]): [ReelStep, ReelStep] | null {
  const both = before.flatMap((a): [ReelStep, ReelStep][] => {
      const b = after.find((x) => x.kind === a.kind && x.what === a.what && x.value === a.value)
      return b ? [[a, b]] : []
    }),
    words = (s: ReelStep) => (s.output ?? '').replace(/\d+/g, '#')
  return both.find(([a, b]) => a.code !== b.code) ?? both.find(([a, b]) => words(a) !== words(b)) ?? null
}
export class Reach extends Part {
  private readonly checks: Checks
  constructor(place: ConstructorParameters<typeof Part>[0], checks: Checks) {
    super(place)
    this.checks = checks
  }
  #file(p: string, sha: string) {
    return this.dir(p, 'reach', `${sha}.json`)
  }
  save(p: string, r: Reached) {
    const dir = this.dir(p, 'reach')
    mkdirSync(dir, { recursive: true })
    const f = this.#file(p, r.sha)
    writeFileSync(`${f}.part`, JSON.stringify(r))
    renameSync(`${f}.part`, f)
    for (const old of readdirSync(dir)
      .filter((x) => x.endsWith('.json'))
      .map((x) => join(dir, x))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
      .slice(4))
      rmSync(old, { force: true })
  }
  at(p: string, sha: string): Reached | null {
    const f = this.#file(p, sha)
    return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Reached) : null
  }
  latest(p: string): Reached | null {
    const dir = this.dir(p, 'reach')
    if (!existsSync(dir)) return null
    const f = readdirSync(dir)
      .filter((x) => x.endsWith('.json'))
      .map((x) => join(dir, x))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
    return f ? (JSON.parse(readFileSync(f, 'utf8')) as Reached) : null
  }
  /** One at a time for each product: whoever comes second waits, and finds the work done. */
  #busy = new Map<string, Promise<unknown>>()
  /** Tries every proven promise of the current version once more, counting. */
  async measure(p: string, info: StepInfo): Promise<{ sha: string; claims: number; files: number }> {
    const mine = (this.#busy.get(p) ?? Promise.resolve()).catch(() => {}).then(() => this.#measure(p, info))
    this.#busy.set(p, mine)
    mine.catch(() => {})
    return mine
  }
  async #measure(p: string, info: StepInfo) {
    const sha = await this.repo(p).head(),
      b = this.blueprint(p)!,
      had = this.at(p, sha),
      claims = this.store
        .nodes(p, 'claim')
        .filter((x) => x.status === 'active' && this.store.claimState(p, x.id) === 'proven')
        .map((x) => x.id)
    const out: Reached = had ?? { sha, at: Date.now(), claims: {} },
      queue = claims.filter((x) => !out.claims[x]),
      shots = this.dir(p, 'agents', 'reach-shots'),
      previous = this.checks.before(p, sha)
    if (queue.length) {
      const build = await this.checks.buildAt(p, sha, b.runtime, info)
      if (!build.ok) throw new Fatal('The product has to build before its code can be followed')
      const web = b.runtime.surface === 'web',
        copy = this.dir(p, 'agents', 'reach-build')
      let dir = build.dir
      if (web && b.runtime.build.trim()) {
        clear(copy)
        await copyTree(build.dir, copy)
        writeInside(copy, MAPS, MAPPED)
        if (!(await this.checks.rebuild(p, copy, b.runtime, info, { NODE_OPTIONS: `--import=/work/${MAPS}` })).code) dir = copy
      }
      await all(
        Array.from({ length: Math.max(2, Math.floor(sideBySide(web) / 2)) }, async () => {
          for (let id = queue.shift(); id; id = queue.shift()) {
            const source = this.checks.checkFor(p, { id })?.data.source
            if (source)
              out.claims[id] = keepRan(
                await harness(dir, { mode: 'check', runtime: b.runtime, previous, source, reach: true }, shots, info.signal),
              )
          }
        }),
      )
      clear(shots)
      clear(copy)
    }
    out.at = Date.now()
    this.save(p, out)
    return { sha, claims: claims.length, files: new Set(Object.values(out.claims).flatMap((x) => Object.keys(x))).size }
  }
  /**
   * Tries the checks of what a change brought on the version from before it. There they have to fail, and where they do
   * shows the difference the change makes, also for a product without a screen. A check that holds there shows nothing new.
   */
  async was(p: string, info: StepInfo): Promise<{ tried: number }> {
    const repo = this.repo(p),
      head = await repo.head(),
      releases = this.store.nodes<ReleaseData>(p, 'release').sort((a, b) => b.data.version - a.data.version)
    let tried = 0
    for (const c of this.store.nodes<{ was?: Was }>(p, 'change').slice(-6)) {
      const tasks = this.store.nodes<TaskData>(p, 'task').filter((t) => t.id.startsWith(`${c.id}.`)),
        commit = tasks.flatMap((t) => t.data.commit ?? [])[0]
      if (!commit || c.data.was || !(await repo.holds(head, commit))) continue
      const claims = [...new Set(tasks.flatMap((t) => t.data.claims))]
        .filter((x) => this.store.node(p, x)?.status === 'active' && this.store.claimState(p, x) === 'proven')
        .slice(0, 12)
      if (!claims.length) continue
      let old: GraphNode<ReleaseData> | undefined
      for (const r of releases)
        if (!(await repo.holds(r.data.commit, commit))) {
          old = r
          break
        }
      const dir = old?.data.dir,
        runtime = old?.data.runtime
      if (!old || !dir || !runtime || !existsSync(dir)) continue
      const was: Was = { version: old.data.version, claims: {} },
        queue = [...claims]
      await all(
        Array.from({ length: Math.max(2, Math.floor(sideBySide(runtime.surface === 'web') / 2)) }, async () => {
          for (let id = queue.shift(); id; id = queue.shift()) {
            const source = this.checks.checkFor(p, { id })?.data.source
            if (!source) continue
            const r = await harness(dir, { mode: 'check', runtime, source, record: true }, this.dir(p, 'evidence'), info.signal),
              reel = (r.reel ?? []) as ReelStep[]
            const end = reel.findIndex((s) => s.failed),
              at = end >= 0 ? end : reel.length - 1,
              step = reel.slice(0, at + 1).findLast((s) => (s.kind === 'ask' || s.kind === 'run') && !s.crowd) ?? null
            was.claims[id] = {
              pass: r.pass,
              at,
              step,
              frame: reel.slice(0, at + 1).findLast((s) => s.frame)?.frame ?? null,
              says: r.message.split('\n')[0]!.slice(0, 300),
              asked: askedFor(reel, at).map((x) => ({ ...x, output: x.output?.slice(0, 1500) })),
              ...(reel[at]?.saw ? { saw: reel[at].saw } : {}),
              ...(reel[at]?.wanted ? { wanted: reel[at].wanted } : {}),
            }
            tried++
          }
        }),
      )
      const now = this.store.node(p, c.id)!
      this.store.setStatus(p, c.id, now.status, { was })
    }
    return { tried }
  }
  #known = new Map<string, { key: string; risk: Risk }>()
  /** The risk of what these commits brought, as the newest version stands. `followed` says which commit was counted, or null when it was not. */
  async risk(p: string, commits: string[]): Promise<Risk | null> {
    if (!commits.length) return null
    const repo = this.repo(p),
      reached = this.latest(p),
      followed = !!reached && (await Promise.all(commits.map((c) => repo.holds(reached.sha, c)))).every(Boolean),
      strength = this.store.latestEvidence(p, 'gate', 'strength'),
      said = this.store
        .nodes<TaskData>(p, 'task')
        .filter((t) => t.data.commit && commits.includes(t.data.commit))
        .flatMap((t) => t.data.touches ?? [])
    const ref = followed ? reached!.sha : await repo.head(),
      of = `${p} ${commits.join()}`,
      key = [ref, followed && reached!.at, strength?.id, JSON.stringify(said)].join(),
      had = this.#known.get(of)
    if (had?.key === key) return had.risk
    const gone = new Map<string, string[]>()
    for (const c of commits) for (const [f, l] of removedIn(await repo.diff(c))) gone.set(f, [...(gone.get(f) ?? []), ...l])
    const files = await Promise.all(
      [...gone]
        .slice(0, 120)
        .map(async ([path, removed]): Promise<Touched> => ({ path, removed, lines: await repo.broughtBy(ref, path, commits) })),
    )
    const faults = strength?.commit === ref && Array.isArray(strength.data['tried']) ? (strength.data['tried'] as Fault[]) : [],
      risk = { ...riskOf(files, followed ? reached!.claims : null, faults, said), followed: followed ? reached!.sha : null }
    this.#known.set(of, { key, risk })
    return risk
  }
}
