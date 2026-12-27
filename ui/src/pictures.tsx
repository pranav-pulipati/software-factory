import { useEffect, useRef, useState } from 'react'
import { request } from './api.ts'

/** Pictures never change, so one that was fetched is kept: a recording that opens from its picture has it at once. The oldest go first. */
const kept = new Map<string, Promise<string>>(),
  ready = new Map<string, string>()
export function pictureUrl(project: string, name: string): Promise<string> {
  const key = `${project}/${name}`,
    have = kept.get(key)
  if (have) {
    kept.delete(key)
    kept.set(key, have)
    return have
  }
  const made = request('GET', `/projects/${project}/artifacts/${encodeURIComponent(name)}`)
    .then((r) => r.blob())
    .then((b) => {
      const u = URL.createObjectURL(b)
      ready.set(key, u)
      return u
    })
  kept.set(key, made)
  made.catch(() => kept.delete(key))
  if (kept.size > 400) {
    const [old] = kept.keys()
    kept.delete(old!)
    const u = ready.get(old!)
    ready.delete(old!)
    if (u) setTimeout(() => URL.revokeObjectURL(u), 60000)
  }
  return made
}
const known = (project: string, names: string[]) =>
  new Map(
    names.flatMap((n) => {
      const u = ready.get(`${project}/${n}`)
      return u ? [[n, u] as const] : []
    }),
  )

/** Evidence pictures need the owner's token, so they are fetched, a few at a time and in the order they are needed. */
export function usePictures(project: string, names: string[]): Map<string, string> {
  const key = names.join(),
    [have, setHave] = useState(() => known(project, names))
  useEffect(() => {
    let live = true
    const have = known(project, names),
      queue = [...new Set(names)].filter((n) => !have.has(n))
    setHave(have)
    const worker = async () => {
      for (let n = queue.shift(); n && live; n = queue.shift()) {
        const name = n
        await pictureUrl(project, name)
          .then((u) => {
            if (live) setHave((m) => new Map(m).set(name, u))
          })
          .catch(() => {})
      }
    }
    for (let i = 0; i < 4; i++) void worker()
    return () => {
      live = false
    }
  }, [project, key])
  return have
}
export function Picture({ project, name, className }: { project: string; name: string; className?: string }) {
  const src = usePictures(project, [name]).get(name)
  return src ? <img src={src} alt="" className={className} /> : null
}

/** A product without a screen is shown by what it says: a question it was asked in a check, and its answer. */
export const Printed = ({ ask, answer }: { ask: string; answer: string }) => (
  <pre className="printed" tabIndex={-1}>
    <b>{ask}</b>
    {'\n'}
    {answer}
  </pre>
)
/** The answer as it would be typeset: JSON opened up, everything else as it came. */
export function useTypeset(text: string): string {
  const last = useRef(['', ''])
  if (last.current[0] !== text) {
    let t = text
    try {
      t = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      /* as it came */
    }
    last.current = [text, t]
  }
  return last.current[1]!
}
