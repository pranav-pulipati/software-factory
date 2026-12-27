import { useState } from 'react'
import type { ProjectView } from '../../../src/kernel/types.ts'
import { api, post } from '../api.ts'
import { refresh } from '../store.ts'
import { go } from '../router.ts'
import { when } from '../format.ts'
import { ActionError, Confirm, useAction } from '../ui.tsx'
import { Connected } from './GitHub.tsx'
import { Orders } from './Orders.tsx'

const later = async (fn: () => Promise<unknown>) => {
  await fn()
  await refresh()
}

/** Everything the owner decides about one product that is not about its next change. */
export function Settings({ view }: { view: ProjectView }) {
  const p = view.project,
    [name, setName] = useState(p.name),
    { busy, error, act } = useAction(),
    put = (b: object) => void act(() => later(() => api('PATCH', `/projects/${p.id}`, b)))
  return (
    <div className="settings">
      <ActionError error={error} />
      <section>
        <h3>This product</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim() && name.trim() !== p.name) put({ name: name.trim() })
          }}
        >
          <label>
            Name
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <button disabled={busy || !name.trim() || name.trim() === p.name}>Rename</button>
        </form>
        <div className="setting">
          <span>
            <b id="asks">When a change alters what the product already has to do</b>
            <small>Releases follow the rules under How we work in any case.</small>
          </span>
          <div className="segmented" role="group" aria-labelledby="asks">
            <button
              aria-pressed={p.settings.autonomy === 'guided'}
              disabled={busy}
              onClick={() => put({ settings: { autonomy: 'guided' } })}
            >
              Ask me
            </button>
            <button
              aria-pressed={p.settings.autonomy === 'autonomous'}
              disabled={busy}
              onClick={() => put({ settings: { autonomy: 'autonomous' } })}
            >
              Go on alone
            </button>
          </div>
        </div>
      </section>
      {p.settings.source && <Connected project={p.id} />}
      <section>
        <h3>Looked after without asking each time</h3>
        <Orders view={view} />
      </section>
      <section>
        <h3>What it may reach</h3>
        <Outside view={view} />
      </section>
      {view.liveUrl && (
        <section>
          <h3>Your server</h3>
          <Server view={view} />
        </section>
      )}
      <section>
        <h3>Put it away</h3>
        <div className="setting">
          <span>Agents stop, and it leaves the list. Nothing is deleted: it stays under Products, among the archived ones.</span>
          <Confirm
            confirm="Confirm: archive it"
            disabled={busy}
            onConfirm={() =>
              void act(async () => {
                await api('PATCH', `/projects/${p.id}`, { archived: true })
                await refresh()
                go('#/')
              })
            }
          >
            Archive this product
          </Confirm>
        </div>
      </section>
    </div>
  )
}

/** Puts the live version on a machine of the owner, with the owner's own ssh. */
function Server({ view }: { view: ProjectView }) {
  const { busy, error, act } = useAction()
  const id = view.project.id,
    to = view.project.settings.target
  const [host, setHost] = useState(to?.host ?? ''),
    [port, setPort] = useState(String(to?.port ?? 8080))
  const last = view.runs.filter((r) => r.workflow === 'deploy').sort((a, b) => b.created - a.created)[0]
  const going = !!last && ['queued', 'running', 'parked'].includes(last.status)
  const live = view.releases.find((r) => r.status === 'live')?.data.version
  return (
    <div className="outside">
      <p className="muted">
        Builds the live version as a container on your server. An update first sets aside the data that is there, and the version before it
        returns if the new one does not answer. Data from this computer is not sent. It uses your own ssh keys and answers only on the
        server itself, so put your own web server in front of it.
      </p>
      <form onSubmit={(e) => e.preventDefault()}>
        <label>
          Server
          <input
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="me@server.example.com"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label>
          Port
          <input value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" autoComplete="off" />
        </label>
        <Confirm
          className="primary"
          confirm="Confirm deploy"
          disabled={busy || going || !host.trim() || !port.trim()}
          onConfirm={() => void act(() => later(() => post(`/projects/${id}/deploy`, { host: host.trim(), port: Number(port) })))}
        >{`Deploy version ${live}`}</Confirm>
      </form>
      <ActionError error={error} />
      {going && <p role="status">On its way to the server.</p>}
      {last?.status === 'failed' && (
        <>
          <p className="action-error" role="alert">
            The last deployment did not finish.
          </p>
          <pre tabIndex={0}>{last.error}</pre>
        </>
      )}
      {to?.version && (
        <dl className="facts">
          <dt>Running there</dt>
          <dd>
            Version {to.version}
            {to.at ? `, since ${when(to.at)}` : ''}
          </dd>
          <dt>See it from here</dt>
          <dd>
            <code>
              ssh -L {to.port}:127.0.0.1:{to.port} {to.host}
            </code>
          </dd>
          {to.note && (
            <>
              <dt>Note</dt>
              <dd>{to.note}</dd>
            </>
          )}
        </dl>
      )}
    </div>
  )
}

/** Hosts and secrets the owner grants to released versions. Values go in and never come back out. */
function Outside({ view }: { view: ProjectView }) {
  const { busy, error, act } = useAction()
  const [host, setHost] = useState(''),
    [name, setName] = useState(''),
    [value, setValue] = useState('')
  const id = view.project.id,
    hosts = view.project.settings.hosts ?? []
  const saveHosts = (next: string[]) =>
    act(async () => {
      await api('PUT', `/projects/${id}/hosts`, { hosts: next })
      setHost('')
      await refresh()
    })
  const saveSecret = (n: string, v: string) =>
    act(async () => {
      await api('PUT', `/projects/${id}/secrets`, { name: n, value: v })
      setName('')
      setValue('')
      await refresh()
    })
  return (
    <div className="outside">
      <p className="muted">
        Released versions reach only the hosts listed here, over HTTPS. Agents, builds and tests reach none of them and see only the names
        of secrets. A change restarts the live version.
      </p>
      <ActionError error={error} />
      <h3>Hosts</h3>
      {!!hosts.length && (
        <ul>
          {hosts.map((h) => (
            <li key={h}>
              <code>{h}</code>
              <button disabled={busy} aria-label={`Remove ${h}`} onClick={() => void saveHosts(hosts.filter((x) => x !== h))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void saveHosts([...hosts, host])
        }}
      >
        <label>
          Host name
          <input
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="api.example.com"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button disabled={busy || !host.trim()}>Allow host</button>
      </form>
      <h3>Secrets</h3>
      {!!view.secrets.length && (
        <ul>
          {view.secrets.map((s) => (
            <li key={s}>
              <code>{s}</code>
              <button disabled={busy} aria-label={`Remove ${s}`} onClick={() => void saveSecret(s, '')}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void saveSecret(name.trim(), value)
        }}
      >
        <label>
          Name
          <input
            value={name}
            onChange={(e) => setName(e.target.value.toUpperCase())}
            placeholder="API_KEY"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label>
          Value
          <input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="new-password" />
        </label>
        <button disabled={busy || !name.trim() || !value}>Save secret</button>
      </form>
    </div>
  )
}
