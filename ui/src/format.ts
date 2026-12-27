import type { ClaimState, Phase, Role } from '../../src/kernel/types.ts'

const DAY = 86_400_000
export function when(ts: number): string {
  const d = new Date(ts)
  const diff = Date.now() - ts
  if (diff >= 0 && diff < 60_000) return 'just now'
  if (diff >= 0 && diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (d.toDateString() === new Date().toDateString()) return time
  if (Math.abs(diff) < 6 * DAY) return `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`
}
export const minute = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export const clock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
export const short = (sha: string) => sha.slice(0, 7)
export const money = (usd: number) => `$${usd.toFixed(2)}`
export const count = (n: number) => n.toLocaleString()
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export function duration(from: number, to: number | null): string {
  const s = Math.max(0, Math.round(((to ?? Date.now()) - from) / 1000))
  return s < 60
    ? `${s} s`
    : s < 3600
      ? `${Math.floor(s / 60)} min ${s % 60} s`
      : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
}

export const PHASE: Record<Phase, string> = {
  discovery: 'Finding out',
  blueprint: 'Planning',
  design: 'Designing',
  building: 'Building',
  reviewing: 'Reviewing',
  releasing: 'Releasing',
  live: 'Running',
  idle: 'Nothing to do',
  stopped: 'Not running',
}
export const STATE_WORD: Record<ClaimState, string> = { proven: 'Met', stale: 'Check again', refuted: 'Broken', unproven: 'Not tried' }
export const STATE_MEANING: Record<ClaimState, string> = {
  proven: 'The latest check passed, and nothing it depends on has changed since.',
  stale: 'This passed once, but code it depends on has changed. It needs checking again.',
  refuted: 'The latest check failed.',
  unproven: 'No test has run yet.',
}
export const ROLE: Record<Role, string> = {
  interviewer: 'Interviewer',
  researcher: 'Researcher',
  architect: 'Architect',
  designer: 'Designer',
  qa: 'Test writer',
  builder: 'Builder',
  engineer: 'Second engineer',
  helper: 'Helper',
  visitor: 'Trial user',
  referee: 'Referee',
  reviewer: 'Senior reviewer',
  security: 'Security reviewer',
  'design-review': 'Design reviewer',
  historian: 'Historian',
}
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** "discovery" or "build-change" as words. */
export const words = (s: string) => cap(s.replace(/[-_.]+/g, ' '))
/** The first sentence and what follows it, so that a paragraph can lead with its point. */
export function lead(text: string): [string, string] {
  const m = /^(.{20,}?[.!?])\s+(?=[A-Z])/s.exec(text.trim())
  return m ? [m[1]!, text.trim().slice(m[0].length)] : [text.trim(), '']
}
/** Text whose list was flattened into one line ("It has: - this. - that.") as a sentence and its points. */
export function points(text: string): { text: string; items: string[] } {
  const parts = text.split(/(?:^|\s)- (?=[A-Z])/)
  return parts.length > 2 ? { text: parts[0]!.trim(), items: parts.slice(1).map((x) => x.trim()) } : { text, items: [] }
}

/** A sentence ends once, however it was written. */
export const stop = (t: unknown) =>
  String(t ?? '')
    .trim()
    .replace(/[.\s]*$/, '')
    .replace(/([^!?])$/, '$1.')

/** A promise by its short name. Until it has one, its whole sentence. */
export const called = (c: { title: string; data: Record<string, any> }): string =>
  (typeof c.data['name'] === 'string' && c.data['name']) || c.title
/** "claude:opus@medium" as people say it. */
export const modelName = (m: string) => {
  const [name = m, effort] = (m.split(':').pop() ?? m).split('@')
  return `${/^(opus|sonnet|haiku|fable)$/.test(name) ? words(name) : name}${effort ? `, ${effort} effort` : ''}`
}
