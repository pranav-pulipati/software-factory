import type { Ask, ProjectCard } from '../../src/kernel/types.ts'
import { useStore } from './store.ts'
import { plural } from './format.ts'
import { Sign } from './marks.tsx'
import { useLoad } from './ui.tsx'

/** Who asks. An agent has the mark of its trade; what the factory itself found out has its own. */
const FROM: Record<Ask['kind'], Parameters<typeof Sign>[0]['of']> = {
  question: 'interviewer',
  blueprint: 'architect',
  design: 'designer',
  release: 'release',
  failed: 'stopped',
  incident: 'stopped',
  rule: 'historian',
  proposal: 'watch',
}
export const KIND: Record<Ask['kind'], string> = {
  question: 'A question',
  blueprint: 'A plan',
  design: 'A design',
  release: 'A release',
  failed: 'Work that stopped',
  incident: 'Something broke',
  rule: 'A rule',
  proposal: 'A proposal',
}
export const Asker = ({ kind }: { kind: Ask['kind'] }) => (
  <span className="asker" title={KIND[kind]}>
    <Sign of={FROM[kind]} />
    <span className="sr">{KIND[kind]}: </span>
  </span>
)
export const keyOf = (a: Ask) => `${a.project}/${a.id}`

/** What cannot wait stands first: what is broken, then what only needs a yes, then what holds work up, then the rest. */
export const RANK: Record<Ask['kind'], number> = {
  incident: 0,
  failed: 0,
  release: 1,
  design: 1,
  blueprint: 1,
  question: 2,
  rule: 3,
  proposal: 3,
}
export const sorted = (asks: Ask[]) => {
  const at = [...new Set(asks.map((a) => a.project))]
  return [...asks].sort(
    (a, b) => RANK[a.kind] - RANK[b.kind] || (a.kind === 'question' ? at.indexOf(a.project) - at.indexOf(b.project) : 0),
  )
}
const hours = (since: number) => (Date.now() - since) / 3600e3
/** How long something has waited: said by its colour as well, once it is a day. */
export const age = (since: number) => (hours(since) > 72 ? 'late' : hours(since) > 24 ? 'old' : undefined)
export const waited = (since: number) => {
  const h = hours(since)
  return h < 1 ? 'new' : h < 24 ? `${Math.floor(h)} h` : plural(Math.floor(h / 24), 'day')
}

/** On the first page: what needs the owner over all products, each one press from its answer. */
export function Waits({ cards, room }: { cards: ProjectCard[]; /** How many fit. */ room: number }) {
  const { state } = useStore(),
    { data } = useLoad<Ask[]>('/inbox', state)
  if (!data?.length) return null
  // One of a product stands for its others of the same kind, so that a long list of questions does not hide a release.
  const seen = new Map<string, number>()
  const firsts = sorted(data).filter((a) => {
    const k = `${a.project} ${a.kind}`,
      n = seen.get(k) ?? 0
    seen.set(k, n + 1)
    return a.kind !== 'rule' && !n
  })
  const shown = (firsts.length ? firsts : sorted(data)).slice(0, room)
  return (
    <section className="waits" aria-label="What waits for you">
      <h3>
        {plural(data.length, 'decision')} {data.length === 1 ? 'waits' : 'wait'} for you
      </h3>
      <ul>
        {shown.map((a) => {
          const more = (seen.get(`${a.project} ${a.kind}`) ?? 1) - 1
          return (
            <li key={keyOf(a)}>
              <a href={`#/inbox?at=${encodeURIComponent(keyOf(a))}`}>
                <Asker kind={a.kind} />
                <b>{a.title}</b>
                <small>
                  {cards.find((c) => c.project.id === a.project)?.project.name ?? a.project}
                  {more > 0 && `, and ${plural(more, 'more question')}`}
                </small>
                <time className={age(a.since)} dateTime={new Date(a.since).toISOString()}>
                  {waited(a.since)}
                </time>
              </a>
            </li>
          )
        })}
      </ul>
      {data.length > shown.length && (
        <a className="link" href="#/inbox">
          See all {data.length}
        </a>
      )}
    </section>
  )
}
