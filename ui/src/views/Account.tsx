import { useState } from 'react'
import type { Connections, Limits, Account as Pays } from '../../../src/kernel/types.ts'
import { api } from '../api.ts'
import { refresh, useStore } from '../store.ts'
import { money } from '../format.ts'
import { ActionError, Confirm, Loading, Problem, useAction, useLoad } from '../ui.tsx'
import { Top } from '../Top.tsx'
import { Capacity } from '../standing.tsx'
import { MAY, People } from '../people.tsx'

/** One limit: off until an amount stands there. */
function Limit({
  name,
  about,
  value,
  busy,
  save,
}: {
  name: string
  about: string
  value: number | null
  busy: boolean
  save: (v: number | null) => void
}) {
  const [text, setText] = useState(value === null ? '' : String(value)),
    typed = text.trim() === '' ? null : Number(text),
    fits = typed === null || (Number.isFinite(typed) && typed > 0),
    id = `limit-${name.replace(/\W+/g, '-').toLowerCase()}`
  return (
    <form
      className="setting"
      onSubmit={(e) => {
        e.preventDefault()
        if (fits && typed !== value) save(typed)
      }}
    >
      <label htmlFor={id}>
        <b>{name}</b>
        <small id={`${id}-about`}>{about}</small>
      </label>
      <span className="entry sum">
        <span aria-hidden="true">$</span>
        <input
          id={id}
          inputMode="decimal"
          placeholder="No limit"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-describedby={`${id}-about`}
          aria-invalid={!fits}
          autoComplete="off"
        />
        <button className="primary" disabled={busy || !fits || typed === value}>
          Save
        </button>
      </span>
    </form>
  )
}

/** Something that is given once and never shown again. */
function Given({
  id,
  name,
  about,
  has,
  placeholder,
  busy,
  save,
}: {
  id: string
  name: string
  about: string
  has: string | null
  placeholder: string
  busy: boolean
  save: (v: string) => void
}) {
  const [text, setText] = useState('')
  if (has)
    return (
      <div className="setting">
        <span>
          <b>{name}</b>
          <small>{has}</small>
        </span>
        <Confirm confirm="Confirm: disconnect" disabled={busy} onConfirm={() => save('')}>
          Disconnect
        </Confirm>
      </div>
    )
  return (
    <form
      className="setting"
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim()) save(text.trim())
      }}
    >
      <label htmlFor={id}>
        <b>{name}</b>
        <small id={`${id}-about`}>{about}</small>
      </label>
      <span className="entry">
        <input
          id={id}
          type="password"
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-describedby={`${id}-about`}
          autoComplete="off"
          spellCheck={false}
        />
        <button className="primary" disabled={busy || !text.trim()}>
          {busy && text ? 'Trying it' : 'Connect'}
        </button>
      </span>
    </form>
  )
}
function Outside() {
  const { data, error, reload } = useLoad<Connections>('/connections', 0),
    [now, setNow] = useState<Connections | null>(null),
    { busy, error: failed, act } = useAction(),
    c = now ?? data
  const put = (b: object) => void act(async () => setNow(await api<Connections>('PUT', '/connections', b)))
  return (
    <section>
      <h3>Connections</h3>
      {!c ? (
        error ? (
          <Problem error={error} retry={reload} />
        ) : (
          <Loading label="Loading your connections" />
        )
      ) : (
        <>
          <div className="group-of">
            <Given
              key={`m${c.messages}`}
              id="messages-to"
              name="Messages"
              about="What waits for you and what is released, to Slack, Discord or ntfy."
              has={c.messages && `Go to ${c.messages}.`}
              placeholder="https://"
              busy={busy}
              save={(messages) => put({ messages })}
            />
            <Given
              key={`l${c.linear}`}
              id="linear-key"
              name="Linear"
              about="Issues with a label become work. Which label, you say in the settings of each product."
              has={c.linear && `The key ends in ${c.linear}. Each product has its label in its settings.`}
              placeholder="lin_api_"
              busy={busy}
              save={(linear) => put({ linear })}
            />
          </div>
          <ActionError error={failed} />
          <p className="muted under">
            Each is tried before it is saved, and kept encrypted where this computer can. A message names the product and the change.
          </p>
        </>
      )}
    </section>
  )
}

