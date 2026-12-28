import { useState } from 'react'
import type { Order, ProjectView } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { refresh } from '../store.ts'
import { when as moment } from '../format.ts'
import { ActionError, useAction } from '../ui.tsx'

const WHEN: Record<Order['when'], string> = { day: 'Every day', week: 'Every week', month: 'Every month', release: 'After each release' }
const IDEAS: [string, Order['when']][] = [
  ['Check packages for known vulnerabilities and propose the updates', 'week'],
  ['Read the live log for errors that people ran into', 'day'],
  ['Use the product as a newcomer and propose the one most helpful change', 'release'],
]

/** What the owner wants looked after without asking each time, what came of it last, and whether it may begin work. */
export function Orders({ view }: { view: ProjectView }) {
  const id = view.project.id,
    orders = view.project.settings.orders ?? [],
    [words, setWords] = useState(''),
    [every, setEvery] = useState<Order['when']>('week'),
    { busy, error, act } = useAction()
  const at = `/projects/${id}/orders`,
    put = (b: object) =>
      void act(async () => {
        await api('PUT', at, b)
        await refresh()
      }),
    going = new Set(
      view.runs.filter((r) => r.workflow === 'round' && ['queued', 'running', 'parked'].includes(r.status)).map((r) => r.input['order']),
    )
  const add = (w: string, e: Order['when']) =>
    void act(async () => {
      await api('PUT', at, { words: w, when: e })
      setWords('')
      await refresh()
    })
  return (
    <div className="orders">
      <p className="muted">An agent looks at a copy of the product as often as you say, and puts what is worth changing in your inbox.</p>
      <div className="group-of">
        <ul className="order-list">
          {orders.map((o) => (
            <li key={o.id} className={o.on ? undefined : 'off'}>
              <div>
                <strong>{o.words}</strong>
                <p className="muted">
                  {going.has(o.id) ? 'Being looked at now' : o.last ? `${moment(o.last.at)}: ${o.last.says}` : 'Not looked at yet'}
                </p>
                {o.last && o.last.found > 0 && !going.has(o.id) && (
                  <a href={`#/inbox`}>{o.last.found === 1 ? 'One proposal came of it' : `${o.last.found} proposals came of it`}</a>
                )}
              </div>
              <div className="order-keys">
                <select
                  value={o.when}
                  disabled={busy}
                  aria-label={`How often: ${o.words}`}
                  onChange={(e) => put({ id: o.id, when: e.target.value })}
                >
                  {Object.entries(WHEN).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <label className="toggle">
                  <input type="checkbox" checked={o.on} disabled={busy} onChange={(e) => put({ id: o.id, on: e.target.checked })} />
                  <span>On</span>
                </label>
                <label
                  className="toggle"
                  title="The first proposal is built without asking you. It is tested like any change, and your rules for releases hold. The log is not read then, because strangers can write into it."
                >
                  <input type="checkbox" checked={o.act} disabled={busy} onChange={(e) => put({ id: o.id, act: e.target.checked })} />
                  <span>Begin by itself</span>
                </label>
                <button
                  className="key"
                  disabled={busy || going.has(o.id)}
                  onClick={() =>
                    void act(async () => {
                      await post(`${at}/${o.id}/look`)
                      await refresh()
                    })
                  }
                >
                  Look now
                </button>
                <button
                  className="quiet"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await api('DELETE', `${at}/${o.id}`)
                      await refresh()
                    })
                  }
                >
                  Take out
                </button>
              </div>
            </li>
          ))}
        </ul>
        {!orders.length && (
          <ul className="order-ideas" aria-label="Ideas">
            {IDEAS.map(([w, e]) => (
              <li key={w} className="setting">
                <span>
                  <b>{w}</b>
                  <small>{WHEN[e]}</small>
                </span>
                <button disabled={busy} aria-label={`Add: ${w}`} onClick={() => add(w, e)}>
                  Add
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="orders-new"
          onSubmit={(e) => {
            e.preventDefault()
            if (words.trim()) add(words, every)
          }}
        >
          <textarea
            rows={1}
            maxLength={1000}
            value={words}
            aria-label="What should be looked after"
            placeholder="Something else, in your own words"
            onChange={(e) => setWords(e.target.value)}
          />
          <div className="row">
            <select value={every} aria-label="How often" onChange={(e) => setEvery(e.target.value as Order['when'])}>
              {Object.entries(WHEN).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <button className="primary" disabled={busy || !words.trim()}>
              Add
            </button>
          </div>
        </form>
      </div>
      <ActionError error={error} />
    </div>
  )
}
