import { useEffect, useRef, useState } from 'react'
import { reconnect, useStore, watch } from './store.ts'
import { opened, useRoute } from './router.ts'
import { Home, MakeNew } from './views/Home.tsx'
import { ProjectShell } from './views/Project.tsx'
import { Agents } from './views/Agents.tsx'
import { Inbox } from './views/Inbox.tsx'
import { Time } from './views/Time.tsx'
import { Account } from './views/Account.tsx'
import { How } from './views/How.tsx'
import { Palette } from './views/Palette.tsx'
import { HALL } from './Top.tsx'
import { Room, useShade, useWide } from './room.tsx'
import { Side } from './Side.tsx'
import { LABEL } from './places.ts'
import { visit } from './steps.ts'
import { Keys } from './views/Keys.tsx'
import { toggleSide } from './room.tsx'

const PAGES = [
  () => import('./views/Plan.tsx'),
  () => import('./views/Report.tsx'),
  () => import('./views/Live.tsx'),
  () => import('./views/Design.tsx'),
  () => import('./views/Code.tsx'),
  () => import('./views/Operate.tsx'),
  () => import('./Machine.tsx'),
]
/** Typing surfaces keep their digit keys. */
const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || !!t.closest('.cm-editor, .xterm'))

export function App() {
  const route = useRoute()
  const { offline, view, state } = useStore()
  const [palette, setPalette] = useState(false)
  // On the home page the room takes the light of the product you are looking at.
  const [near, setNear] = useState<string | null>(null)
  const shade = useShade(state?.projects ?? []),
    wide = useWide(),
    [making, setMaking] = useState(false),
    [keys, setKeys] = useState(false),
    [chosen, choose] = useState<string | null>(opened)
  const look = useRef<ReturnType<typeof setTimeout>>(undefined),
    browsing = !route.project && route.hall === 'home'

  useEffect(() => {
    watch(route.project)
  }, [route.project])
  useEffect(() => {
    document.title = view ? `${view.project.name} · Ptah` : route.hall === 'home' ? 'Ptah' : `${HALL[route.hall]} · Ptah`
  }, [view, route.hall])

  const name = view && view.project.id === route.project ? view.project.name : null
  useEffect(() => {
    if (route.project ? name : route.hall !== 'home')
      visit({ to: location.hash, label: route.project ? LABEL[route.view] : HALL[route.hall], of: name })
  }, [route.project, route.view, route.hall, name])
  // Every page is fetched while nothing else goes on, so that going there takes no time.
  useEffect(() => {
    const t = setTimeout(() => void Promise.all(PAGES.map((p) => p())).catch(() => {}), 1200)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette((p) => !p)
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.querySelector('dialog[open]')) return
      if (e.key === '?') {
        e.preventDefault()
        setKeys(true)
        return
      }
      if (e.key === '[') {
        e.preventDefault()
        toggleSide()
        return
      }
      if (e.key === '/') {
        e.preventDefault()
        setPalette(true)
        return
      }
      if (e.key === 'n') {
        e.preventDefault()
        setMaking(true)
        return
      }
      // The views are numbered as they are listed, and some are listed only when there is something in them.
      const v = /^[1-9]$/.test(e.key) && document.querySelectorAll<HTMLAnchorElement>('.places a')[Number(e.key) - 1]
      if (v) {
        e.preventDefault()
        v.click()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [route.project])

  return (
    <>
      <Room shade={shade(route.project ?? near)} working={!!route.project && !!view?.activity} />
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main')?.focus()
        }}
      >
        Skip to content
      </a>
      {offline && (
        <div className="offline glass" role="alert">
          <span>
            <strong>The Ptah server is not answering.</strong> What you see may be out of date. Reconnecting.
          </span>
          <button className="key" onClick={reconnect}>
            Reconnect now
          </button>
        </div>
      )}
      <div className="shell">
        {wide && (
          <Side
            route={route}
            at={browsing ? near : null}
            find={() => setPalette(true)}
            make={() => setMaking(true)}
            look={(id) => {
              clearTimeout(look.current)
              if (browsing && id) look.current = setTimeout(() => choose(id), 140)
            }}
          />
        )}
        <div className="content">
          {route.project ? (
            <ProjectShell key={route.project} route={route} find={() => setPalette(true)} />
          ) : route.hall === 'agents' ? (
            <Agents find={() => setPalette(true)} near={setNear} />
          ) : route.hall === 'inbox' ? (
            <Inbox ask={route.at} find={() => setPalette(true)} near={setNear} />
          ) : route.hall === 'account' ? (
            <Account find={() => setPalette(true)} />
          ) : route.hall === 'time' ? (
            <Time find={() => setPalette(true)} near={setNear} />
          ) : route.hall === 'how' ? (
            <How find={() => setPalette(true)} near={setNear} />
          ) : (
            <Home find={() => setPalette(true)} near={setNear} chosen={chosen} choose={choose} make={() => setMaking(true)} />
          )}
        </div>
      </div>
      {keys && <Keys close={() => setKeys(false)} />}
      {making && <MakeNew close={() => setMaking(false)} />}
      {palette && <Palette route={route} close={() => setPalette(false)} make={() => setMaking(true)} keys={() => setKeys(true)} />}
    </>
  )
}
