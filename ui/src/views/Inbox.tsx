import { useEffect, useMemo, useState } from 'react'
import type { Ask, ProjectCard } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { refresh, useStore } from '../store.ts'
import { href } from '../router.ts'
import { plural, when } from '../format.ts'
import { Icon, Loading, Problem, coded, useLoad } from '../ui.tsx'
import { Top } from '../Top.tsx'
import { Small } from './Home.tsx'
import { Answers, TryFirst } from './Decide.tsx'
import { Evidence } from './Report.tsx'

const SIGN = {
  question: 'ask',
  blueprint: 'plan',
  design: 'look',
  release: 'go',
  failed: 'warn',
  incident: 'warn',
  rule: 'rule',
  proposal: 'plan',
} as const
/** How long something has waited: said by its colour as well, once it is a day. */
const age = (since: number) => {
  const h = (Date.now() - since) / 3600e3
  return h > 72 ? 'late' : h > 24 ? 'old' : undefined
}
const waited = (since: number) => {
  const h = (Date.now() - since) / 3600e3
  return h < 1 ? 'new' : h < 24 ? `${Math.floor(h)} h` : `${Math.floor(h / 24)} d`
}
const key = (a: Ask) => `${a.project}/${a.id}`
const KIND: Record<Ask['kind'], string> = {
  question: 'A question',
  blueprint: 'A plan',
  design: 'A design',
  release: 'A release',
  failed: 'Work that stopped',
  incident: 'Something broke',
  rule: 'A rule',
  proposal: 'A proposal',
}

