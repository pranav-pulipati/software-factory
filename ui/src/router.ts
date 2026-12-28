import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

export const VIEWS = ['product', 'promises', 'changes', 'design', 'plan', 'code', 'operate', 'live'] as const
export type ViewName = (typeof VIEWS)[number]

/** The places outside a product. */
export const HALLS = ['home', 'inbox', 'agents', 'time', 'how'] as const
/** The account is reached from the foot of the sidebar and is not one of the five. */
export type Hall = (typeof HALLS)[number] | 'account'

export interface Route {
  project: string | null
  view: ViewName
  claim: string | null
  file: string | null
  line: number | null
  commit: string | null
  run: string | null
  session: string | null
  /** A section of the page. */ at: string | null
  hall: Hall
}

function parse(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?')
  const [, p, id, view] = path.split('/')
  const q = new URLSearchParams(query)
  return {
    project: p === 'p' && id ? decodeURIComponent(id) : null,
    view: VIEWS.find((v) => v === view) ?? 'product',
    claim: q.get('claim'),
    file: q.get('file'),
    line: Number(q.get('line')) || null,
    commit: q.get('commit'),
    run: q.get('run'),
    session: q.get('session'),
    at: q.get('at'),
    hall: p === 'account' ? p : (HALLS.find((h) => h === p) ?? 'home'),
  }
}

let last = ''
let route = parse('')
function current(): Route {
  if (location.hash !== last) {
    last = location.hash
    route = parse(last)
  }
  return route
}
/** Going into a product, or back out, is one movement: its picture grows into its window. Everything else changes at once. */
const subscribe = (l: () => void) => {
  const turn = () => {
    const was = route,
      next = parse(location.hash),
      from = was.project,
      to = next.project
    // In the same way a promise grows from its picture into its recording, and goes back into it.
    const promise = from === to && was.view === 'promises' && next.view === 'promises' && !was.claim !== !next.claim
    if (promise) watched = was.claim ?? next.claim
    const page = from === to && !promise && (was.view !== next.view || was.hall !== next.hall)
    if ((from === to && !promise && !page) || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches)
      return l()
    if (from && !promise && !page) opened = from
    // The pages stand in an order, and going down in it moves down.
    document.documentElement.dataset['turn'] = !page
      ? 'into'
      : (from
            ? VIEWS.indexOf(next.view) - VIEWS.indexOf(was.view)
            : (HALLS as readonly Hall[]).indexOf(next.hall) - (HALLS as readonly Hall[]).indexOf(was.hall)) > 0
        ? 'down'
        : 'up'
    if (promise)
      for (const e of document.querySelectorAll<HTMLElement>('.moment')) e.classList.toggle('grows', e.dataset['claim'] === watched)
    // Going on before a movement has ended cuts it short, which is no error.
    const t = document.startViewTransition(() => flushSync(l))
    t.ready.catch(() => {})
    t.finished.catch(() => {})
  }
  window.addEventListener('hashchange', turn)
  return () => window.removeEventListener('hashchange', turn)
}
/** The promise last watched. */
export let watched: string | null = null
/** The product last left, whose picture on the home page takes the window back. */
export let opened: string | null = null
export const useRoute = () => useSyncExternalStore(subscribe, current)

export function href(
  project: string | null,
  view: ViewName = 'product',
  q: {
    claim?: string | null
    file?: string | null
    line?: number | null
    commit?: string | null
    run?: string | null
    session?: string | null
    at?: string | null
  } = {},
): string {
  if (!project) return '#/'
  const params = new URLSearchParams()
  if (q.claim) params.set('claim', q.claim)
  if (q.file) params.set('file', q.file)
  if (q.line) params.set('line', String(q.line))
  if (q.commit) params.set('commit', q.commit)
  if (q.run) params.set('run', q.run)
  if (q.session) params.set('session', q.session)
  if (q.at) params.set('at', q.at)
  const s = params.toString()
  return `#/p/${encodeURIComponent(project)}/${view}${s ? `?${s}` : ''}`
}
export const go = (to: string) => {
  location.hash = to
}
