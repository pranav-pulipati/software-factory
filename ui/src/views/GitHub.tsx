import { useState } from 'react'
import type { GitHubState } from '../../../src/kernel/types.ts'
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
      'Finished work arrives as a pull request, with what was asked, what was proven and what to read first. What reviewers ask for there is worked in.',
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
    name = link?.label ?? 'factory',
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
          <ul>
            {MAY.map(([k, title, says]) => (
              <li key={k}>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={!!link?.[k]}
                    disabled={busy || (k === 'open' && !!link?.merge)}
                    aria-describedby={`may-${k}`}
                    onChange={(e) => put({ [k]: e.target.checked })}
                  />
                  <span>{title}</span>
                </label>
                <p id={`may-${k}`} className="muted">
                  {says(name)}
                </p>
              </li>
            ))}
          </ul>
          {link?.issues && (
            <form
              className="request-line"
              onSubmit={(e) => {
                e.preventDefault()
                if (label?.trim()) put({ label })
              }}
            >
              <label htmlFor="label">Label</label>
              <input id="label" value={label ?? name} maxLength={50} onChange={(e) => setLabel(e.target.value)} />
              {label !== null && label.trim() !== name && <button disabled={busy || !label.trim()}>Save label</button>}
            </form>
          )}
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
