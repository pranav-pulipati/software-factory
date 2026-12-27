import type { LessonData } from '../kernel/types.ts'
import type { Store } from '../kernel/store.ts'
import { readable } from './shared.ts'

/**
 * What an agent is told from earlier work. Every role has its own, because a memory that is not about the step at hand
 * makes agents slower and no better (docs/research/memory.md). What can be tried is remembered by what was tried: a check
 * is shown as an example only while it holds on the current version, so nothing here can be out of date without being gone.
 */
const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .match(/[a-z]{3,}/g)
      ?.map((w) => w.replace(/(?<=[a-z]{3})s$/, '')) ?? [],
  )
/** The entries that have most in common with a text, where a word that all of them have counts for nothing. */
export function nearest<T>(text: string, all: T[], of: (x: T) => string, most: number): T[] {
  const asked = words(text),
    had = all.map((x) => words(of(x))),
    rare = new Map<string, number>()
  for (const w of asked) {
    const n = had.filter((h) => h.has(w)).length
    if (n) rare.set(w, all.length > 1 ? Math.log(all.length / n) : 1)
  }
  return all
    .map((x, i) => ({ x, i, score: [...rare].reduce((n, [w, r]) => n + (had[i]!.has(w) ? r : 0), 0) / Math.sqrt(had[i]!.size + 20) }))
    .filter((y) => y.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, most)
    .map((y) => y.x)
}

const kept = (s: Store, p: string) => s.nodes<LessonData>(p, 'lesson').filter((l) => !['shared', 'dismissed'].includes(l.status))
/** For whoever builds: rules of the owner, and what was learned about how this product has to behave. */
export function forBuilding(s: Store, p: string): string {
  const all = [
    ...kept(s, p)
      .filter((l) => l.data.about !== 'checks')
      .map((l) => l.data.text),
    ...s.setting<{ data: LessonData }[]>('lessons', []).map((l) => l.data.text),
  ]
  return all.length ? `# Lessons from earlier work\n${all.map((x) => `- ${x}`).join('\n')}` : ''
}
/** For whoever writes checks: how the checks nearest to this work reach the product, and what earlier ones got wrong. */
export function forChecking(s: Store, p: string, about: string, room = 7000): string {
  const held = s.nodes(p, 'claim').flatMap((c) => {
    const source =
      c.status === 'active' && s.claimState(p, c.id) === 'proven' ? s.node<{ source: string }>(p, `check:${c.id}`)?.data.source : undefined
    return source && source.length < room / 2 ? [{ title: c.title, source }] : []
  })
  const show = readable()
  let left = room
  const examples = nearest(about, held, (x) => `${x.title} ${x.source}`, 4)
    .flatMap((x) => {
      if (x.source.length > left) return []
      left -= x.source.length
      return [`## ${x.title}\n\`\`\`js\n${show(x.source).trim()}\n\`\`\``]
    })
    .slice(0, 3)
  const wrong = nearest(
    about,
    kept(s, p).filter((l) => l.data.about === 'checks'),
    (l) => l.data.text,
    4,
  ).map((l) => `- ${l.data.text}`)
  return [
    examples.length &&
      `# Checks that hold on the current version\nThey show how this product is reached, set up and read. Take that from them instead of looking it up in the code. What they prove is proven already.\n\n${examples.join('\n\n')}`,
    wrong.length && `# What earlier checks of this product got wrong\n${wrong.join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
