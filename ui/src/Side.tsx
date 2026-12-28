import { useLayoutEffect, useRef } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { useStore } from './store.ts'
import { HALLS, href } from './router.ts'
import type { Hall, Route, ViewName } from './router.ts'
import { Icon } from './ui.tsx'
import { HALL, hallHref } from './Top.tsx'
import { Capacity, standing } from './standing.tsx'
import { ask, inWindow, useSide } from './room.tsx'
import { LABEL, VIEW_SIGN, shownIn } from './places.ts'
import { Small } from './views/Home.tsx'

/** Where nothing is pressed the window is taken by the hand; twice makes it large. */
export const hold = {
  onPointerDown: (e: PointerEvent) => {
    if (e.button === 0 && !(e.target as HTMLElement).closest('a, button, input, select, textarea, [popover]')) {
      if (e.detail < 2) ask('move')
    }
  },
  onDoubleClick: (e: { target: EventTarget }) => {
    if (!(e.target as HTMLElement).closest('a, button, input')) ask('zoom')
  },
}
const SIGN = { home: 'grid', inbox: 'inbox', agents: 'people', time: 'clock', how: 'flow' } as const

/** One light for the whole sidebar: it goes to where you are, and never jumps. */
function useGlide(route: Route, shown: unknown) {
  const box = useRef<HTMLDivElement>(null),
    light = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const b = box.current!,
      l = light.current!
    const place = () => {
      const on = b.querySelector<HTMLElement>('[aria-current="page"]')
      if (!on) return void (l.style.opacity = '0')
      const o = b.getBoundingClientRect(),
        r = on.getBoundingClientRect()
      const first = l.style.opacity !== '1'
      if (first) l.style.transition = 'none'
      l.style.opacity = '1'
      l.style.transform = `translate(${r.left - o.left}px, ${r.top - o.top + b.scrollTop}px)`
      l.style.width = `${r.width}px`
      l.style.height = `${r.height}px`
      if (first) {
        l.getBoundingClientRect()
        l.style.transition = ''
      }
    }
    place()
    b.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
    const seen = new ResizeObserver(place)
    for (const e of b.children) seen.observe(e)
    return () => seen.disconnect()
  }, [route.project, route.view, route.hall, shown])
  return { box, light }
}
/** Up and down go through everything in the sidebar. */
function walk(e: KeyboardEvent<HTMLElement>) {
  if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.altKey || e.ctrlKey || e.metaKey) return
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('a')],
    next = all[all.indexOf(e.target as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)]
  if (!next) return
  e.preventDefault()
  next.focus()
}

/** Everything there is, in one place: what waits, who works, and every product with its pages under its name. */
export function Side({
  route,
  at,
  find,
  make,
  look,
}: {
  route: Route
  /** The product that is on show, on the page of all of them. */ at: string | null
  find: () => void
  make: () => void
  look: (project: string | null) => void
}) {
  const { state, view } = useStore(),
    asks = state?.asks ?? 0,
    working = state?.working ?? 0,
    hall: Hall | null = route.project ? null : route.hall
  const products = (state?.projects ?? [])
    .filter((c) => !c.project.archived || c.project.id === route.project)
    .sort((a, b) => b.project.created - a.project.created)
  const out = useSide(),
    { box, light } = useGlide(route, `${products.length} ${!!view}`)
  return (
    <aside className="sidebar" aria-label="Ptah" inert={!out} data-away={out ? undefined : ''}>
      <div className="side-top" {...hold}>
        {inWindow && (
          <span className="lights">
            <button onClick={() => ask('close')} aria-label="Close the window">
              <svg viewBox="0 0 8 8" aria-hidden="true">
                <path d="M1.6 1.6l4.8 4.8M6.4 1.6L1.6 6.4" />
              </svg>
            </button>
            <button onClick={() => ask('minimise')} aria-label="Put the window away">
              <svg viewBox="0 0 8 8" aria-hidden="true">
                <path d="M1.2 4h5.6" />
              </svg>
            </button>
            <button onClick={() => ask('zoom')} aria-label="Make the window large">
              <svg viewBox="0 0 8 8" aria-hidden="true">
                <path d="M4 1.2v5.6M1.2 4h5.6" />
              </svg>
            </button>
          </span>
        )}
        <a className="brand" href="#/">
          <strong>Ptah</strong>
        </a>
      </div>
      <button className="side-find" onClick={find} title="Search and commands (Ctrl K)">
        <Icon name="search" />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="side-all" ref={box} onKeyDown={walk}>
        <i className="side-light" ref={light} aria-hidden="true" />
        <nav aria-label="Ptah" className="side-halls">
          {HALLS.map((h) => (
            <a
              key={h}
              href={hallHref(h)}
              aria-current={h === hall ? 'page' : undefined}
              title={`${HALL[h]} (${h === 'home' ? 'P' : h[0]!.toUpperCase()})`}
            >
              <Icon name={SIGN[h]} />
              <span>{HALL[h]}</span>
              {h === 'inbox' && asks > 0 && (
                <b>
                  <span className="sr">, </span>
                  {asks}
                  <span className="sr"> waiting for you</span>
                </b>
              )}
              {h === 'agents' && working > 0 && (
                <b className="at-it">
                  <span className="sr">, </span>
                  {working}
                  <span className="sr"> at work</span>
                </b>
              )}
            </a>
          ))}
        </nav>
        <div className="side-products">
          <h2>
            <span>Your products</span>
            <button className="icon-button" onClick={make} aria-label="Make something new" title="Make something new (N)">
              <Icon name="plus" />
            </button>
          </h2>
          <ul onMouseLeave={() => look(null)}>
            {products.map((c) => {
              const s = standing(c),
                id = c.project.id,
                open = id === route.project,
                ready = open && view?.project.id === id ? view : null
              return (
                <li key={id} className={open ? 'open' : id === at ? 'shown' : undefined}>
                  <a
                    className="side-product"
                    href={href(id)}
                    aria-current={open ? 'true' : undefined}
                    onMouseEnter={() => look(id)}
                    onFocus={() => look(id)}
                  >
                    <Small card={c} />
                    <span>
                      <b>{c.project.name}</b>
                      <small className={`is-${s.tone}`}>{s.word}</small>
                    </span>
                  </a>
                  {open && (
                    <div className="unfolds">
                      <nav aria-label="Views" className="places">
                        {shownIn(c, ready).map((v: ViewName, i) => {
                          const held = v === 'changes' ? (ready?.attention.filter((a) => a.kind === 'approve-release').length ?? 0) : 0
                          return (
                            <a
                              key={v}
                              href={href(id, v)}
                              aria-current={route.view === v ? 'page' : undefined}
                              title={`${LABEL[v]} (press ${i + 1})`}
                            >
                              <Icon name={VIEW_SIGN[v]} />
                              <span>{LABEL[v]}</span>
                              {held > 0 && (
                                <b>
                                  <span className="sr">, waiting for you: </span>
                                  {held}
                                </b>
                              )}
                            </a>
                          )
                        })}
                      </nav>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </div>
      <a
        className="side-foot"
        href="#/account"
        title="Access to the models, and what was used"
        aria-current={hall === 'account' ? 'page' : undefined}
      >
        {state?.capacity ? (
          <Capacity c={state.capacity} />
        ) : (
          <span className="to-account">
            <Icon name="gear" />
            Account
          </span>
        )}
      </a>
    </aside>
  )
}
