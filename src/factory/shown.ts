import { existsSync, readFileSync } from 'node:fs'
import type { ReelStep, ReleaseData, Shown, TaskData } from '../kernel/types.ts'
import type { Tool } from '../agents/provider.ts'
import type { StepInfo } from '../engine/engine.ts'
import { Part } from './place.ts'
import { harness, type HarnessResult } from './verify.ts'
import type { Checks } from './checks.ts'
import { differing } from './reach.ts'
import { SHOWN } from './contracts.ts'
import { obj, str } from '../agents/schema.ts'
import { HARNESS_GUIDE, SHOWING } from './roles.ts'

/** A name that fits a line, or null when it is none. */
export const shortTitle = (x: unknown): string | null => {
  const t = typeof x === 'string' ? x.trim().replace(/[.\s]+$/, '') : ''
  return t.length >= 3 && t.length <= 46 && !/[\n\u201c\u201d"]/.test(t) ? t.charAt(0).toUpperCase() + t.slice(1) : null
}

type Round = NonNullable<HarnessResult['round']>
/**
 * Whether a page differs because of the change. One that already differs between two walks of the same version, as a page
 * with a fresh link or the time on it does, only counts where the lines that stayed the same in both are not those of before.
 */
export function unlike(
  before: Round[number],
  after: Round[number],
  again: Round[number] | undefined,
  equal: (a: string, b: string) => boolean,
): boolean {
  if (equal(before.frame, after.frame)) return false
  if (!again || equal(after.frame, again.frame)) return true
  const still = after.lines.filter((x) => again.lines.includes(x)),
    restless = after.lines.length - still.length
  return still.some((x) => !before.lines.includes(x)) || before.lines.filter((x) => !still.includes(x)).length > restless
}
/**
 * Shows a change to the person who decides about it: the same short walk through the product, once without the change and
 * once with it. The walk is written by somebody who did not build it, and counts only when the version with the change gets
 * through it. It proves nothing and holds nothing back; the promises do that.
 */
export class Showing extends Part {
  private readonly checks: Checks
  constructor(place: ConstructorParameters<typeof Part>[0], checks: Checks) {
    super(place)
    this.checks = checks
  }
  /** Changes of the newest few that nobody has seen yet, each with the version from before it. */
  async open(p: string): Promise<{ change: string; version: number }[]> {
    const repo = this.repo(p),
      head = await repo.head(),
      out: { change: string; version: number }[] = [],
      releases = this.store.nodes<ReleaseData>(p, 'release').sort((a, b) => b.data.version - a.data.version)
    for (const c of this.store.nodes<{ shown?: Shown }>(p, 'change').slice(-3)) {
      if (c.data.shown || !['held', 'delivered'].includes(c.status)) continue
      const commit = this.#commit(p, c.id)
      if (!commit || !(await repo.holds(head, commit))) continue
      for (const r of releases)
        if (!(await repo.holds(r.data.commit, commit))) {
          if (r.data.dir && r.data.runtime && existsSync(r.data.dir)) out.push({ change: c.id, version: r.data.version })
          break
        }
    }
    return out
  }
  #commit(p: string, change: string) {
    return this.store
      .nodes<TaskData>(p, 'task')
      .filter((t) => t.id.startsWith(`${change}.`))
      .flatMap((t) => t.data.commit ?? [])[0]
  }
  async make(p: string, info: StepInfo, change: string, version: number): Promise<{ held: boolean }> {
    const c = this.store.node<{ request?: string }>(p, change)!,
      b = this.blueprint(p)!,
      old = this.store.nodes<ReleaseData>(p, 'release').find((r) => r.data.version === version)!
    const build = await this.checks.buildAt(p, await this.repo(p).head(), b.runtime, info)
    if (!build.ok) return { held: false }
    const evidence = this.dir(p, 'evidence'),
      tries = async (dir: string, runtime: typeof b.runtime, source: string) =>
        harness(dir, { mode: 'check', runtime, source, record: true, round: true }, evidence, info.signal)
    let best: { before: HarnessResult; after: HarnessResult; source: string } | null = null
    const tool: Tool = {
      name: 'show',
      description:
        'Walk through the product with the change and without it. You get what each ended with, and for a product with pages the last picture of each.',
      input: obj({ source: str('the whole module') }),
      run: async ({ source }) => {
        const [after, before] = await Promise.all([tries(build.dir, b.runtime, source), tries(old.data.dir!, old.data.runtime!, source)])
        const last = (r: HarnessResult) => {
          const f = (r.reel as ReelStep[] | undefined)?.findLast((x) => x.frame)?.frame
          return f ? [readFileSync(this.dir(p, 'evidence', f))] : []
        }
        if (!after.pass) {
          best = null
          return {
            text: `Not usable: the version with the change does not get through it. It stops with:\n${after.message}`,
            images: last(after),
          }
        }
        if (before.pass) {
          best = null
          return {
            text: 'Not usable: the version without the change gets through it just the same, so it shows no difference. Hold it to what is new at the end.',
            images: last(before),
          }
        }
        best = { before, after, source }
        return {
          text: `Usable. Without the change it stops with:\n${before.message}\n\n${last(after).length ? 'The first picture is without the change, the second with it. If a person would not see the difference at once, or the new thing is not in the picture, correct the walk. Otherwise finish.' : 'If this is the plainest way to see what is new, finish.'}`,
          images: [...last(before), ...last(after)],
        }
      },
    }
    const claims = this.store
      .nodes<TaskData>(p, 'task')
      .filter((t) => t.id.startsWith(`${change}.`))
      .flatMap((t) => t.data.claims)
      .flatMap((x) => this.store.node(p, x)?.title ?? [])
    const said = await this.workforce.run({
      project: p,
      role: 'qa',
      info,
      cwd: this.dir(p, 'agents'),
      files: 'none',
      tools: [tool],
      schema: SHOWN,
      system: `${SHOWING}\n\n${HARNESS_GUIDE}`,
      review: () => (best ? [] : ['there is no walk yet that only the version with the change gets through']),
      prompt: `# The product\n${b.name}: ${b.summary}\nSurface: ${b.runtime.surface}\n\n# What the owner asked for\n${c.data.request ?? c.title}\n\n# What it promises now\n${claims.map((x) => `- ${x}`).join('\n') || '- Nothing new was promised.'}\n\n# Contract\n${b.contract}`,
    })
    const end = best as { before: HarnessResult; after: HarnessResult; source: string } | null
    if (!end) return { held: false }
    const of = (r: HarnessResult) => (r.reel ?? []) as ReelStep[],
      asked = (r: HarnessResult) => of(r).filter((x) => (x.kind === 'ask' || x.kind === 'run') && !x.crowd),
      two = differing(asked(end.before), asked(end.after))
    const side = (r: HarnessResult, says: string, step: ReelStep | undefined): Shown['before'] => ({
      says,
      frame: of(r).findLast((x) => x.frame)?.frame ?? null,
      step: step ?? asked(r).at(-1) ?? null,
    })
    this.name(p, change, said.name)
    // Walked once more, to know what differs from one walk to the next without any change.
    const again = end.after.round?.length ? await tries(build.dir, b.runtime, end.source).catch(() => null) : null,
      round = this.#round(p, end.before.round ?? [], end.after.round ?? [], again?.round ?? [])
    const now = this.store.node(p, change)!
    this.store.setStatus(
      p,
      change,
      now.status,
      {
        shown: {
          version,
          round,
          says: String(said.says).slice(0, 240),
          before: side(end.before, String(said.before).slice(0, 140), two?.[0]),
          after: side(end.after, String(said.after).slice(0, 140), two?.[1]),
        } satisfies Shown,
      },
      'qa',
      info.run,
    )
    return { held: true }
  }
  /** The pages of both versions side by side. */
  #round(p: string, before: Round, after: Round, again: Round): NonNullable<Shown['round']> {
    const size = new Map([...before, ...after, ...again].map((x) => [x.frame, readFileSync(this.dir(p, 'evidence', x.frame))])),
      pages = after.filter((a) => before.some((b) => b.path === a.path))
    return {
      looked: pages.length,
      pages: pages.flatMap((a) => {
        const b = before.find((x) => x.path === a.path)!
        return unlike(
          b,
          a,
          again.find((x) => x.path === a.path),
          (x, y) => size.get(x)!.equals(size.get(y)!),
        )
          ? [{ path: a.path, title: a.title || a.path, before: b.frame, after: a.frame, ...(a === after[0] ? { end: true as const } : {}) }]
          : []
      }),
    }
  }
  /** Calls a change by a few words. What the owner wrote is kept beside it. */
  name(p: string, change: string, name: unknown) {
    const n = this.store.node(p, change),
      title = shortTitle(name)
    if (!n || !title || n.data['named']) return
    this.store.putNode(p, { id: n.id, kind: 'change', title, status: n.status, data: { ...n.data, named: true } }, 'qa')
    const t = this.store.node(p, `${change}.work`)
    if (t) this.store.putNode(p, { id: t.id, kind: 'task', title, status: t.status, data: t.data }, 'qa')
  }
}
