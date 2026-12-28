import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { ProjectCard, WorkView } from '../../../src/kernel/types.ts'
import { refresh, useStore } from '../store.ts'
import { href } from '../router.ts'
import { plural } from '../format.ts'
import { Sign } from '../marks.tsx'
import { Loading, Problem, useLoad } from '../ui.tsx'
import { Flight, isLive } from '../Lanes.tsx'
import { Small } from './Home.tsx'
import { Top } from '../Top.tsx'

/** Everything that hangs from something else carries its own name and the name of what it hangs from. */
const joint = (id: string, from: string, live: boolean) => ({ 'data-node': id, 'data-from': from, ...(live ? { 'data-live': '' } : {}) })

interface Branch {
  d: string
  live: boolean
  of: string
  /** The kind of work at its end. */ work: string
}
/** The branches, drawn from where things came to stand. Nothing here decides the layout, so text can be as long as it is. */
function useBranches(tree: { current: HTMLDivElement | null }, version: unknown) {
  const [branches, setBranches] = useState<Branch[]>([])
  useLayoutEffect(() => {
    const box = tree.current
    if (!box) return
    const draw = () => {
      const across = getComputedStyle(box).display === 'flex',
        o = box.getBoundingClientRect(),
        nodes = [...box.querySelectorAll<HTMLElement>('[data-node]')],
        at = new Map(nodes.map((n) => [n.dataset['node']!, n]))
      const next = nodes.flatMap((n): Branch[] => {
        const p = at.get(n.dataset['from'] ?? '')
        if (!p) return []
        const a = p.getBoundingClientRect(),
          b = n.getBoundingClientRect(),
          x2 = b.left - o.left,
          y2 = b.top - o.top + b.height / 2
        const of = n.closest<HTMLElement>('[data-of]')?.dataset['of'] ?? '',
          live = 'live' in n.dataset,
          work = n.dataset['work'] ?? ''
        if (!across) {
          const x1 = a.left - o.left + 15,
            y1 = a.bottom - o.top + 3,
            r = Math.min(12, x2 - x1)
          return [{ d: `M${x1} ${y1}V${y2 - r}Q${x1} ${y2} ${x1 + r} ${y2}H${x2 - 4}`, live, of, work }]
        }
        const x1 = a.right - o.left + 6,
          y1 = a.top - o.top + a.height / 2,
          end = x2 - 6,
          m = x1 + (end - x1) / 2
        return [
          {
            d: Math.abs(y1 - y2) < 1.5 ? `M${x1} ${y1}H${end}` : `M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${end} ${y2}`,
            live,
            of,
            work,
          },
        ]
      })
      setBranches((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
    }
    draw()
    const seen = new ResizeObserver(draw)
    seen.observe(box)
    for (const n of box.querySelectorAll('[data-node]')) seen.observe(n)
    return () => seen.disconnect()
  }, [version])
  return branches
}

/** The arrows walk the tree: right to who works for this, left to who it works for, up and down among equals. */
function walk(e: KeyboardEvent<HTMLElement>) {
  const here = (e.target as HTMLElement).closest<HTMLElement>('[data-node]')
  if (!here || !e.key.startsWith('Arrow') || e.altKey || e.ctrlKey || e.metaKey) return
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-node]')],
    up = (n: HTMLElement): number => {
      const p = all.find((x) => x.dataset['node'] === n.dataset['from'])
      return p ? 1 + up(p) : 0
    }
  const row = all.filter((n) => up(n) === up(here)),
    i = row.indexOf(here)
  const next =
    e.key === 'ArrowRight'
      ? all.find((n) => n.dataset['from'] === here.dataset['node'])
      : e.key === 'ArrowLeft'
        ? all.find((n) => n.dataset['node'] === here.dataset['from'])
        : row[i + (e.key === 'ArrowDown' ? 1 : -1)]
  const to = next && (next.matches('a') ? next : next.querySelector<HTMLElement>('a'))
  if (to) {
    e.preventDefault()
    to.focus()
  }
}

/** Everyone at work, on what, and for whom. */
export function Agents({ find, near }: { find: () => void; near: (project: string | null) => void }) {
  const { state } = useStore(),
    { data, error, reload } = useLoad<WorkView>('/work', state),
    tree = useRef<HTMLDivElement>(null)
  const cards = new Map<string, ProjectCard>((state?.projects ?? []).map((c) => [c.project.id, c]))
  const products = (data?.products ?? [])
      .filter((p) => cards.has(p.id))
      .sort((a, b) => Number(a.resting) - Number(b.resting) || (b.runs[0]?.run.updated ?? 0) - (a.runs[0]?.run.updated ?? 0)),
    working = products.filter((p) => p.runs.some(isLive))
  const n = products.reduce((s, p) => s + p.runs.reduce((t, r) => t + r.agents.filter((a) => a.status === 'running').length, 0), 0),
    first = working[0]?.id ?? products[0]?.id ?? null
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => near(first), [first])
  const busy = products.filter((p) => !p.resting),
    waits = busy.reduce((s, p) => s + p.runs.filter((r) => r.run.status === 'waiting').length, 0),
    rest = products.filter((p) => p.resting)
  const branches = useBranches(tree, data)
  return (
    <main id="main" tabIndex={-1} className="agents">
      <Top at="agents" find={find} />
      <h1>
        {!data
          ? 'Agents'
          : n
            ? `${plural(n, 'agent')} at work`
            : working.length
              ? 'Ptah is checking'
              : waits
                ? `${plural(waits, 'piece')} of work ${waits === 1 ? 'waits' : 'wait'} for you`
                : 'Everything is done'}
      </h1>
      {error && !data && (
        <Problem
          error={error}
          retry={() => {
            reload()
            void refresh()
          }}
        />
      )}
      {!data && !error && <Loading label="Loading agents" />}
      {data && !products.length && (
        <p className="muted">
          Agents appear here as soon as something is being made. <a href="#/">Make something new</a>
        </p>
      )}
      {busy.length > 0 && (
        <div className="lineage" ref={tree} onKeyDown={walk}>
          <svg className="branches" aria-hidden="true">
            {branches.map((b) => (
              <g key={b.d} className={`${b.live ? 'live' : ''}${b.work ? ` w-${b.work}` : ''}` || undefined}>
                <path d={b.d} />
                {b.live && <path className="flow" d={b.d} pathLength={100} />}
              </g>
            ))}
          </svg>
          <span className="trunk" data-node="factory" role="img" aria-label="Ptah">
            <Sign of="factory" />
          </span>
          <ul aria-label="Products">
            {busy.map((p) => {
              const c = cards.get(p.id)!,
                live = p.runs.some(isLive)
              return (
                <li key={p.id} data-of={p.id}>
                  <a className="maker" href={href(p.id)} {...joint(p.id, 'factory', live)}>
                    <Small card={c} />
                    <strong>{c.project.name}</strong>
                  </a>
                  <ul>
                    {p.runs.map((r) => (
                      <li key={r.run.id}>
                        <Flight r={r} joint={joint(r.run.id, p.id, isLive(r))} />
                      </li>
                    ))}
                  </ul>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {rest.length > 0 && (
        <section className="at-rest">
          <h2>{busy.length ? 'At rest' : 'The last work on each product'}</h2>
          <ul>
            {rest.map((p, i) => {
              const r = p.runs[0],
                face = (
                  <a className="for-product" href={href(p.id)} title={`Open ${cards.get(p.id)!.project.name}`}>
                    <Small card={cards.get(p.id)!} />
                    <strong>{cards.get(p.id)!.project.name}</strong>
                  </a>
                )
              return <li key={p.id}>{r ? <Flight r={r} face={face} first={!i && !busy.length} /> : face}</li>
            })}
          </ul>
        </section>
      )}
    </main>
  )
}
