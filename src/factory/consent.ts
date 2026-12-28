import type { GraphNode, Harm, Policy, RiskArea, ReleaseData, TaskData } from '../kernel/types.ts'
import type { StepInfo } from '../engine/engine.ts'
import { Part, type Place } from './place.ts'
import type { Reach } from './reach.ts'

/** Why a release waits for the owner: which changes it would bring, and what in them the owner wants to decide. */
export interface Held {
  changes: { id: string; title: string }[]
  areas: RiskArea[]
  sha: string
  /** Lines of code outside those areas that no test used: they hold nothing up, and are said all the same. */ untried?: number
}

/**
 * What the owner wants to be asked before a release. They say it once, by what a change can harm: always go ahead, go
 * ahead when every line of it was tried, or ask. Whether that applies is counted from the code, never judged by the one who wrote it.
 */
export class Consent extends Part {
  private readonly reach: Reach
  constructor(place: Place, reach: Reach) {
    super(place)
    this.reach = reach
  }
  policy(): Policy {
    return this.place.policy()
  }
  commits(p: string, change: string) {
    return [
      ...new Set(
        this.store
          .nodes<TaskData>(p, 'task')
          .filter((t) => t.id.startsWith(`${change}.`))
          .flatMap((t) => t.data.commit ?? []),
      ),
    ]
  }
  /** Changes that are in the code, and that nobody can use yet and nobody agreed to. */
  async #unreleased(p: string): Promise<GraphNode[]> {
    const live = this.store.nodes<ReleaseData>(p, 'release').findLast((r) => r.status === 'live')?.data.commit,
      repo = this.repo(p),
      out: GraphNode[] = []
    if (!live) return out
    for (const c of this.store.nodes(p, 'change')) {
      if (['declined', 'delivered'].includes(c.status) || c.data['agreed']) continue
      const own = this.commits(p, c.id)
      if (own.length && !(await Promise.all(own.map((x) => repo.holds(live, x)))).every(Boolean)) out.push(c)
    }
    return out
  }
  /** Whether the owner wants to look at these changes before they land, going by what is known now. */
  async keeps(p: string, changes: string[]): Promise<boolean> {
    const rules = this.policy().release,
      areas = (
        await this.reach.risk(
          p,
          changes.flatMap((x) => this.commits(p, x)),
        )
      )?.areas
    if (!areas) return true
    return areas.some(
      (a) => rules[a.harm] === 'ask' || (rules[a.harm] === 'proven' && (a.tried === null || a.tried < a.lines || a.missed > 0)),
    )
  }
  /** What has to be asked before the current version may be released, or null. */
  async needs(p: string, info: StepInfo): Promise<Held | null> {
    const rules = this.policy().release,
      wary = (Object.entries(rules) as [Harm, string][]).filter(([, x]) => x !== 'always').map(([h]) => h)
    if (!wary.length || this.source(p)) return null
    const changes = await this.#unreleased(p)
    if (!changes.length) return null
    const commits = changes.flatMap((c) => this.commits(p, c.id)),
      touches = (await this.reach.risk(p, commits))?.areas.filter((a) => wary.includes(a.harm)) ?? []
    if (!touches.length) return null
    await this.reach.measure(p, info)
    const all = (await this.reach.risk(p, commits))!.areas,
      areas = all.filter(
        (a) => rules[a.harm] === 'ask' || (rules[a.harm] === 'proven' && (a.tried === null || a.tried < a.lines || a.missed > 0)),
      )
    const untried = all
      .filter((a) => !areas.includes(a) && a.harm !== 'words' && a.harm !== 'looks' && a.tried !== null)
      .reduce((n, a) => n + a.lines - a.tried!, 0)
    return areas.length
      ? { changes: changes.map((c) => ({ id: c.id, title: c.title })), areas, sha: await this.repo(p).head(), untried }
      : null
  }
}
