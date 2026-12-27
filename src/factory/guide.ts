import type { Guide, Moment, ReelStep } from '../kernel/types.ts'
import type { StepInfo } from '../engine/engine.ts'
import { Part, type Place } from './place.ts'
import type { Reach } from './reach.ts'
import type { Ran } from './spans.ts'
import { GUIDED } from './contracts.ts'
import { GUIDING } from './roles.ts'

const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|rb|php|java|kt|cs|swift|html|css|sql|sh)$/i,
  ASIDE =
    /(^|\/)(node_modules|dist|build|vendor|docs?|design|preview|fixtures|examples?|benchmarks?|typings|__tests__|tests?|spec|\.\w[^/]*)\/|(^|\/)(\.[^/]*|test_[^/]*|[^/]*[._-](test|spec|config)\.[^/]+|conftest\.py|setup\.py|[^/]*\.d\.ts)$|\.min\./i
/** The files a product is made of: not its tests, its tools or what was built from it. Styles and bare pages only where there is nothing else. */
export function productCode<F extends { path: string; size: number }>(files: F[]): F[] {
  const found = files.filter((f) => CODE.test(f.path) && !ASIDE.test(f.path) && f.size < 400_000).slice(0, 1500),
    runs = found.filter((f) => !/\.(css|html)$/i.test(f.path))
  return runs.length ? runs : found
}
/** Which part a file belongs to: the one that names it, or else the longest folder around it. */
export function partOf(parts: { files: string[] }[], file: string): number {
  let best = -1,
    long = -1
  parts.forEach((p, n) => {
    for (const f of p.files)
      if ((f === file || (f.endsWith('/') && file.startsWith(f))) && f.length > long) {
        best = n
        long = f.length
      }
  })
  return best
}
type Said = {
  parts: { name: string; does: string; files: string[] }[]
  tours: {
    claim: string
    title: string
    begins: number
    begin: string
    steps: { part: string; says: string }[]
    ends: number
    end: string
  }[]
}
export interface Seen {
  files: string[]
  ran: Record<string, Ran>
  reels: Record<string, ReelStep[]>
  /** It has no pages, so there may be nothing worth following. */ blind?: boolean
}
/** What cannot be right in an explanation, held against the files there are and what really ran. */
export function wrongIn(g: Said, seen: Seen): string[] {
  const out: string[] = [],
    names = g.parts.map((x) => x.name.trim().toLowerCase()),
    few = Math.min(4, seen.files.length)
  if (g.parts.length > 7 || g.parts.length < few) out.push(`there are ${g.parts.length} parts; it takes ${few} to 7`)
  if (new Set(names).size < names.length) out.push('two parts have the same name')
  for (const x of g.parts) {
    if (!x.name.trim() || x.name.length > 26 || /[/_.]|\.\w+$/.test(x.name))
      out.push(`"${x.name}" is not a name of one to three everyday words`)
    if (x.does.length > 110) out.push(`what "${x.name}" does is longer than 110 characters`)
    for (const f of x.files)
      if (!seen.files.some((y) => y === f || (f.endsWith('/') && y.startsWith(f)))) out.push(`${f} in "${x.name}" does not exist`)
    if (!seen.files.some((f) => g.parts[partOf(g.parts, f)] === x)) out.push(`"${x.name}" has no file of its own`)
  }
  const lost = seen.files.filter((f) => partOf(g.parts, f) < 0)
  if (lost.length) out.push(`no part has ${lost.slice(0, 12).join(', ')}`)
  if (!seen.blind && Object.keys(seen.reels).length && !g.tours.length) out.push('there is no action to follow')
  for (const t of g.tours) {
    const ran = seen.ran[t.claim],
      reel = seen.reels[t.claim]
    if (!ran || !reel) {
      out.push(`${t.claim} was not among the recorded promises`)
      continue
    }
    if (!reel[t.begins] || !reel[t.ends] || t.begins > t.ends) out.push(`"${t.title}" begins or ends at a moment that was not recorded`)
    if (t.steps.length < 2 || t.steps.length > 8) out.push(`"${t.title}" has ${t.steps.length} steps; it takes 2 to 8`)
    if (t.title.length > 40) out.push(`"${t.title}" is longer than 40 characters`)
    const here = new Set(Object.keys(ran).map((f) => partOf(g.parts, f)))
    t.steps.forEach((s, i) => {
      const n = names.indexOf(s.part.trim().toLowerCase())
      if (n < 0) out.push(`"${t.title}" goes through "${s.part}", which is no part`)
      else if (!here.has(n)) out.push(`"${t.title}" goes through "${s.part}", but nothing of it ran in ${t.claim}`)
      if (s.says.length > 150) out.push(`step ${i + 1} of "${t.title}" is longer than 150 characters`)
      if (i && t.steps[i - 1]!.part === s.part) out.push(`steps ${i} and ${i + 1} of "${t.title}" are in the same part; make them one`)
    })
  }
  return out
}
const told = (s: ReelStep) =>
  `${s.kind}${s.what ? ` ${s.what}` : ''}${s.value ? ` = ${s.value}` : ''}${s.code ? ` (${s.code})` : ''}`
    .replace(/\s+/g, ' ')
    .slice(0, 130)

