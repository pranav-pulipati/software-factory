import { useState } from 'react'
import type { GitHubState, LinearState } from '../../../src/kernel/types.ts'
import { api } from '../api.ts'
import { ActionError, useAction, useLoad } from '../ui.tsx'
import { when } from '../format.ts'

/** What the factory may do on GitHub by itself. Everything is off until the owner says so. */
const MAY = [
  [
    'issues',
    'Take issues as work',
    (l: string) => `Give an issue the label "${l}" and it is built. Only labels from people who may change the code count.`,
  ],
  [
    'open',
    'Open a pull request',
    () =>
      'Finished work arrives as a pull request, with what was asked, what was proven and what to read first. When a reviewer asks for changes, or begins a comment with /ptah, that is worked in. When others are merged first, it is brought up to date.',
  ],
  ['answer', 'Answer on the issue', () => 'A reaction says that it was seen. A comment is written only when it could not be finished.'],
  [
    'merge',
    'Merge by itself',
    () => 'Only when every requirement is met, your checks on GitHub have passed, and your rules do not ask for you.',
  ],
] as const

export function Connected({ project }: { project: string }) {
  const [tick, setTick] = useState(0),
    { data, error } = useLoad<GitHubState>(`/projects/${project}/github`, tick),
    [label, setLabel] = useState<string | null>(null),
    { busy, error: failed, act } = useAction()
  const put = (b: object) =>
    void act(async () => {
      await api('PUT', `/projects/${project}/github`, b)
      setLabel(null)
      setTick((n) => n + 1)
    })
  if (!data)
    return error ? (
      <section className="abroad">
        <h3>GitHub</h3>
        <p className="muted">{error}</p>
      </section>
    ) : null
  const { link } = data,
    name = link?.label ?? 'ptah',
    any = !!link && MAY.some(([k]) => link[k])
  return (
    <section className="abroad" aria-labelledby="abroad">
      <h3 id="abroad">
        GitHub
        {data.repo && (
          <a href={`https://github.com/${data.repo}`} target="_blank" rel="noreferrer">
            {data.repo}
          </a>
        )}
      </h3>
      {!data.possible ? (
        <p className="muted">{data.problem}</p>
      ) : (
        <>
          <p className="muted">
            {any
              ? `Looked ${data.at ? when(data.at) : 'not yet'}. It looks once a minute.`
              : 'Nothing happens on GitHub until you allow it here.'}
          </p>
          <div className="group-of">
            <ul>
              {MAY.map(([k, title, says]) => (
                <li key={k} className="setting">
                  <label htmlFor={`does-${k}`}>
                    {title}
                    <small id={`may-${k}`}>{says(name)}</small>
                  </label>
                  <span className="toggle">
                    <input
                      id={`does-${k}`}
                      type="checkbox"
                      aria-label={title}
                      aria-describedby={`may-${k}`}
                      checked={!!link?.[k]}
                      disabled={busy || (k === 'open' && !!link?.merge)}
                      onChange={(e) => put({ [k]: e.target.checked })}
                    />
                    <span />
                  </span>
                </li>
              ))}
            </ul>
            {link?.issues && (
              <form
                className="setting"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (label?.trim()) put({ label })
                }}
              >
                <label htmlFor="label">Label that starts work</label>
                <span className="entry">
                  <input id="label" value={label ?? name} maxLength={50} onChange={(e) => setLabel(e.target.value)} />
                  {label !== null && label.trim() !== name && <button disabled={busy || !label.trim()}>Save</button>}
                </span>
              </form>
            )}
          </div>
          {data.held.length > 0 && (
            <>
              <h4>Labelled, and not taken</h4>
              <ul className="held-back">
                {data.held.map((h) => (
                  <li key={h.number}>
                    <a href={h.url} target="_blank" rel="noreferrer">
                      {h.title}
                    </a>
                    <span className="muted">{h.why}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.problem && (
            <p className="action-error" role="alert">
              {data.problem}
            </p>
          )}
        </>
      )}
      <ActionError error={failed} />
    </section>
  )
}

/** Shown once Linear is connected under Account, where its key is. */
export function FromLinear({ project }: { project: string }) {
  const [tick, setTick] = useState(0),
    { data } = useLoad<LinearState>(`/projects/${project}/linear`, tick),
    [label, setLabel] = useState<string | null>(null),
    { busy, error: failed, act } = useAction()
  const put = (b: object) =>
    void act(async () => {
      await api('PUT', `/projects/${project}/linear`, b)
      setLabel(null)
      setTick((n) => n + 1)
    })
  if (!data?.possible) return null
  const { link } = data,
    name = link?.label ?? 'ptah'
  const row = (id: string, title: string, says: string, on: boolean, change: (on: boolean) => void) => (
    <li className="setting">
      <label htmlFor={id}>
        {title}
        <small id={`${id}-says`}>{says}</small>
      </label>
      <span className="toggle">
        <input
          id={id}
          type="checkbox"
          aria-label={title}
          aria-describedby={`${id}-says`}
          checked={on}
          disabled={busy}
          onChange={(e) => change(e.target.checked)}
        />
        <span />
      </span>
    </li>
  )
  return (
    <section className="abroad" aria-labelledby="linear">
      <h3 id="linear">Linear</h3>
      <p className="muted">
        {link
          ? `Looked ${data.at ? when(data.at) : 'not yet'}. It looks once a minute.`
          : 'Nothing is taken from Linear until you allow it here.'}
      </p>
      <div className="group-of">
        <ul>
          {row('linear-issues', 'Take issues as work', `Give an issue the label "${name}" and it is built.`, !!link, (on) =>
            put(on ? { label: name } : { off: true }),
          )}
          {link &&
            row(
              'linear-answer',
              'Answer on the issue',
              'One comment when it is released, or could not be finished.',
              link.answer,
              (answer) => put({ answer }),
            )}
        </ul>
        {link && (
          <form
            className="setting"
            onSubmit={(e) => {
              e.preventDefault()
              if (label?.trim()) put({ label })
            }}
          >
            <label htmlFor="linear-label">Label that starts work</label>
            <span className="entry">
              <input id="linear-label" value={label ?? name} maxLength={50} onChange={(e) => setLabel(e.target.value)} />
              {label !== null && label.trim() !== name && <button disabled={busy || !label.trim()}>Save</button>}
            </span>
          </form>
        )}
      </div>
      {data.problem && (
        <p className="action-error" role="alert">
          {data.problem}
        </p>
      )}
      <ActionError error={failed} />
    </section>
  )
}
