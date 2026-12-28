import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'

export interface Section {
  id: string
  title: string
  /** What the page says at the top, when that is more than its name. */ heading?: string
  /** What this is, for somebody who sees it for the first time. */ about?: string | undefined
  note?: string
  body: ReactNode
  /** Starts a new group in the list. */ apart?: boolean
}

/** Where each page was left, so coming back to it does not start over. */
const left = new Map<string, string>()

/** Many subjects, one at a time: the list says what there is and how much, the page shows only what was asked for. */
export function Sections({
  name,
  sections,
  to,
}: {
  name: string
  sections: Section[]
  /** The one a link asked for. */ to?: string | null
}) {
  const [at, setAt] = useState(() => to ?? left.get(name) ?? sections[0]!.id)
  const now = sections.find((s) => s.id === at) ?? sections[0]!
  // The address names the section, so that it can be kept and passed on.
  const show = (id: string) => {
    left.set(name, id)
    setAt(id)
    const [path, q] = location.hash.split('?'),
      p = new URLSearchParams(q)
    p.set('at', id)
    history.replaceState(history.state, '', `${path}?${p}`)
  }
  useEffect(() => {
    if (to) show(to)
  }, [to])
  const step = (by: number) => {
    const next = sections[sections.indexOf(now) + by]
    if (!next) return
    show(next.id)
    document.getElementById(`t-${next.id}`)?.focus()
  }
  return (
    <div
      className={`sectioned${sections.length > 7 || (sections.some((s) => s.title.length > 40) && sections.length > 3) ? '' : ' across'}`}
    >
      <div
        className="section-list"
        role="tablist"
        aria-label="Sections"
        onKeyDown={(e) => {
          const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
          if (by) {
            e.preventDefault()
            step(by)
          }
        }}
      >
        {sections.map((s) => (
          <button
            key={s.id}
            id={`t-${s.id}`}
            role="tab"
            className={`quiet${s.apart ? ' apart' : ''}`}
            aria-selected={s === now}
            aria-controls="section"
            tabIndex={s === now ? 0 : -1}
            onClick={() => show(s.id)}
          >
            <span>{s.title}</span>
            {s.note && <small>{s.note}</small>}
          </button>
        ))}
      </div>
      <label className="section-pick">
        <span className="sr">Section</span>
        <select value={now.id} onChange={(e) => show(e.target.value)}>
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
              {s.note ? `, ${s.note}` : ''}
            </option>
          ))}
        </select>
      </label>
      <div className="sections" id="section" role="tabpanel" aria-labelledby={`t-${now.id}`} key={now.id}>
        <section>
          <h2 className={(now.heading ?? '').length > 70 ? 'long' : undefined}>{now.heading ?? now.title}</h2>
          {now.about && <p className="section-about">{now.about}</p>}
          {now.body}
        </section>
      </div>
    </div>
  )
}