/** How the models are paid for, and what was used. */
export function Account({ find }: { find: () => void }) {
  const { state } = useStore()
  if (state?.me && state.me.may !== 'own')
    return (
      <main id="main" tabIndex={-1} className="how account">
        <Top at="account" find={find} />
        <h1>{state.me.name}</h1>
        <p className="muted">
          {MAY[state.me.may][0]}: {MAY[state.me.may][1]} Settings, limits and keys belong to the owner of this Ptah.
        </p>
      </main>
    )
  return <Mine find={find} />
}
function Mine({ find }: { find: () => void }) {
  const { data, error, reload } = useLoad<Pays>('/account', 0),
    { state } = useStore(),
    [now, setNow] = useState<Pays | null>(null),
    [key, setKey] = useState(''),
    { busy, error: failed, act } = useAction(),
    a = now ?? data
  const save = (k: string) =>
    void act(async () => {
      setNow(await api<Pays>('PUT', '/account/key', { key: k }))
      setKey('')
      await refresh()
    })
  const limit = (l: Partial<Limits>) =>
    void act(async () => {
      setNow(await api<Pays>('PUT', '/account/limits', { ...a!.limits, ...l }))
      await refresh()
    })
  return (
    <main id="main" tabIndex={-1} className="how account">
      <Top at="account" find={find} />
      <h1>Account</h1>
      {!a && (error ? <Problem error={error} retry={reload} /> : <Loading label="Loading your account" />)}
      {a && (
        <div className="settings">
          <section>
            <h3>Claude</h3>
            <div className="group-of">
              <div className="setting">
                <span>
                  <b>{a.pays === 'key' ? 'Your API key' : 'Your Claude account'}</b>
                  <small>
                    {a.from === 'here'
                      ? `Ends in ${a.ends}. ${a.sealed ? 'It is kept encrypted, and only this computer can open it.' : 'It is kept in a file that only you can read.'}`
                      : a.from === 'environment'
                        ? `Ends in ${a.ends}. It comes from ANTHROPIC_API_KEY.`
                        : 'Agents work through Claude Code on this computer, signed in as you.'}
                  </small>
                </span>
                {a.from === 'here' && (
                  <Confirm confirm="Confirm: remove it" disabled={busy} onConfirm={() => save('')}>
                    Remove
                  </Confirm>
                )}
              </div>
            </div>
            <details className="instead" open={a.from === 'here' || undefined}>
              <summary>Use an API key instead</summary>
              <div className="group-of">
                <form
                  className="setting"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (key.trim()) save(key.trim())
                  }}
                >
                  <label htmlFor="model-key">{a.from === 'here' ? 'Another key' : 'API key'}</label>
                  <span className="entry">
                    <input
                      id="model-key"
                      type="password"
                      placeholder="sk-ant-…"
                      value={key}
                      onChange={(e) => setKey(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button className="primary" disabled={busy || !key.trim()}>
                      {busy ? 'Trying it' : 'Save'}
                    </button>
                  </span>
                </form>
              </div>
              <ActionError error={failed} />
              <p className="muted under">It is tried before it is saved, and kept encrypted on this computer.</p>
            </details>
          </section>
          <section>
            <h3>Used</h3>
            <div className="group-of">
              <div className="setting">
                <span>Today</span>
                <b className="sum-of">{money(a.today)}</b>
              </div>
              <div className="setting">
                <span>
                  <b>This month</b>
                  <small>At list prices{a.pays === 'plan' ? '. A plan is paid for as a whole, so this is not billed' : ''}.</small>
                </span>
                <b className="sum-of">{money(a.month)}</b>
              </div>
              {a.pays === 'plan' && state?.capacity && (
                <div className="setting">
                  <span>Your plan</span>
                  <Capacity c={state.capacity} />
                </div>
              )}
            </div>
          </section>
          <section>
            <h3>Limits</h3>
            <div className="group-of">
              <Limit
                key={`day ${a.limits.day}`}
                name="In a day"
                about="All products together. Work goes on after midnight."
                value={a.limits.day}
                busy={busy}
                save={(day) => limit({ day })}
              />
              <Limit
                key={`work ${a.limits.work}`}
                name="For one piece of work"
                about="A change, or a first version. It waits until you raise this."
                value={a.limits.work}
                busy={busy}
                save={(work) => limit({ work })}
              />
            </div>
            <p className="muted under">
              At a limit no new agent begins. One already at work finishes with its tests, so the sum can end a little above it.
            </p>
          </section>
          <Outside />
          <People />
          <section>
            <h3>This computer</h3>
            <div className="group-of">
              <div className="setting">
                <label htmlFor="stay-awake">
                  <b>Stay awake while agents work</b>
                  <small id="stay-awake-says">
                    Only when plugged in. The screen still locks, and closing the lid still puts it to sleep.
                  </small>
                </label>
                <span className="toggle">
                  <input
                    id="stay-awake"
                    type="checkbox"
                    aria-label="Stay awake while agents work"
                    aria-describedby="stay-awake-says"
                    checked={a.awake}
                    disabled={busy}
                    onChange={(e) => {
                      const on = e.target.checked
                      void act(async () => setNow(await api<Pays>('PUT', '/account/awake', { on })))
                    }}
                  />
                  <span />
                </span>
              </div>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
