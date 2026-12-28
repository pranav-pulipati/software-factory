import type { OverTime, ProjectCard } from '../../../src/kernel/types.ts'
import { Sign } from '../marks.tsx'
import { duration, money, plural, when } from '../format.ts'
import { href } from '../router.ts'

/** Where on the way a product is while something is being done for it. */
const AT = { discovery: 0, blueprint: 1, design: 1, building: 2, reviewing: 3, releasing: 4 } as const
const first = (t: string) => {
  const s = t.trim().split(/(?<=[.!?])\s|\n/)[0]!
  return s.length > 84 ? `${s.slice(0, 82).replace(/\s+\S*$/, '')}…` : s
}

/** What Ptah does, said once: from somebody's words to a product that runs. For a product it says what became of each step. */
export function Path({ card, past }: { card?: ProjectCard | undefined; past?: OverTime['products'][number] | undefined }) {
  const c = card?.counts,
    of = c ? c.proven + c.stale + c.refuted + c.unproven : 0,
    last = past?.versions.at(-1),
    now = card && !card.project.paused && card.activity ? ((AT as Record<string, number>)[card.phase] ?? null) : null,
    made = !!c && c.proven + c.stale + c.refuted > 0,
    // What was reached, whatever goes on now.
    reached = !card ? 5 : last || (made && now === null) ? 5 : (now ?? (of ? 2 : 1)),
    id = card?.project.id ?? ''
  const steps = [
    { of: 'you', name: 'You say it', says: card ? `“${first(card.project.idea)}”` : 'In your own words', to: href(id, 'plan') },
    {
      of: 'architect',
      name: 'It plans',
      says: card ? (of ? plural(of, 'requirement') : 'What it has to do') : 'It asks what is undecided and writes down what has to be true',
      to: href(id, 'promises'),
    },
    {
      of: 'builder',
      name: 'It builds',
      says: past?.seconds ? `${duration(0, past.seconds * 1000)} of work, ${money(past.costUsd)}` : 'Agents write it, side by side',
      to: href(id, 'live'),
    },
    {
      of: 'qa',
      name: 'It tests',
      says:
        card && made
          ? `${c!.proven} of ${of} met${past?.back.length ? `, sent back ${past.back.length === 1 ? 'once' : `${past.back.length} times`}` : ''}`
          : 'Other agents, who never saw the code, try every requirement',
      to: href(id, 'promises'),
    },
    {
      of: 'release',
      name: card && !last && made ? 'It hands it over' : 'It runs it',
      says: last
        ? card?.stopped
          ? `Version ${last.version}, stopped now`
          : `Version ${last.version} since ${when(last.at)}`
        : card && made
          ? 'Ready for you'
          : 'It goes live, is watched, and changes when you say so',
      to: href(id, last ? 'operate' : 'product'),
    },
  ] as const
  return (
    <ol className="path-of" aria-label={card ? `How ${card.project.name} came about` : 'What happens then'}>
      {steps.map((s, i) => {
        const words = (
          <>
            <Sign of={s.of} />
            <strong>{s.name}</strong>
            <span>{s.says}</span>
          </>
        )
        return (
          <li key={s.name} className={i === now ? 'now' : i < reached ? 'past' : 'ahead'} aria-current={i === now ? 'step' : undefined}>
            {card ? <a href={s.to}>{words}</a> : <div>{words}</div>}
          </li>
        )
      })}
    </ol>
  )
}
