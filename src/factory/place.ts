import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Store } from '../kernel/store.ts'
import type { ProjectSettings, Blueprint, IssueData, Policy } from '../kernel/types.ts'
import type { Engine } from '../engine/engine.ts'
import { sh } from '../sandbox/sandbox.ts'
import type { Operations } from '../ops/operations.ts'
import { Repo } from './git.ts'
import type { Build } from './verify.ts'
import type { Workforce } from './workforce.ts'

export interface Issue {
  title: string
  severity: IssueData['severity']
  detail: string
  file?: string
  source: IssueData['source']
  step?: string
  /** The rule of the owner that it breaks. */ rule?: string
  /** It came in with what was changed since the last look. */ brought?: boolean
}
export const blocking = (i: { severity: string }) => i.severity === 'critical' || i.severity === 'high'
export const wellBuilt = (b: Build) =>
  `Built from a clean checkout; the product's own tests pass${
    b.stages.some((x) => x.unsteady)
      ? `; not counted, because they fail at times or failed before this change too: ${b.stages
          .find((x) => x.unsteady)!
          .unsteady!.split('\n')
          .slice(0, 4)
          .join(', ')}`
      : ''
  }`
/** At most 48 characters, never cut inside a word. */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(.{1,48})(?:-.*)?$/, '$1')
    .slice(0, 48)
    .replace(/-+$/, '') || 'work'
/** What was left out on purpose. Whoever designs or judges the product has to know it, or its absence looks like a fault. */
export const leftOut = (b: Blueprint) =>
  b.outOfScope.length
    ? `\n\n# Left out on purpose\nNot part of the product. Do not add these, and do not report that they are missing, even where a prototype shows them.\n${b.outOfScope.map((x) => `- ${x}`).join('\n')}`
    : ''
