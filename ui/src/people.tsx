import { useState } from 'react'
import type { Ask, May, PersonView } from '../../src/kernel/types.ts'
import { api } from './api.ts'
import { refresh, useStore } from './store.ts'
import { ActionError, Confirm, useAction, useLoad } from './ui.tsx'

/** A person by their initials. */
export function Initials({ name }: { name: string }) {
  return (
    <span className="face" aria-hidden="true">
      {(name.match(/(?<!\p{L})\p{L}/gu) ?? [...name]).slice(0, 2).join('').toUpperCase()}
    </span>
  )
}
export const MAY: Record<Exclude<May, 'own'>, [word: string, says: string]> = {
  look: ['Look', 'Sees every product, its proof and its code.'],
  ask: ['Ask for work', 'Asks for changes and talks to agents. What is safe is released without another word, as you set under Process.'],
  decide: ['Decide', 'Answers what waits, releases, and takes back.'],
}
const RIGHTS = Object.keys(MAY) as (keyof typeof MAY)[]
/** Who else has this open now. Nobody is, for somebody who works alone. */
export function Here({ project }: { project: string | null }) {
  const { state } = useStore(),
    all = new Map((state?.here ?? []).filter((x) => !project || x.project === project).map((x) => [x.id, x.name ?? 'The owner']))
  if (!all.size) return null
  const names = [...all.values()]
  return (
    <span
      className="also-here"
      role="img"
      aria-label={`${names.join(', ')} ${names.length > 1 ? 'are' : 'is'} here too`}
      title={names.join(', ')}
    >
      {names.slice(0, 4).map((n) => (
        <Initials key={n} name={n.replace(/^The /, '')} />
      ))}
    </span>
  )
}
/** Whose decision it is. Shown once there is somebody to share decisions with. */
export function Whose({ ask, changed }: { ask: Ask; changed: () => void }) {
  const { state } = useStore(),
    { busy, error, act } = useAction(),
    able = (state?.people ?? []).filter((x) => x.may === 'decide'),
    me = state?.me
  if (!me || !able.length) return null
  const name = (id: string) => (id === me.id ? 'You' : id === 'owner' ? 'The owner' : (able.find((x) => x.id === id)?.name ?? ''))
  if (me.may !== 'own' && me.may !== 'decide') return ask.with ? <p className="lies-with">{name(ask.with.id)} decides this.</p> : null
  return (
    <p className="lies-with">
      <label htmlFor="lies-with">Decides</label>
      <select
        id="lies-with"
        value={ask.with?.id ?? ''}
        disabled={busy}
        onChange={(e) => {
          const to = e.target.value || null
          void act(async () => {
            await api('PUT', `/projects/${ask.project}/assign`, { id: ask.id, to })
            changed()
          })
        }}
      >
        <option value="">Whoever comes first</option>
        {['owner', ...able.map((x) => x.id)].map((id) => (
          <option key={id} value={id}>
            {name(id)}
          </option>
        ))}
      </select>
      <ActionError error={error} />
    </p>
  )
}
/** What to send to somebody who was just invited. It is on the screen this once. */
function Invited({ name, code, done }: { name: string; code: string; done: () => void }) {
  const [copied, setCopied] = useState(false),
    text = `1. Leave this open in a terminal, with your sign-in to this computer:\nssh -N -L ${location.port}:127.0.0.1:${location.port} you@this-computer\n\n2. Open:\n${location.origin}/#token=${code}`
  return (
    <div className="invited" role="status">
      <b>For {name}</b>
      <p className="muted">
        Send this to {name} alone. Whoever has it can do what {name} may. It is not shown again.
      </p>
      <pre>{text}</pre>
      <span className="entry">
        <button className="primary" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button onClick={done}>Done</button>
      </span>
    </div>
  )
}
/** Who else may come in, and what they may do. */
export function People() {
  const { data, reload } = useLoad<PersonView[]>('/people', 0),
    [now, setNow] = useState<PersonView[] | null>(null),
    [name, setName] = useState(''),
    [may, setMay] = useState<keyof typeof MAY>('ask'),
    [fresh, setFresh] = useState<{ name: string; code: string } | null>(null),
    { busy, error, act } = useAction(),
    all = now ?? data ?? []
  const took = (people: PersonView[]) => {
    setNow(people)
    void refresh()
    reload()
  }
  const rights = (id: string, value: keyof typeof MAY, pick: (m: keyof typeof MAY) => void, label: string) => (
    <select id={id} aria-label={label} value={value} disabled={busy} onChange={(e) => pick(e.target.value as keyof typeof MAY)}>
      {RIGHTS.map((r) => (
        <option key={r} value={r}>
          {MAY[r][0]}
        </option>
      ))}
    </select>
  )
  return (
    <section>
      <h3>People</h3>
      <div className="group-of">
        {all.map((p) => (
          <div key={p.id} className="setting">
            <span className="one-person">
              <Initials name={p.name} />
              <span>
                <b>{p.name}</b>
                <small>{MAY[p.may][1]}</small>
              </span>
            </span>
            <span className="entry">
              {rights(
                `may-${p.id}`,
                p.may,
                (m) => void act(async () => took(await api<PersonView[]>('PUT', `/people/${p.id}`, { may: m }))),
                `What ${p.name} may do`,
              )}
              <Confirm
                confirm="Confirm: remove"
                disabled={busy}
                onConfirm={() => void act(async () => took(await api<PersonView[]>('DELETE', `/people/${p.id}`)))}
              >
                Remove
              </Confirm>
            </span>
          </div>
        ))}
        {fresh ? (
          <Invited {...fresh} done={() => setFresh(null)} />
        ) : (
          <form
            className="setting"
            onSubmit={(e) => {
              e.preventDefault()
              void act(async () => {
                const r = await api<{ people: PersonView[]; key: string }>('POST', '/people', { name, may })
                setFresh({ name: name.trim(), code: r.key })
                setName('')
                took(r.people)
              })
            }}
          >
            <label htmlFor="new-person">
              <b>Somebody else</b>
              <small>{MAY[may][1]}</small>
            </label>
            <span className="entry">
              <input
                id="new-person"
                placeholder="Name"
                value={name}
                maxLength={60}
                onChange={(e) => setName(e.target.value)}
                autoComplete="off"
              />
              {rights('new-may', may, setMay, 'What they may do')}
              <button className="primary" disabled={busy || !name.trim()}>
                Invite
              </button>
            </span>
          </form>
        )}
      </div>
      <ActionError error={error} />
      <p className="muted under">
        They come in through ssh, so nothing is opened to the network. What they do carries their name. Settings, keys and people stay
        yours.
      </p>
    </section>
  )
}
