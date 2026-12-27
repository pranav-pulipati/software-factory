import { useSyncExternalStore } from 'react'
import type { FactoryEvent, ProjectView, StateView } from '../../src/kernel/types.ts'
import { ApiError, OFFLINE, get, stream } from './api.ts'

export interface Snapshot {
  state: StateView | null
  view: ProjectView | null
  projectId: string | null
  events: FactoryEvent[]
  error: string | null
  offline: boolean
}

let snap: Snapshot = { state: null, view: null, projectId: null, events: [], error: null, offline: false }
const listeners = new Set<() => void>()
function set(patch: Partial<Snapshot>) {
  snap = { ...snap, ...patch }
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}
export const useStore = () => useSyncExternalStore(subscribe, () => snap)

function failed(e: unknown) {
  if (e instanceof ApiError && e.status === OFFLINE) set({ offline: true })
  else set({ error: e instanceof Error ? e.message : String(e) })
}

let turn = 0,
  shown = 0
export async function refresh(): Promise<void> {
  const id = snap.projectId,
    mine = ++turn
  try {
    const [state, view] = await Promise.all([get<StateView>('/state'), id ? get<ProjectView>(`/projects/${id}`) : Promise.resolve(null)])
    if (snap.projectId !== id || mine < shown) return // a slower, older answer must not replace a newer one
    shown = mine
    set({ state, view, error: null, offline: false })
  } catch (e) {
    if (snap.projectId === id) failed(e)
  }
}

let timer = 0
function refreshSoon() {
  if (timer) return
  timer = window.setTimeout(() => {
    timer = 0
    void refresh()
  }, 300)
}

let abort: AbortController | null = null

/** Point the store at one project (or none) and keep one stream open for it. */
export function watch(projectId: string | null): void {
  abort?.abort()
  const ctl = new AbortController()
  abort = ctl
  if (projectId !== snap.projectId) set({ projectId, view: null, events: [], error: null })
  void loop(projectId, ctl.signal)
}

async function loop(id: string | null, outer: AbortSignal) {
  let delay = 1000
  while (!outer.aborted) {
    const inner = new AbortController()
    const stop = () => inner.abort()
    outer.addEventListener('abort', stop)
    let beat = 0
    const alive = () => {
      clearTimeout(beat)
      beat = window.setTimeout(stop, 40_000)
    }
    try {
      await refresh()
      if (id) {
        const events = await get<FactoryEvent[]>(`/projects/${id}/events?limit=1000`)
        if (outer.aborted) return
        set({ events })
      }
      const after = snap.events.at(-1)?.seq
      const query = id ? `?project=${encodeURIComponent(id)}${after ? `&after=${after}` : ''}` : ''
      alive()
      await stream(
        query,
        inner.signal,
        () => {
          delay = 1000
          set({ offline: false })
        },
        (e) => {
          if (id && e.project === id && e.seq > (snap.events.at(-1)?.seq ?? 0)) set({ events: [...snap.events.slice(-1999), e] })
          refreshSoon()
        },
        alive,
      )
      // The server closed a stream it should hold open.
      if (!outer.aborted) set({ offline: true })
    } catch (e) {
      if (outer.aborted) return
      if (e instanceof ApiError && e.status !== OFFLINE) failed(e)
      else set({ offline: true })
      // A missing project or a bad token will not fix itself by asking again.
      if (e instanceof ApiError && (e.status === 404 || e.status === 401)) return
    } finally {
      clearTimeout(beat)
      outer.removeEventListener('abort', stop)
    }
    await new Promise((ok) => setTimeout(ok, delay))
    delay = Math.min(delay * 2, 8000)
  }
}
export const reconnect = () => watch(snap.projectId)