export const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/** Where a product lives, and what everyone who works on it may ask. Every part of the factory below stands on this. */
export class Place {
  readonly store: Store
  readonly engine: Engine
  readonly workforce: Workforce
  readonly ops: Operations
  readonly home: string
  #repos = new Map<string, Repo>()
  #toolchain: Promise<string> | undefined
  constructor(o: { store: Store; engine: Engine; workforce: Workforce; ops: Operations; home: string }) {
    this.store = o.store
    this.engine = o.engine
    this.workforce = o.workforce
    this.ops = o.ops
    this.home = o.home
  }
  dir(project: string, ...rest: string[]) {
    return join(this.home, 'projects', project, ...rest)
  }
  repo(project: string): Repo {
    let r = this.#repos.get(project)
    if (!r) this.#repos.set(project, (r = new Repo(this.dir(project, 'repo'), this.dir(project, 'worktrees'))))
    return r
  }
  blueprint(project: string): Blueprint | null {
    return this.store.node<Blueprint>(project, 'blueprint')?.data ?? null
  }
  auto(project: string) {
    return this.store.project(project)!.settings.autonomy === 'autonomous'
  }
  policy(): Policy {
    const p = this.store.setting<Partial<Policy>>('policy', {})
    return { questions: true, plan: true, design: true, ...p, release: { ...p.release } }
  }
  /** Whether the owner is to be asked at this point of making a product. */
  asks(project: string, at: 'questions' | 'plan' | 'design') {
    return !this.auto(project) && this.policy()[at]
  }
  /** What the owner lets released versions reach. Agents learn the names, never the values. */
  outside(p: string) {
    const hosts = this.store.project(p)!.settings.hosts ?? [],
      names = this.ops.secretNames(p)
    if (!hosts.length && !names.length) return ''
    return `\n\n# Outside services\nReleased versions may reach ${hosts.length ? `these hosts over HTTPS: ${hosts.join(', ')}` : 'no other host'}${names.length ? `, and find these secrets in their environment: ${names.join(', ')}` : ''}. Builds, tests and checks have neither. The base URL of each service comes from an environment variable that defaults to the real address, so that tests and checks can point it at a stand-in on 127.0.0.1; the contract names these variables. Without its secret or its service the product still starts, and says clearly what is unavailable. Never log a secret.`
  }
  source(p: string) {
    return this.store.project(p)!.settings.source
  }
  /** What a commit is called. What answers the readers of a pull request begins with how it came about; the name it was given since says more. */
  called(p: string, t: { id: string; title: string }) {
    const change = this.store.node<{ onto?: object }>(p, t.id.split('.')[0]!)
    return change?.data.onto ? change.title : t.title
  }
  /** Claims of a repository that no work here has to answer for: they did not hold when it arrived, or commits of others undid them. Once one holds again it counts like any other. */
  excused(p: string): Set<string> {
    const s = this.source(p),
      again = (id: string, since: number) => this.store.evidenceFor(p, id, 50).some((e) => e.kind === 'claim' && e.pass && e.ts > since)
    return new Set([
      ...(s?.broken ?? []).filter((id) => !this.store.lastPassed(p, 'claim', id)),
      ...Object.entries(s?.undone ?? {}).flatMap(([id, at]) => (again(id, at) ? [] : [id])),
    ])
  }
  /** Main does not keep these, and work done here only reaches it when it keeps everything that held: so somebody else's commits undid them. */
  undone(p: string, ids: string[], commit: string, run: string) {
    const had = this.excused(p),
      now = ids.filter((id) => !had.has(id))
    if (!this.source(p) || !now.length) return
    this.setSource(p, { undone: { ...this.source(p)!.undone, ...Object.fromEntries(now.map((id) => [id, Date.now()])) } })
    this.store.emit(p, 'claim.undone', { claims: now, commit }, 'factory', run)
  }
  setSource(p: string, patch: Partial<NonNullable<ProjectSettings['source']>>) {
    this.store.updateProject(p, { settings: { ...this.store.project(p)!.settings, source: { ...this.source(p)!, ...patch } } })
  }
  /** Asks the sandbox what it really has, so plans use tools that exist. */
  toolchain() {
    return (this.#toolchain ??= (async () => {
      const dir = join(this.home, 'probe')
      mkdirSync(dir, { recursive: true })
      const r = await sh(
        { workspace: dir, mode: 'read' },
        'for t in "node --version" "npm --version" "python3 --version" "gcc --version" "g++ --version" "go version" "rustc --version" "java --version" "sqlite3 --version" "make --version"; do command -v ${t%% *} >/dev/null && echo "${t%% *}: $($t 2>&1 | head -1)"; done',
      )
      return `${r.output.trim()}\nNode includes node:sqlite and node:test and runs TypeScript with erasable types directly. Packages come from npm, PyPI, crates.io and the Go proxy.`
    })())
  }
}
/** A part of the factory. It sees the place, and only those parts that it is given. */
export abstract class Part {
  protected readonly place: Place
  constructor(place: Place) {
    this.place = place
  }
  get store() {
    return this.place.store
  }
  get engine() {
    return this.place.engine
  }
  get home() {
    return this.place.home
  }
  protected get workforce() {
    return this.place.workforce
  }
  protected get ops() {
    return this.place.ops
  }
  dir(project: string, ...rest: string[]) {
    return this.place.dir(project, ...rest)
  }
  repo(project: string) {
    return this.place.repo(project)
  }
  blueprint(project: string) {
    return this.place.blueprint(project)
  }
  protected auto(project: string) {
    return this.place.auto(project)
  }
  asks(project: string, at: 'questions' | 'plan' | 'design') {
    return this.place.asks(project, at)
  }
  protected outside(project: string) {
    return this.place.outside(project)
  }
  protected source(project: string) {
    return this.place.source(project)
  }
  protected setSource(project: string, patch: Parameters<Place['setSource']>[1]) {
    this.place.setSource(project, patch)
  }
  toolchain() {
    return this.place.toolchain()
  }
}
