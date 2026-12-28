import { Suspense, lazy, useEffect } from 'react'
import type { Attention, ProjectView } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { refresh, useStore } from '../store.ts'
import { go, href } from '../router.ts'
import type { Route, ViewName } from '../router.ts'
import { PHASE, lead } from '../format.ts'
import { isLimit, isLost } from '../sentences.ts'
import { Pads } from '../Proof.tsx'
import { Picture } from '../pictures.tsx'
import { Promises } from './Promises.tsx'
import { ActionError, Empty, Icon, Loading, Problem, useAction } from '../ui.tsx'
import { Product } from './Product.tsx'
import { Switcher } from '../Bar.tsx'
import { Top } from '../Top.tsx'
import { AtWork } from './AtWork.tsx'
import { LABEL, shownIn } from '../places.ts'
import { useWide } from '../room.tsx'
import { proofWords } from '../Proof.tsx'
import { Mark } from '../ui.tsx'
import { Small } from './Home.tsx'
import { doubts, standing, weak } from '../standing.tsx'

const Design = lazy(() => import('./Design.tsx'))
const Plan = lazy(() => import('./Plan.tsx'))
const Code = lazy(() => import('./Code.tsx'))
const Live = lazy(() => import('./Live.tsx').then((m) => ({ default: m.Live })))
const Report = lazy(() => import('./Report.tsx'))
const Operate = lazy(() => import('./Operate.tsx'))

/** The server says what is running; when nothing is, say why. */
function now(view: ProjectView): string {
  if (view.project.paused) return 'Paused'
  if (view.activity) return view.activity
  if (view.attention.some((a) => a.kind === 'questions' || a.kind.startsWith('approve'))) return 'Waiting for you'
  const paused = view.runs.find((r) => r.status === 'parked')
  if (paused)
    return isLost(paused.error)
      ? 'No connection, goes on when it is back'
      : isLimit(paused.error)
        ? 'Paused at your spending limit'
        : 'Waiting for the model limit to reset'
  // A tool for the command line is there to be started. Nothing of it runs in between.
  return view.phase === 'live' && !view.liveUrl ? 'Ready to use' : PHASE[view.phase]
}

function attentionLink(id: string, a: Attention): { to: string; verb: string } {
  if (a.kind === 'approve-design') return { to: href(id, 'design'), verb: 'Review design' }
  if (a.kind === 'approve-blueprint') return { to: href(id), verb: 'Read the plan' }
  if (a.kind === 'questions') return { to: '#/inbox', verb: 'Answer questions' }
  if (a.kind === 'approve-release') return { to: '#/inbox', verb: 'Decide' }
  if (a.kind === 'incident') return { to: href(id, 'operate', { at: 'issues' }), verb: 'See what happened' }
  return { to: href(id, 'operate', { at: 'runs', ...(a.run ? { run: a.run } : {}) }), verb: 'See what stopped it' }
}

/** What only has to be answered is a key; what is broken has something to say and keeps a line of its own. */
const isAsked = (a: Attention) => a.kind === 'questions' || a.kind.startsWith('approve')
function Asked({ view, here }: { view: ProjectView; here: ViewName }) {
  const id = view.project.id,
    release = view.attention.find((x) => x.kind === 'approve-release'),
    a = view.attention.find((x) => isAsked(x) && x.kind !== 'approve-release') ?? release,
    link = a && attentionLink(id, a),
    also = release && a !== release ? ' and a release' : ''
  // Where the release stands with its answers already, no key leads there.
  return a && link!.to !== href(id, here) && !(a === release && here === 'changes') ? (
    <a className="button asked-key" href={link!.to} title={a.detail}>
      <span>{a === release ? 'A release' : a.title.replace(/ to answer$/, '') + (a.kind === 'questions' ? also : '')}</span>
      <b>{a.kind === 'questions' ? (also ? 'Decide' : 'Answer') : link!.verb}</b>
    </a>
  ) : null
}
function AttentionStrip({ view, here }: { view: ProjectView; here: ViewName }) {
  const wide = useWide(),
    { busy, error, act } = useAction()
  // A release is decided on the page of its change, where the question stands with its answers.
  const id = view.project.id,
    open = view.attention.filter((a) => a.kind !== 'approve-release' && !(isAsked(a) && (wide || here !== 'product')))
  if (!open.length) return null
  return (
    <section className="attention glass" aria-label="Needs you">
      <ul>
        {open.map((a) => {
          const link = attentionLink(id, a)
          return (
            <li key={a.kind + a.since + a.title} className={`attention-${a.kind}`}>
              <p>
                <strong>{a.title}</strong> <span>{a.detail}</span>
              </p>
              {a.kind === 'failed' && a.run && (
                <button
                  className="key"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await post(`/runs/${a.run}/retry`)
                      await refresh()
                    })
                  }
                >
                  Try again
                </button>
              )}
              {link.to !== href(id, here) && (
                <a className="button key" href={link.to}>
                  {link.verb}
                </a>
              )}
            </li>
          )
        })}
      </ul>
      <ActionError error={error} />
    </section>
  )
}

