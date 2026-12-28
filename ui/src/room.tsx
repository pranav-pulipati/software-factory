import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ProjectCard } from '../../src/kernel/types.ts'
import { pictureUrl } from './pictures.tsx'

/** Whether the page is in the window of its own (window/window.py), where the desktop is what lies behind the glass. */
export const inWindow = (window as { factoryWindow?: boolean }).factoryWindow === true
/** Asks the window for something only it can do. In a browser nobody listens, so nothing offers it there. */
export const ask = (what: 'close' | 'minimise' | 'zoom' | 'move') => {
  if (inWindow) location.href = `factory-window:${what}`
}

const wide = matchMedia('(min-width: 861px)')
/** There is room for the sidebar. */
export const useWide = () =>
  useSyncExternalStore(
    (l) => {
      wide.addEventListener('change', l)
      return () => wide.removeEventListener('change', l)
    },
    () => wide.matches,
  )

const W = 32,
  H = 20,
  seen = new Map<string, string>()
async function shade(project: string, shot: string): Promise<void> {
  const img = new Image()
  img.src = await pictureUrl(project, shot)
  await img.decode()
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  g.drawImage(img, 0, 0, W, H)
  seen.set(`${project}/${shot}`, c.toDataURL('image/png'))
}
/**
 * The room is graphite, whoever stands in it. What a product gives it is light and shade: its own picture, so small that
 * only its brightness is left, and never its colour, because colour belongs to what people make.
 */
export function useShade(all: ProjectCard[]): (id: string | null) => string | undefined {
  const [, again] = useState(0),
    key = all.map((c) => c.shot && `${c.project.id}/${c.shot}`).join()
  useEffect(() => {
    if (inWindow) return
    let live = true
    for (const c of all)
      if (c.shot && !seen.has(`${c.project.id}/${c.shot}`))
        void shade(c.project.id, c.shot).then(
          () => {
            if (live) again((n) => n + 1)
          },
          () => {},
        )
    return () => {
      live = false
    }
  }, [key])
  return (id) => {
    const card = all.find((c) => c.project.id === id)
    return card?.shot ? seen.get(`${id}/${card.shot}`) : undefined
  }
}
export const Room = ({ shade, working }: { shade: string | undefined; working: boolean }) => (
  <div className={`room${working ? ' working' : ''}`} aria-hidden="true">
    <i />
    {shade && <img key={shade} src={shade} alt="" />}
  </div>
)

let side = localStorage.getItem('factory.side') !== 'away'
const listening = new Set<() => void>()
/** Whether the sidebar is out. It stays as the owner left it. */
export const useSide = () =>
  useSyncExternalStore(
    (l) => {
      listening.add(l)
      return () => listening.delete(l)
    },
    () => side,
  )
export const toggleSide = () => {
  side = !side
  localStorage.setItem('factory.side', side ? 'out' : 'away')
  for (const l of listening) l()
}