/**
 * Explains to somebody who does not program how the product is built: a handful of parts named by what they are for, and
 * real actions followed through them. Which parts an action goes through is not believed but held against what ran while its promise was tried.
 */
export class Guiding extends Part {
  private readonly reach: Reach
  constructor(place: Place, reach: Reach) {
    super(place)
    this.reach = reach
  }
  latest(p: string): Guide | null {
    return this.store.setting<Guide | null>(`guide:${p}`, null)
  }
  /** Whether the last explanation still fits: every file has its part, and every action still goes where it says. */
  #fits(g: Guide, files: string[], ran: Record<string, Ran>) {
    return (
      files.every((f) => partOf(g.parts, f) >= 0) &&
      g.parts.every((x) => files.some((f) => g.parts[partOf(g.parts, f)] === x)) &&
      g.tours.length > 0 &&
      g.tours.every((t) => {
        const r = ran[t.claim]
        if (!r) return false
        const here = new Set(Object.keys(r).map((f) => partOf(g.parts, f)))
        return t.steps.every((s) => here.has(s.part))
      })
    )
  }
  async make(p: string, info: StepInfo): Promise<{ parts: number; new: boolean }> {
    const repo = this.repo(p),
      reached = this.reach.latest(p),
      sha = await repo.head(),
      b = this.blueprint(p)
    if (!b || reached?.sha !== sha) return { parts: 0, new: false }
    const code = productCode(await repo.sizes(sha)),
      files = code.map((f) => f.path),
      had = this.latest(p)
    if (files.length < 3) return { parts: 0, new: false }
    if (had && this.#fits(had, files, reached.claims)) return { parts: had.parts.length, new: false }
    const web = b.runtime.surface === 'web',
      reels: Seen['reels'] = {},
      own = new Set(files)
    // Promises that go through much of the product explain the most, and there has to be something to see.
    const best = this.store
      .nodes<{ importance?: string }>(p, 'claim')
      .filter((c) => c.status === 'active' && reached.claims[c.id])
      .map((c) => ({
        c,
        wide: Object.keys(reached.claims[c.id]!).filter((f) => own.has(f)).length,
        reel: (this.store.evidenceFor(p, c.id, 5).find((e) => e.pass && e.kind === 'claim')?.data['reel'] ?? []) as ReelStep[],
      }))
      .filter((x) => x.reel.some((s) => (web ? s.frame : s.kind === 'ask' || s.kind === 'run')))
      .sort((x, y) => Number(y.c.data.importance === 'must') - Number(x.c.data.importance === 'must') || y.wide - x.wide)
      .slice(0, 12)
    for (const x of best) reels[x.c.id] = x.reel
    const seen: Seen = { files, ran: reached.claims, reels, blind: !web }
    const g: Said = await this.workforce.run({
      project: p,
      role: 'researcher',
      info,
      cwd: repo.path,
      files: 'read',
      schema: GUIDED,
      system: GUIDING,
      review: (o) => wrongIn(o, seen),
      prompt: `# The product\n${b.name}: ${b.summary}\nFor: ${b.users}\n\n# Its files\n${code.map((f) => `- ${f.path} (${Math.max(1, Math.round(f.size / 36))} lines)`).join('\n')}\n${had ? `\n# How it was explained before\nKeep what still fits, above all the names.\n${JSON.stringify({ parts: had.parts, tours: had.tours.map((t) => ({ claim: t.claim, title: t.title, steps: t.steps })) })}\n` : ''}\n# Recorded promises\nEach with the files that ran, and the numbered moments of its recording${web ? ' ("picture" where the screen can be shown)' : ''}.\n\n${best
        .map(
          (x) =>
            `## ${x.c.id}\n${x.c.title}\nRan: ${Object.keys(reached.claims[x.c.id]!)
              .filter((f) => own.has(f))
              .join(', ')}\n${x.reel
              .map((s, i) => ({ s, i }))
              .filter(({ s }) => s.kind !== 'hold' || s.frame)
              .slice(-24)
              .map(({ s, i }) => `${i}. ${told(s)}${s.frame ? ' [picture]' : ''}`)
              .join('\n')}`,
        )
        .join('\n\n')}`,
    })
    const moment = (claim: string, at: number, says: string): Moment => {
      const r = reels[claim]!,
        s = r[at]!,
        f = web ? (r.slice(0, at + 1).findLast((x) => x.frame) ?? r.slice(at).find((x) => x.frame))?.frame : undefined
      return { says, step: { ...s, ...(s.output ? { output: s.output.slice(0, 1500) } : {}), ...(f ? { frame: f } : {}) } }
    }
    this.store.setSetting(`guide:${p}`, {
      sha,
      parts: g.parts,
      tours: g.tours.map((t) => ({
        claim: t.claim,
        title: t.title,
        begin: moment(t.claim, t.begins, t.begin),
        steps: t.steps.map((s) => ({
          part: g.parts.findIndex((x) => x.name.trim().toLowerCase() === s.part.trim().toLowerCase()),
          says: s.says,
        })),
        end: moment(t.claim, t.ends, t.end),
      })),
    } satisfies Guide)
    return { parts: g.parts.length, new: true }
  }
}