/** The other products, one press away, on the same page of theirs. */
function Others({ id, view }: { id: string; view: ViewName }) {
  const { state } = useStore(),
    all = (state?.projects ?? []).filter((c) => c.project.id !== id)
  return (
    <nav id="products" popover="auto" className="others glass" aria-label="Other products">
      <ul>
        {all.map((c) => {
          const s = standing(c)
          return (
            <li key={c.project.id}>
              <a
                href={href(c.project.id, view === 'design' || view === 'changes' ? 'product' : view)}
                onClick={() => document.getElementById('products')?.hidePopover()}
              >
                <span className="other-shot">
                  <Small card={c} />
                </span>
                <b>{c.project.name}</b>
                <small className={s.tone}>{s.word}</small>
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** What else is going on, always in sight: whoever needs you first. */
function Beside({ id }: { id: string }) {
  const { state } = useStore(),
    rank = { broken: 0, needs: 1, working: 2, quiet: 3 },
    all = (state?.projects ?? [])
      .filter((c) => c.project.id !== id && !c.project.archived)
      .map((c) => ({ c, s: standing(c) }))
      .sort((a, b) => rank[a.s.tone] - rank[b.s.tone])
  return all.length ? (
    <nav className="beside-it" aria-label="Your other products">
      <h2>Other products</h2>
      <ul>
        {all.slice(0, 5).map(({ c, s }) => (
          <li key={c.project.id}>
            <a href={href(c.project.id)}>
              <b>{c.project.name}</b>
              <small className={s.tone}>{s.word}</small>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  ) : null
}

export function ProjectShell({ route, find }: { route: Route; find: () => void }) {
  const { view, state, error, offline } = useStore()
  const { busy, error: failed, act } = useAction()
  const id = route.project!

  const ready = view?.project.id === id ? view : null,
    card = state?.projects.find((c) => c.project.id === id)
  const waits = !!ready && !ready.project.paused && !ready.activity && now(ready) === 'Waiting for you'
  const held = ready?.attention.filter((a) => a.kind === 'approve-release').length ?? 0
  const wide = useWide()
  const [about] = lead(ready?.blueprint?.summary ?? ready?.brief?.summary ?? ready?.project.idea ?? card?.project.idea ?? '')
  useEffect(() => {
    document.querySelector('.places [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [route.view, !ready])
  // J and K walk the promises, Escape goes back to all of them.
  useEffect(() => {
    if (!ready) return
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return
      if (e.key === 'Escape' && route.claim) return go(href(id, 'promises'))
      const t = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey || t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      if ((e.key !== 'j' && e.key !== 'k') || (route.view !== 'promises' && route.view !== 'product')) return
      const all = ready.map.capabilities.flatMap((c) => c.claims.map((x) => x.id)),
        at = route.claim ? all.indexOf(route.claim) : -1
      const next = all[e.key === 'j' ? at + 1 : Math.max(0, at - 1)]
      if (next) go(href(id, 'promises', { claim: next }))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [ready, route, id])

  return (
    <div className="in-product">
      <Top at={null} find={find}>
        {wide && (
          <>
            <div className="titled">
              <h1>{ready?.project.name ?? card?.project.name ?? 'Project'}</h1>
              {(state?.projects.length ?? 0) > 1 && <Switcher id={id} view={route.view} />}
              <b key={route.view}>{LABEL[route.view]}</b>
              {ready && !waits && (
                <p role="status" className={ready.activity && !ready.project.paused ? 'at-work' : undefined}>
                  {ready.activity && !ready.project.paused ? (
                    <a href="#/agents" title="Who works on it">
                      {now(ready)}
                    </a>
                  ) : (
                    now(ready)
                  )}
                </p>
              )}
              {ready && <Asked view={ready} here={route.view} />}
            </div>
            <ActionError error={failed} />
            {ready && !!ready.map.counts.proven && (
              <a
                className="sum"
                href={href(id, doubts(ready) ? 'operate' : 'promises')}
                title={doubts(ready) ? `But ${doubts(ready)}` : undefined}
              >
                <Mark
                  state={
                    ready.map.counts.refuted
                      ? 'refuted'
                      : ready.map.counts.stale
                        ? 'stale'
                        : ready.map.counts.unproven
                          ? 'unproven'
                          : 'proven'
                  }
                  label={false}
                />
                <span>{proofWords(ready.map.counts)}</span>
                {doubts(ready) && (
                  <span className="yet">
                    <Icon name="warn" />
                    {weak(ready)}
                  </span>
                )}
              </a>
            )}
            {ready && (ready.project.paused || !!ready.activity) && (
              <span className="keys">
                <button
                  className="icon-button"
                  aria-label={ready.project.paused ? 'Resume work' : 'Pause work'}
                  disabled={busy || offline}
                  title={ready.project.paused ? 'Agents continue where they stopped' : 'Agents stop after their current step'}
                  onClick={() =>
                    void act(async () => {
                      await api('PATCH', `/projects/${id}`, { paused: !ready.project.paused })
                      await refresh()
                    })
                  }
                >
                  <Icon name={ready.project.paused ? 'play' : 'pause'} />
                </button>
              </span>
            )}
          </>
        )}
      </Top>
      <div className="app">
        {!wide && (
          <aside className="rail glass">
            <div className="rail-keys">
              <a className="key named" href="#/" title="All products">
                <Icon name="back" />
                <span>Products</span>
              </a>
              <a className="key named" href="#/inbox" aria-label={state?.asks ? `Inbox, ${state.asks} waiting for you` : 'Inbox'}>
                <span>Inbox</span>
                {!!state?.asks && <b className="count">{state.asks}</b>}
              </a>
              <button className="key icon-button" onClick={find} aria-label="Search and commands" title="Search and commands (Ctrl K)">
                <Icon name="search" />
              </button>
            </div>
            <h1>
              <span>{ready?.project.name ?? card?.project.name ?? 'Project'}</span>
              {(state?.projects.length ?? 0) > 1 && (
                <button
                  className="quiet icon-button switch"
                  popoverTarget="products"
                  aria-label="Go to another product"
                  title="Go to another product"
                >
                  <Icon name="chevron" />
                </button>
              )}
            </h1>
            <Others id={id} view={route.view} />
            <p className="about">{about}</p>
            <ActionError error={failed} />
            <nav aria-label="Views" className="places">
              {shownIn(card, ready).map((v, i) => (
                <a key={v} href={href(id, v)} aria-current={route.view === v ? 'page' : undefined} title={`${LABEL[v]} (press ${i + 1})`}>
                  {LABEL[v]}
                  {v === 'changes' && held > 0 && (
                    <b className="count">
                      <span className="sr">, waiting for you: </span>
                      {held}
                    </b>
                  )}
                </a>
              ))}
            </nav>
            <Beside id={id} />
            <div className="rail-foot">
              {ready && (
                <div className={`now-row${ready.activity || ready.project.paused ? '' : ' calm'}`}>
                  <p className={`now${ready.activity && !ready.project.paused ? ' working' : ''}`} role="status">
                    {ready.activity && !ready.project.paused ? (
                      <a href="#/agents" title="Who works on it">
                        {now(ready)}
                      </a>
                    ) : waits ? (
                      <a className="needs" href="#/inbox">
                        A decision waits for you
                      </a>
                    ) : (
                      now(ready)
                    )}
                  </p>
                  {(ready.project.paused || !!ready.activity) && (
                    <button
                      className="key icon-button"
                      aria-label={ready.project.paused ? 'Resume work' : 'Pause work'}
                      disabled={busy || offline}
                      title={ready.project.paused ? 'Agents continue where they stopped' : 'Agents stop after their current step'}
                      onClick={() =>
                        void act(async () => {
                          await api('PATCH', `/projects/${id}`, { paused: !ready.project.paused })
                          await refresh()
                        })
                      }
                    >
                      <Icon name={ready.project.paused ? 'play' : 'pause'} />
                    </button>
                  )}
                </div>
              )}
              {ready && <Pads project={id} map={ready.map} selected={route.claim} />}
              {ready && ready.map.counts.proven > 0 && doubts(ready) && (
                <p className="but">
                  <a href={href(id, 'operate')}>But {doubts(ready)}</a>
                </p>
              )}
            </div>
          </aside>
        )}
        <div className="stage">
          {ready && <AttentionStrip view={ready} here={route.view} />}
          <main id="main" tabIndex={-1} className={`view view-${route.view}`}>
            {!ready && error && <Problem error={error} retry={() => void refresh()} />}
            {!ready &&
              !error &&
              (card?.shot ? (
                <div className="window">
                  <Picture project={id} name={card.shot} />
                </div>
              ) : (
                <Loading label="Loading project" />
              ))}
            {ready && (
              <Suspense fallback={<Loading label="Loading view" />}>
                {route.view === 'product' && <Product view={ready} shot={card?.shot ?? null} />}
                {route.view === 'live' && (
                  <div className="sheet">
                    <Live view={ready} />
                  </div>
                )}
                {route.view === 'promises' && <Promises view={ready} claim={route.claim} />}
                {route.view === 'changes' && (
                  <div className="sheet">
                    {ready.changes.length ? (
                      <Report view={ready} route={route} />
                    ) : (
                      <Empty title="No change yet">
                        <p>What you ask for after the first version is kept here, each with its proof.</p>
                      </Empty>
                    )}
                  </div>
                )}
                {route.view === 'design' && (
                  <div className="sheet">
                    <Design view={ready} />
                  </div>
                )}
                {route.view === 'plan' && (
                  <div className="sheet">
                    <Plan view={ready} at={route.at} />
                  </div>
                )}
                {route.view === 'code' && (
                  <div className="sheet">
                    <Code view={ready} route={route} />
                  </div>
                )}
                {route.view === 'operate' && (
                  <div className="sheet">
                    <Operate view={ready} route={route} />
                  </div>
                )}
              </Suspense>
            )}
          </main>
          {ready && route.view !== 'product' && <AtWork view={ready} />}
        </div>
      </div>
    </div>
  )
}
