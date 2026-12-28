import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { useStore } from './store.ts'
import { HALLS, go, type Hall } from './router.ts'
import { Icon } from './ui.tsx'
import { Tray } from './Tray.tsx'
import { Capacity } from './standing.tsx'
import { hold } from './Side.tsx'
import { useWide } from './room.tsx'
import { Where } from './Bar.tsx'
import { Here } from './people.tsx'

export const HALL: Record<Hall, string> = {
  home: 'Products',
  inbox: 'Inbox',
  agents: 'Agents',
  time: 'Timeline',
  how: 'Process',
  account: 'Account',
}
/** On a phone all five have to fit. */
const SHORT: Partial<Record<Hall, string>> = { time: 'Time' }
const KEY: Record<Hall, string> = { home: 'p', inbox: 'i', agents: 'a', time: 't', how: 'h', account: '' }
export const hallHref = (h: Hall) => (h === 'home' ? '#/' : `#/${h}`)

/** The same places from everywhere. The number at the inbox is the only count of what waits; the tray is who is at work. */
export function Top({ at, find, children }: { at: Hall | null; find: () => void; children?: ReactNode }) {
  const { state, projectId } = useStore(),
    wide = useWide(),
    asks = state?.asks ?? 0,
    working = state?.working ?? 0
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || document.querySelector('dialog[open]'))
        return
      const h = HALLS.find((x) => KEY[x] === e.key)
      if (h && h !== at) {
        e.preventDefault()
        go(hallHref(h))
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [at])
  // With the sidebar beside it, the top of a page only holds who is at work, and is where the window is taken hold of.
  if (wide)
    return (
      <header className="toolbar" {...hold}>
        <Where>{at && <p className="at-hall">{HALL[at]}</p>}</Where>
        {children}
        <Here project={at ? null : projectId} />
        {working > 0 && at !== 'agents' && <Tray working={working} />}
      </header>
    )
  return (
    <header className="home-top">
      <a className="brand" href="#/">
        <strong>Ptah</strong>
      </a>
      <nav aria-label="Ptah" className="halls">
        {HALLS.map((h) => (
          <a key={h} href={hallHref(h)} aria-current={h === at ? 'page' : undefined} title={`${HALL[h]} (${KEY[h].toUpperCase()})`}>
            {SHORT[h] ? (
              <>
                <span className="wide-only">{HALL[h]}</span>
                <span className="narrow-only">{SHORT[h]}</span>
              </>
            ) : (
              HALL[h]
            )}
            {h === 'inbox' && asks > 0 && (
              <b>
                <span className="sr">, </span>
                {asks}
                <span className="sr"> waiting for you</span>
              </b>
            )}
          </a>
        ))}
      </nav>
      {working > 0 && at !== 'agents' && <Tray working={working} />}
      {state?.capacity && <Capacity c={state.capacity} />}
      <button className="key icon-button" onClick={find} aria-label="Search and commands" title="Search and commands (Ctrl K)">
        <Icon name="search" />
      </button>
      {children}
    </header>
  )
}
