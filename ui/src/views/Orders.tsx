import { useState } from 'react'
import type { Order, ProjectView } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { refresh } from '../store.ts'
import { when as moment } from '../format.ts'
import { ActionError, useAction } from '../ui.tsx'

const WHEN: Record<Order['when'], string> = { day: 'Every day', week: 'Every week', month: 'Every month', release: 'After each release' }
const IDEAS: [string, Order['when']][] = [
  ['Look for packages with known weaknesses, and propose the update that closes them', 'week'],
  ['Read what the live version wrote for errors that people may have met', 'day'],
  ['Use the product like somebody new, and propose the one thing that would help them most', 'release'],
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
      <p className="muted">
        Say once what should be looked after. Somebody then goes through the product in a copy, and brings what is worth changing to your
        inbox.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (words.trim()) add(words, every)
        }}
      >
        <textarea
          rows={2}
          maxLength={1000}
          value={words}
          aria-label="What should be looked after"
          placeholder={IDEAS[0]![0]}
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
            Look after it
          </button>
        </div>
      </form>
      {!orders.length && (
        <ul className="order-ideas" aria-label="Ideas">
          {IDEAS.map(([w, e]) => (
            <li key={w}>
              <button
                className="quiet"
                onClick={() => {
                  setWords(w)
                  setEvery(e)
                }}
              >
                <span>{w}</span>
                <small>{WHEN[e]}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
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
      <ActionError error={error} />
    </div>
  )
}