/** One decision, with everything it takes to decide it. */
function Decision({
  ask,
  card,
  settle,
  later,
  more,
  nth,
  of,
  step,
  also,
}: {
  nth: number
  of: number
  step: (n: number) => void
  also: number
  ask: Ask
  card: ProjectCard | undefined
  settle: (choice: string | null, text: string) => Promise<boolean>
  later: () => void
  more: boolean
}) {
  // A picture of the product says something about a decision only where the decision is about what people see.
  const picture = !ask.change && card?.shot && ['design', 'question', 'incident', 'failed'].includes(ask.kind)
  const others = (
    <>
      {more && (
        <button className="quiet" onClick={later} title="Decide later (L)">
          Decide later
        </button>
      )}
      {ask.see && <a href={href(ask.project, ask.see.view, { at: ask.see.at })}>{ask.see.label}</a>}
    </>
  )
  return (
    <article className={`decision${ask.change || picture || ask.holds ? '' : ' alone'}`} aria-label={ask.title}>
      <div className="deciding">
        {of > 1 && (
          <p className="which">
            <button className="quiet" onClick={() => step(-1)} aria-label="The one before">
              <Icon name="back" />
            </button>
            {nth} of {of}
            <button className="quiet" onClick={() => step(1)} aria-label="The next one">
              <Icon name="chevron" />
            </button>
          </p>
        )}
        <p className="whose">
          {card ? <a href={href(ask.project)}>{card.project.name}</a> : ask.project}
          <span>
            {ask.by}, {when(ask.since)}
          </span>
        </p>
        <h1>{ask.title}</h1>
        {ask.why && <p className="why">{coded(ask.why)}</p>}
        {ask.points.length > 0 &&
          !ask.change &&
          (ask.kind === 'rule' ? (
            <blockquote>
              {ask.points.map((x) => (
                <p key={x}>{coded(x)}</p>
              ))}
            </blockquote>
          ) : (
            <ul className="points">
              {ask.points.slice(0, 6).map((x) => (
                <li key={x}>{coded(x)}</li>
              ))}
              {ask.points.length > 6 && <li className="muted">and {plural(ask.points.length - 6, 'more', 'more')}</li>}
            </ul>
          ))}
        <Answers ask={ask} settle={settle} keys />
        {ask.kind === 'release' ? <TryFirst project={ask.project}>{others}</TryFirst> : <div className="decision-foot">{others}</div>}
      </div>
      {ask.change ? (
        <Evidence project={ask.project} change={ask.change} points={ask.points} />
      ) : (
        (picture || ask.holds) && (
          <div className="beside">
            {picture && (
              <a
                className="decided-about"
                href={ask.see ? href(ask.project, ask.see.view, { at: ask.see.at }) : href(ask.project)}
                tabIndex={-1}
                aria-hidden="true"
              >
                <Small card={card!} />
              </a>
            )}
            {ask.holds && (
              <section className="holds">
                <h2>{ask.kind === 'failed' ? 'What stopped' : 'Waits for your answer'}</h2>
                <b>{ask.holds.what}</b>
                <p>{ask.holds.words.length > 420 ? `${ask.holds.words.slice(0, 419)}\u2026` : ask.holds.words}</p>
                {also > 0 && <small>{plural(also, 'more question')} about it, and then it goes on by itself.</small>}
                {!also && <small>{ask.kind === 'failed' ? 'What was finished is kept.' : 'With this answer it goes on by itself.'}</small>}
              </section>
            )}
          </div>
        )
      )}
    </article>
  )
}
/** What cannot wait stands first: what is broken, then what only needs a yes, then what holds work up, then the rest. */
const RANK: Record<Ask['kind'], number> = { incident: 0, failed: 0, release: 1, design: 1, blueprint: 1, question: 2, rule: 3, proposal: 3 }
const BAND = ['Broken or stopped', 'Ready for your yes', 'Work waits for an answer', 'Whenever you like']
const sorted = (asks: Ask[]) => {
  const at = [...new Set(asks.map((a) => a.project))]
  return [...asks].sort(
    (a, b) => RANK[a.kind] - RANK[b.kind] || (a.kind === 'question' ? at.indexOf(a.project) - at.indexOf(b.project) : 0),
  )
}
/** What waits, as a list that can be read at a glance: the decision in full, and under it whose it is. */
function Waiting({ asks, at, names, show }: { asks: Ask[]; at: Ask; names: Map<string, ProjectCard>; show: (a: Ask) => void }) {
  const name = (a: Ask) => names.get(a.project)?.project.name ?? a.project,
    groups: [string, Ask[]][] = []
  for (const a of asks) {
    const t = BAND[RANK[a.kind]]!,
      g = groups.at(-1)
    if (g?.[0] === t) g[1].push(a)
    else groups.push([t, [a]])
  }
  const under = (a: Ask) => {
    if (a.kind === 'rule') return 'A rule for everything you make'
    return a.kind === 'question' ? '' : name(a)
  }
  return (
    <nav className="waiting" aria-label="What waits for you">
      {groups.map(([title, list]) => (
        <section key={title}>
          <h2>
            <span>{title}</span>
            <span>{list.length}</span>
          </h2>
          <ol>
            {list.map((a, n) => (
              <li key={key(a)}>
                {a.kind === 'question' && list[n - 1]?.project !== a.project && <p className="of">{name(a)}</p>}
                <button className="quiet" aria-current={a === at ? 'true' : undefined} onClick={() => show(a)}>
                  <span className={`sign sign-${a.kind}`} title={KIND[a.kind]}>
                    <Icon name={SIGN[a.kind]} />
                    <span className="sr">{KIND[a.kind]}: </span>
                  </span>
                  <b>{a.kind === 'rule' ? (a.points[0] ?? a.title) : a.title}</b>
                  {a.kind !== 'rule' && (
                    <time className={age(a.since)} dateTime={new Date(a.since).toISOString()}>
                      {waited(a.since)}
                    </time>
                  )}
                  {under(a) && <small>{under(a)}</small>}
                </button>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </nav>
  )
}

/** Every decision that waits for the owner, over all products, one at a time. */
export function Inbox({
  ask: asked,
  find,
  near,
}: {
  /** The one a link asked for. */ ask: string | null
  find: () => void
  near: (project: string | null) => void
}) {
  const { state } = useStore(),
    { data, error, reload } = useLoad<Ask[]>('/inbox', state)
  const [put, setPut] = useState<string[]>([]),
    [at, setAt] = useState<string | null>(null),
    [done, setDone] = useState<string[]>([])
  const cards = new Map((state?.projects ?? []).map((c) => [c.project.id, c]))
  // What was put off comes last. What was settled is gone at once, before the server has said so.
  const asks = useMemo(
    () => sorted((data ?? []).filter((a) => !done.includes(key(a)))).sort((a, b) => put.indexOf(key(a)) - put.indexOf(key(b))),
    [data, put, done],
  )
  const ask = asks.find((a) => key(a) === at) ?? asks[0],
    i = ask ? asks.indexOf(ask) : -1
  useEffect(() => {
    if (asked) setAt(asked)
  }, [asked])
  useEffect(() => {
    near(ask?.project ?? null)
  }, [ask?.project])
  const step = (n: number) => {
    const x = asks[(i + n + asks.length) % asks.length]
    if (x) setAt(key(x))
  }
  const later = () => {
    if (!ask || asks.length < 2) return
    setPut((p) => [...p.filter((x) => x !== key(ask)), key(ask)])
    setAt(null)
  }
  const settle = async (choice: string | null, text: string) => {
    const a = ask!
    await post(`/projects/${a.project}/settle`, { id: a.id, choice, text })
    setDone((d) => [...d, key(a)])
    const next = asks[i + 1]
    setAt(next ? key(next) : null)
    await refresh()
    reload()
    return true
  }
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) ||
        document.querySelector('dialog[open]')
      )
        return
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault()
        step(1)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault()
        step(-1)
      } else if (e.key === 'l') later()
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  })
  const working = state?.working ?? 0
  return (
    <main id="main" tabIndex={-1} className="inbox">
      <Top at="inbox" find={find} />
      {error && !data && <Problem error={error} retry={reload} />}
      {!data && !error && <Loading label="Loading what waits for you" />}
      {data && !ask && (
        <div className="settled">
          <span className="pad pad-proven" aria-hidden="true" />
          <h1>{done.length ? 'All decided' : 'Nothing waits for you'}</h1>
          <p>
            {working ? (
              <>
                <a href="#/agents">{plural(working, 'agent')}</a> {working === 1 ? 'goes' : 'go'} on working. You will find it here when one
                needs you.
              </>
            ) : (
              'When something needs a decision only you can make, you will find it here.'
            )}
          </p>
          <p>
            Want to be asked more often, or less? You choose that in <a href="#/how">How we work</a>.
          </p>
        </div>
      )}
      {ask && (
        <div className="desk">
          {asks.length > 1 && <Waiting asks={asks} at={ask} names={cards} show={(a) => setAt(key(a))} />}
          <Decision
            key={key(ask)}
            ask={ask}
            card={cards.get(ask.project)}
            settle={settle}
            later={later}
            more={asks.length > 1}
            nth={i + 1}
            of={asks.length}
            step={step}
            also={asks.filter((a) => a !== ask && a.project === ask.project && a.kind === 'question' && ask.kind === 'question').length}
          />
        </div>
      )}
    </main>
  )
}
