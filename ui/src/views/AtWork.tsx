import { useEffect, useRef, useState } from 'react'
import type { AgentSession, Phase, ProjectView, Role } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { useStore } from '../store.ts'
import { ROLE, clock, duration } from '../format.ts'
import { Trade } from '../marks.tsx'
import { doing } from '../sentences.ts'
import { ActionError, Icon, useAction, useLoad } from '../ui.tsx'

/** A word to an agent while it works. */
export function Tell({ project, s, focus }: { project: string; s: AgentSession; focus?: boolean }) {
  const [text, setText] = useState(''),
    { busy, error, act } = useAction()
  return (
    <form
      className="ask"
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim())
          void act(() => post(`/projects/${project}/sessions/${s.id}/message`, { text: text.trim() })).then((ok) => {
            if (ok) setText('')
          })
      }}
    >
      <label className="sr" htmlFor={`tell-${s.id}`}>
        Message to {ROLE[s.role]}
      </label>
      <input
        id={`tell-${s.id}`}
        autoFocus={focus}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Correct or redirect it. It reads this at its next step"
      />
      <button className="primary" disabled={busy || !text.trim()}>
        Send message
      </button>
      <ActionError error={error} />
    </form>
  )
}

/** One working agent: what it does now, everything it did, and a way to talk to it. */
function Agent({ view, s, open, toggle, wide }: { view: ProjectView; s: AgentSession; open: boolean; toggle: () => void; wide?: boolean }) {
  const { events } = useStore()
  const mine = events.filter((e) => e.data['session'] === s.id && (e.type === 'agent.activity' || e.type === 'agent.told'))
  const log = useLoad<{ lines: { ts: number; text: string }[] }>(
    open || wide ? `/projects/${view.project.id}/sessions/${s.id}` : null,
    mine.at(-1)?.seq ?? 0,
  )
  const task = view.tasks.find((t) => s.step?.startsWith(`task:${t.id}:`))
  const end = useRef<HTMLPreElement>(null)
  useEffect(() => {
    const e = end.current
    if (e) e.scrollTop = e.scrollHeight
  }, [log.data?.lines.length, open])
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 5000)
    return () => clearInterval(t)
  }, [])
  return (
    <li className={open ? 'open' : ''}>
      <button className="agent-line" aria-expanded={open} onClick={toggle}>
        <Icon name="chevron" />
        <strong>
          <Trade role={s.role} />
        </strong>
        <span className="agent-task">{task?.title ?? ''}</span>
        <span className="agent-now">{doing(mine.filter((e) => e.type === 'agent.activity').map((e) => String(e.data['text'])))}</span>
        <span className="muted">{duration(s.started, null)}</span>
      </button>
      {wide && !open && !log.data?.lines.length && <p className="job">{JOB[s.role]}</p>}
      {wide && !open && !!log.data?.lines.length && (
        <ol className="just-now" aria-label={`What ${ROLE[s.role]} just did`}>
          {(log.data?.lines ?? []).slice(-7).map((l) => (
            <li key={l.ts + l.text}>
              <time>{clock(l.ts)}</time>
              <span>{l.text}</span>
            </li>
          ))}
        </ol>
      )}
      {open && (
        <div className="agent-open">
          <pre className="logs" ref={end} tabIndex={0} aria-label={`What ${ROLE[s.role]} did`}>
            {(log.data?.lines ?? []).map((l) => `${clock(l.ts)}  ${l.text}`).join('\n') || 'Nothing yet.'}
          </pre>
          <Tell project={view.project.id} s={s} focus />
        </div>
      )}
    </li>
  )
}

/** What each one is for, shown while it thinks and has nothing to show yet. */
const JOB: Record<Role, string> = {
  interviewer: 'Works out what only you can decide.',
  researcher: 'Looks for what is already known about the problem.',
  architect: 'Writes down every requirement, how the product is used from outside, and the order of the work.',
  designer: 'Draws a working prototype you can use.',
  qa: 'Writes a test for each requirement. The builder never sees them.',
  builder: 'Writes the product and tries it.',
  referee: 'Decides whether the product or the test is wrong.',
  engineer: 'Builds one half of the first version beside the builder.',
  helper: "Does a part of the builder's work.",
  visitor: 'Tries the prototype as somebody who will use it.',
  reviewer: 'Reads the work like an experienced colleague.',
  security: 'Tries to break in.',
  'design-review': 'Compares the product with its prototype.',
  historian: 'Keeps what was learned for next time.',
}
const WAY: [Phase, string][] = [
  ['discovery', 'Idea'],
  ['blueprint', 'Plan'],
  ['design', 'Design'],
  ['building', 'Build'],
  ['reviewing', 'Check'],
  ['releasing', 'Release'],
]
/** Where a first version is on its way. */
export function Way({ phase, design }: { phase: Phase; design: boolean }) {
  const steps = WAY.filter(([p]) => p !== 'design' || design),
    at = steps.findIndex(([p]) => p === phase)
  if (at < 0) return null
  return (
    <ol className="way" aria-label="The way to the first release">
      {steps.map(([p, word], i) => (
        <li key={p} className={i < at ? 'past' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
          <i />
          {word}
        </li>
      ))}
    </ol>
  )
}

/** `wide`: the work is the main thing on the screen, so each agent shows its last few steps. */
export function AtWork({ view, wide }: { view: ProjectView; wide?: boolean }) {
  const [open, setOpen] = useState<string | null>(null)
  const working = view.sessions.filter((s) => s.status === 'running')
  if (!working.length) return null
  return (
    <section className={wide ? 'at-work wide' : 'at-work'} aria-label="Agents at work">
      <ul>
        {working.map((s) => (
          <Agent key={s.id} wide={wide} view={view} s={s} open={open === s.id} toggle={() => setOpen(open === s.id ? null : s.id)} />
        ))}
      </ul>
    </section>
  )
}
/** Whether a design is, or may still become, part of the way. */
export const designed = (v: ProjectView) =>
  v.hasDesign || v.phase === 'design' || !v.blueprint || (v.blueprint.runtime.surface === 'web' && !v.blueprint.seam && !v.releases.length)
