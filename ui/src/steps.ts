import { useSyncExternalStore } from 'react'

/** Where the owner has been in this window: enough to know whether there is a way back and a way on. */
const KEY = 'factory.places',
  hear = new Set<() => void>()
let at = Number(history.state?.step ?? 0),
  end = at,
  now = { back: at > 0, on: false }

function mark() {
  const step = history.state?.step as number | undefined
  if (step === undefined) {
    at += 1
    end = at
    history.replaceState({ ...history.state, step: at }, '')
  } else at = step
  now = { back: at > 0, on: at < end }
  for (const l of hear) l()
}
if (history.state?.step === undefined) history.replaceState({ ...history.state, step: 0 }, '')
window.addEventListener('hashchange', mark)
window.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
  e.preventDefault()
  step(e.key === 'ArrowLeft' ? -1 : 1)
})
export const step = (by: -1 | 1) => {
  if (by < 0 ? now.back : now.on) history.go(by)
}
export const useSteps = () =>
  useSyncExternalStore(
    (l) => {
      hear.add(l)
      return () => hear.delete(l)
    },
    () => now,
  )

/** The places last looked at, the newest first, for the search that nothing was typed into yet. */
export interface Been {
  to: string
  label: string
  of: string | null
}
export const been = (): Been[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x?.to === 'string' && typeof x?.label === 'string') : []
  } catch {
    return []
  }
}
export const visit = (b: Been) => {
  try {
    localStorage.setItem(KEY, JSON.stringify([b, ...been().filter((x) => x.to !== b.to)].slice(0, 7)))
  } catch {
    // Without room to keep them there are none to show.
  }
}
