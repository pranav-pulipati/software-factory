import type { ReleaseData, TaskData, VersionPast } from '../kernel/types.ts'
import { brief } from '../kernel/text.ts'
import type { Deps } from './views.ts'

/** Time in which at least one agent was at it: nights and waiting do not count as work. */
function busy(spans: { started: number; ended: number | null }[]): number {
  let sum = 0,
    at = 0
  for (const x of spans) {
    const end = x.ended ?? x.started
    if (end > at) {
      sum += end - Math.max(at, x.started)
      at = end
    }
  }
  return Math.round(sum / 1000)
}
/** What became of every version, newest first: what it promised, what was caught before it went out, what it took, and how it did afterwards. Counted from what is on record. */
export function history({ store: s }: Deps, p: string): VersionPast[] {
  const all = s.nodes<ReleaseData>(p, 'release').sort((a, b) => a.data.version - b.data.version),
    tasks = s.nodes<TaskData>(p, 'task'),
    changes = s.nodes(p, 'change')
  const n = (sql: string, ...x: (string | number)[]) => Number(s.get(sql, ...x)!.n ?? 0)
  return all
    .map((r, i): VersionPast => {
      const from = all[i - 1]?.created ?? 0,
        until = all[i + 1]?.created ?? null,
        end = until ?? Number.MAX_SAFE_INTEGER,
        mine = tasks.filter((t) => t.created > from && t.created <= r.created && t.status === 'done')
      const spans = s.all(
          'SELECT started, ended FROM sessions WHERE project=? AND started>? AND started<=? ORDER BY started',
          p,
          from,
          r.created,
        ) as { started: number; ended: number | null }[],
        counted = mine.filter((t) => t.data.caught),
        why = changes.filter((c) => mine.some((t) => t.id.startsWith(`${c.id}.`)))
      return {
        version: r.data.version,
        at: r.created,
        until,
        status: r.status,
        what: i ? brief(why.map((c) => c.title).join('. ')) : null,
        promises: n(
          "SELECT count(DISTINCT subject) n FROM evidence WHERE project=? AND kind='claim' AND pass=1 AND commit_id=?",
          p,
          r.data.commit,
        ),
        caught: counted.length ? counted.reduce((x, t) => x + t.data.caught!.length, 0) : null,
        costUsd: n('SELECT sum(cost) n FROM sessions WHERE project=? AND started>? AND started<=?', p, from, r.created),
        seconds: busy(spans),
        tries: n(
          "SELECT count(DISTINCT subject) n FROM evidence WHERE project=? AND kind='claim' AND commit_id=? AND ts>? AND ts<=?",
          p,
          r.data.commit,
          r.created,
          end,
        ),
        failed: n(
          "SELECT count(DISTINCT subject) n FROM evidence WHERE project=? AND kind='claim' AND pass=0 AND commit_id=? AND ts>? AND ts<=?",
          p,
          r.data.commit,
          r.created,
          end,
        ),
        incidents: s.nodes(p, 'incident').filter((x) => x.created > r.created && x.created <= end).length,
      }
    })
    .reverse()
}
