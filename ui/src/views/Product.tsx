import { useEffect, useRef, useState } from 'react'
import { useKept } from '../kept.ts'
import { Usually } from '../Expected.tsx'
import type { ProjectView, DesignView, Question } from '../../../src/kernel/types.ts'
import { brief } from '../../../src/kernel/text.ts'
import { post } from '../api.ts'
import { refresh, useStore } from '../store.ts'
import { href } from '../router.ts'
import { when, plural, words } from '../format.ts'
import { ActionError, Confirm, Icon, Mark, Problem, useAction, useLoad } from '../ui.tsx'
import { proofWords } from '../Proof.tsx'
import { Picture } from '../pictures.tsx'
import { Caption, Exchange, useTries } from '../reel.tsx'
import { AtWork, Way, designed } from './AtWork.tsx'
import { Phone } from './Phone.tsx'

const later = async (fn: () => Promise<unknown>) => {
  await fn()
  await refresh()
}

function Interview({ id, questions }: { id: string; questions: Question[] }) {
  const open = questions.filter((q) => !q.answer)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [other, setOther] = useState<Record<string, string>>({})
  const { busy, error, act } = useAction()
  const send = (recommended: boolean) =>
    void act(() =>
      later(() => {
        const out: Record<string, string> = {}
        if (!recommended)
          for (const q of open) {
            const v = other[q.id]?.trim() || answers[q.id] || q.recommended
            if (v) out[q.id] = v
          }
        return post(`/projects/${id}/answers`, { answers: out })
      }),
    )
  return (
    <form
      className="interview doc"
      onSubmit={(e) => {
        e.preventDefault()
        send(false)
      }}
    >
      <h2>{open.length === 1 ? 'One question' : `${open.length} questions`} before it is planned</h2>
      <p className="lede">The recommended answer is already chosen. Change what you disagree with, or write your own.</p>
      {open.map((q) => (
        <fieldset key={q.id}>
          <legend>{q.question}</legend>
          <p className="why">{q.why}</p>
          {q.options.map((o) => (
            <label key={o} className="option">
              <input
                type="radio"
                name={q.id}
                value={o}
                checked={!other[q.id] && (answers[q.id] ?? q.recommended) === o}
                onChange={() => {
                  setAnswers({ ...answers, [q.id]: o })
                  setOther({ ...other, [q.id]: '' })
                }}
              />
              <span>
                {o}
                {o === q.recommended && <em> Recommended</em>}
              </span>
            </label>
          ))}
          {!q.options.includes(q.recommended) && q.recommended && <p className="muted">Recommended: {q.recommended}</p>}
          <label className="own">
            <span className="sr">Your own answer to: {q.question}</span>
            <input
              type="text"
              placeholder="Or answer in your own words"
              value={other[q.id] ?? ''}
              onChange={(e) => setOther({ ...other, [q.id]: e.target.value })}
            />
          </label>
        </fieldset>
      ))}
      <ActionError error={error} />
      <div className="row">
        <button className="primary" disabled={busy}>
          Send answers
        </button>
        <button type="button" disabled={busy} onClick={() => send(true)}>
          Use the recommendations
        </button>
      </div>
    </form>
  )
}

function Approval({ view }: { view: ProjectView }) {
  const bp = (view.proposal ?? view.blueprint)!
  // Only a proposal that sits beside an existing blueprint has something to differ from.
  const current = view.proposal ? view.blueprint : null
  const before = new Map(current?.capabilities.flatMap((c) => c.claims.map((x) => [x.id, x] as const)) ?? [])
  const after = new Set(bp.capabilities.flatMap((c) => c.claims.map((x) => x.id)))
  const removed = [...before.values()].filter((c) => !after.has(c.id))
  const states = new Map(view.map.capabilities.flatMap((c) => c.claims.map((x) => [x.id, x.state] as const)))
  const [note, setNote] = useState('')
  const [revising, setRevising] = useState(false)
  const { busy, error, act } = useAction()
  const decide = (approved: boolean) =>
    void act(() =>
      later(() =>
        post(`/projects/${view.project.id}/approve`, { what: 'blueprint', approved, ...(approved ? {} : { note: note.trim() }) }),
      ),
    )
  return (
    <div className="doc approval">
      <h2>{current ? `Proposed change to ${bp.name}` : bp.name}</h2>
      <p className="lede">{bp.summary}</p>
      <p>
        <strong>For:</strong> {bp.users}
      </p>
      <p className="muted">
        {current
          ? 'These are the requirements the product would have to meet. New, changed and removed ones are marked.'
          : 'These are the requirements the product has to meet. Approve them, or say what should change.'}
      </p>
      {bp.capabilities.map((c) => (
        <section key={c.id} className="capability">
          <h3>{c.title}</h3>
          <p>{c.summary}</p>
          <ul className="claims">
            {c.claims.map((cl) => {
              const old = before.get(cl.id)
              const change = !current
                ? null
                : !old
                  ? 'New'
                  : old.statement !== cl.statement || old.importance !== cl.importance
                    ? 'Changed'
                    : null
              return (
                <li key={cl.id}>
                  <span className={`claim static${change ? ' differs' : ''}`}>
                    <Mark state={change ? 'unproven' : (states.get(cl.id) ?? 'unproven')} />
                    <span>
                      {change && <strong className="change-word">{change} </strong>}
                      {cl.statement}
                      {cl.importance === 'should' && <em className="should"> Nice to have</em>}
                      {change === 'Changed' && old && (
                        <span className="was">
                          {old.statement !== cl.statement
                            ? `Was: ${old.statement}`
                            : `Was: ${old.importance === 'must' ? 'required' : 'nice to have'}`}
                        </span>
                      )}
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {removed.length > 0 && (
        <section className="capability">
          <h3>Removed</h3>
          <p>The product would no longer be required to do this.</p>
          <ul className="claims">
            {removed.map((cl) => (
              <li key={cl.id}>
                <span className="claim static differs">
                  <Mark state={states.get(cl.id) ?? 'unproven'} />
                  <span>
                    <strong className="change-word">Removed </strong>
                    <s>{cl.statement}</s>
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {bp.outOfScope.length > 0 && (
        <section>
          <h3>Not included</h3>
          <ul className="plain">
            {bp.outOfScope.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </section>
      )}
      <div className="decide">
        {revising && (
          <label className="field">
            What should change?
            <textarea rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        )}
        <ActionError error={error} />
        <div className="row">
          {revising ? (
            <>
              <button className="primary" disabled={busy || !note.trim()} onClick={() => decide(false)}>
                Send changes
              </button>
              <button onClick={() => setRevising(false)}>Cancel</button>
            </>
          ) : (
            <>
              <button className="primary" disabled={busy} onClick={() => decide(true)}>
                {current ? 'Approve change' : 'Approve blueprint'}
              </button>
              <button disabled={busy} onClick={() => setRevising(true)}>
                Ask for changes
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

interface Pointed {
  page: string
  kind: string
  name: string
  under: string
}

/** Always at hand under the product: say what should be different, and point at it if that is easier. */
function Ask({
  view,
  at,
  drop,
  point,
  pointing,
}: {
  view: ProjectView
  at: Pointed | null
  drop: () => void
  point?: () => void
  pointing: boolean
}) {
  const [text, setText] = useKept(`change ${view.project.id}`),
    [sent, setSent] = useState(false)
  const { busy, error, act } = useAction(),
    box = useRef<HTMLTextAreaElement>(null)
  const active = view.changes.filter(
    (c) =>
      c.status !== 'held' &&
      !/done|delivered|released|cancelled|rejected/.test(c.status) &&
      !view.sessions.some((s) => s.status === 'running' && s.step?.includes(`${c.id}.`)),
  )
  useEffect(() => {
    if (at) {
      setSent(false)
      box.current?.focus()
    }
  }, [at])
  const send = () => {
    if (text.trim() && !busy)
      void act(() => later(() => post(`/projects/${view.project.id}/changes`, { request: text.trim(), ...(at ? { at } : {}) }))).then(
        (ok) => {
          if (ok) {
            setText('')
            setSent(true)
            drop()
          }
        },
      )
  }
  return (
    <div className="ask-bar">
      {active.length > 0 && (
        <ul className="in-progress" aria-label="Changes in progress">
          {active.map((c) => (
            <li key={c.id} className="glass">
              {typeof c.data['request'] === 'string' && c.data['request'].trim() !== c.title ? (
                <details>
                  <summary>
                    <strong>{c.title}</strong>
                  </summary>
                  <p>{c.data['request']}</p>
                </details>
              ) : (
                <strong>{c.title}</strong>
              )}
              <span>{words(c.status)}</span>
            </li>
          ))}
        </ul>
      )}
      <ActionError error={error} />
      <form
        className="bar glass"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        {point && (
          <button
            type="button"
            className="key"
            aria-pressed={pointing}
            title="Click a part of the running product and say what should be different about it"
            onClick={point}
          >
            {pointing ? 'Stop pointing' : 'Point'}
          </button>
        )}
        <div className="wish">
          <label htmlFor="change" className={at ? '' : 'sr'}>
            {at ? (
              <>
                What should be different about the {at.kind}
                {at.name && (
                  <>
                    {' '}
                    <q>{at.name}</q>
                  </>
                )}
                {at.under && at.under !== at.name && (
                  <>
                    {' '}
                    under <q>{at.under}</q>
                  </>
                )}
                ?
              </>
            ) : (
              'Ask for a change'
            )}
          </label>
          <textarea
            id="change"
            ref={box}
            rows={1}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setSent(false)
            }}
            placeholder={
              pointing
                ? 'Click the part that should be different'
                : sent
                  ? 'Sent. The change appears here as work starts.'
                  : at
                    ? ''
                    : 'What should be different?'
            }
            onKeyDown={(e) => {
              if (e.key === 'Escape' && at) drop()
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
          />
          {sent && (
            <span className="sr" role="status">
              Sent. The change appears here as work starts.
            </span>
          )}
        </div>
        <button className="primary" disabled={busy || !text.trim()}>
          Ask for change
        </button>
      </form>
      {!!text.trim() && (
        <p className="hint usual">
          <Usually of="change" />
        </p>
      )}
    </div>
  )
}

/** For a repository the owner brought in: what was delivered to it, and the way back to their own tools. */
function Repository({ view }: { view: ProjectView }) {
  const id = view.project.id,
    source = view.project.settings.source!
  const { busy, error, act } = useAction()
  const [note, setNote] = useState('')
  const [latest, ...earlier] = view.changes.filter((c) => typeof c.data['branch'] === 'string').reverse()
  const pull = (c: ProjectView['changes'][number]) =>
    typeof c.data['pullRequest'] === 'string' ? (
      <PullRequest project={id} change={c.id} url={c.data['pullRequest']} />
    ) : (
      <Confirm
        className="primary"
        confirm="Push and create it"
        disabled={busy}
        onConfirm={() => void act(() => later(() => post(`/projects/${id}/changes/${c.id}/pull-request`)))}
      >
        Create pull request
      </Confirm>
    )
  const asked = typeof latest?.data['request'] === 'string' ? latest.data['request'].trim() : ''
  return (
    <section className="sheet repository" aria-label="Your repository">
      <div className="delivery">
        {latest ? (
          <>
            <p className="standing">Ready to merge</p>
            <h2>{brief(asked || latest.title)}</h2>
            <code className="branch">{String(latest.data['branch'])}</code>
            <p>{proofWords(view.map.counts)}. Your checkout was not touched.</p>
            {asked && brief(asked) !== asked && (
              <details>
                <summary>What was asked for</summary>
                <p>{asked}</p>
              </details>
            )}
            <div className="row">
              {pull(latest)}
              <button disabled={busy} onClick={() => void act(() => post(`/projects/${id}/open-editor`))}>
                Open in editor
              </button>
            </div>
            {earlier.length > 0 && (
              <details className="earlier">
                <summary>{plural(earlier.length, 'earlier branch', 'earlier branches')}</summary>
                <ul className="entries">
                  {earlier.map((c) => (
                    <li key={c.id}>
                      <strong>{brief(c.title)}</strong>
                      <p>
                        <code>{String(c.data['branch'])}</code>
                      </p>
                      {pull(c)}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        ) : (
          <>
            <h2>What should change in {view.project.name}?</h2>
            <p>
              Say it below. The finished change arrives here as a branch, tried against{' '}
              {plural(
                view.map.capabilities.reduce((n, c) => n + c.claims.length, 0),
                'requirement',
              )}{' '}
              your code keeps today. Your checkout is never touched.
            </p>
            <div className="row">
              <button disabled={busy} onClick={() => void act(() => post(`/projects/${id}/open-editor`))}>
                Open in editor
              </button>
            </div>
          </>
        )}
        <ActionError error={error} />
      </div>
      <footer className="source">
        <p>
          <code>{source.path}</code>, branch <code>{source.branch}</code>.{source.dirty ? ' Uncommitted changes are not included.' : ''}
          {source.problem && (
            <span className="action-error" role="alert">
              {' '}
              {source.problem}
            </span>
          )}
          {note && <span role="status"> {note}</span>}
        </p>
        <button
          disabled={busy}
          title="New commits are taken in and checked by themselves. This does it now"
          onClick={() =>
            void act(() =>
              later(async () => {
                const r = await post<{ files: number }>(`/projects/${id}/sync`)
                setNote(r.files ? `Took in ${plural(r.files, 'changed file')}.` : 'Already up to date.')
              }),
            )
          }
        >
          Take in new commits
        </button>
      </footer>
    </section>
  )
}

/** The pull request as its host sees it, refreshed while it is open and in view. */
function PullRequest({ project, change, url }: { project: string; change: string; url: string }) {
  const [tick, setTick] = useState(0)
  const { data, error } = useLoad<{
    state: string
    review: string
    checks: { name: string; url: string; state: 'pass' | 'fail' | 'running' }[]
  }>(`/projects/${project}/changes/${change}/pull-request`, tick)
  const open = data?.state !== 'merged' && data?.state !== 'closed'
  useEffect(() => {
    if (!open) return
    const t = setInterval(() => {
      if (!document.hidden) setTick((n) => n + 1)
    }, 30000)
    return () => clearInterval(t)
  }, [open])
  const say = { pass: 'Passed', fail: 'Failed', running: 'Running' }
  return (
    <div className="pull-request">
      <a href={url} target="_blank" rel="noreferrer">
        Open the pull request
      </a>
      {data && (
        <span className="muted">
          {' '}
          {data.state === 'merged'
            ? 'Merged'
            : data.state === 'closed'
              ? 'Closed without merging'
              : data.review === 'approved'
                ? 'Approved, not merged yet'
                : data.review === 'changes_requested'
                  ? 'Changes requested'
                  : 'Open'}
        </span>
      )}
      {error && <p className="muted">Its state is not available: {error}</p>}
      {open && !!data?.checks.length && (
        <ul>
          {data.checks.map((k) => (
            <li key={k.name + k.url}>
              <span className={`pr-${k.state}`}>{say[k.state]}</span>{' '}
              {/^https:/.test(k.url) ? (
                <a href={k.url} target="_blank" rel="noreferrer">
                  {k.name}
                </a>
              ) : (
                k.name
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A released command-line product, at work: a line to run it with, and what it printed. */
function Command({ view, command }: { view: ProjectView; command: string }) {
  const id = view.project.id,
    { busy, error, act } = useAction()
  const [args, setArgs] = useState('--help'),
    [input, setInput] = useState(''),
    [feeding, setFeeding] = useState(false)
  const [out, setOut] = useState<{ code: number; output: string; ms: number } | null>(null)
  const [copied, setCopied] = useState(false)
  const run = () => void act(async () => setOut(await post(`/projects/${id}/try`, { args, input })))
  // It introduces itself.
  useEffect(run, [id])
  return (
    <section className="sheet service" aria-label="The released command">
      <div className="service-bar">
        <h2>Run it</h2>
        <span className="url">In a sandbox here. Your files are out of its reach.</span>
        <button
          onClick={() =>
            void navigator.clipboard.writeText(command).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 2000)
            })
          }
          title={command}
        >
          {copied ? 'Copied' : 'Copy the command for your terminal'}
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          run()
        }}
      >
        <div className="request-line">
          <span className="prompt">{view.project.name}</span>
          <input aria-label="Options" value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} autoComplete="off" />
          <button type="button" aria-pressed={feeding} onClick={() => setFeeding(!feeding)}>
            Give it text
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Running' : 'Run'}
          </button>
        </div>
        {feeding && (
          <label className="field">
            Standard input
            <textarea
              rows={6}
              autoFocus
              value={input}
              onChange={(e) => setInput(e.target.value)}
              spellCheck={false}
              placeholder="Paste text for it to read"
            />
          </label>
        )}
      </form>
      <ActionError error={error} />
      <div className="answer">
        {out && (
          <p role="status">
            <strong className={out.code ? 'bad' : 'good'}>{out.code ? `Exit code ${out.code}` : 'Finished'}</strong>{' '}
            <span className="muted">in {out.ms} ms</span>
          </p>
        )}
        <pre tabIndex={0}>{out ? out.output || '(nothing printed)' : ''}</pre>
      </div>
    </section>
  )
}

/** The running product, in a window of its own. */
function Live({
  view,
  shot,
  pointing,
  setPointing,
  setAt,
}: {
  view: ProjectView
  shot: string | null
  pointing: boolean
  setPointing: (on: boolean) => void
  setAt: (at: Pointed | null) => void
}) {
  const id = view.project.id,
    url = view.liveUrl!
  const [reload, setReload] = useState(0),
    [there, setThere] = useState(false),
    [phone, setPhone] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null),
    { busy, error, act } = useAction()
  const version = view.releases.find((r) => r.status === 'live')?.id
  const shown = useLoad<{ url: string | null }>(`/projects/${id}/view`, version)
  const origin = shown.data?.url ?? null
  useEffect(() => {
    if (origin) frame.current?.contentWindow?.postMessage({ factory: 1, f: 'point', on: pointing }, origin)
    if (pointing) frame.current?.focus()
  }, [pointing, origin])

  useEffect(() => {
    const listen = (e: MessageEvent) => {
      if (!origin || e.origin !== origin || e.source !== frame.current?.contentWindow || e.data?.factory !== 1) return
      const s = (v: unknown) => (typeof v === 'string' ? v.slice(0, 500) : '')
      if (e.data.f === 'pointed' && e.data.at) {
        setPointing(false)
        setAt({
          ...e.data.at,
          page: s(e.data.at.page),
          kind: s(e.data.at.kind) || 'part',
          name: s(e.data.at.name),
          under: s(e.data.at.under),
        })
      }
      // Another page in the frame starts without knowing that the owner is pointing.
      if (e.data.f === 'left' || e.data.f === 'page') setPointing(false)
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [origin])

  return (
    <section className={`window${pointing ? ' pointing' : ''}`} aria-label="The running product">
      <div className="window-bar">
        <button
          className="icon-button"
          onClick={() => {
            setReload(reload + 1)
            setPointing(false)
            setAt(null)
          }}
          aria-label="Reload product"
          title="Reload product"
        >
          <Icon name="reload" />
        </button>
        <span className="url">{url}</span>
        <button className="icon-button" onClick={() => setPhone(true)} aria-label="On your phone" title="On your phone">
          <Icon name="phone" />
        </button>
        <Confirm
          className="quiet"
          confirm="Confirm stop"
          disabled={busy}
          onConfirm={() => void act(() => later(() => post(`/projects/${id}/stop`)))}
        >
          Stop product
        </Confirm>
        <a
          className="icon-button"
          href={url}
          target="_blank"
          rel="noreferrer"
          aria-label="Open product in a new tab"
          title="Open in a new tab"
        >
          <Icon name="open" />
        </a>
      </div>
      {phone && <Phone id={id} name={view.project.name} close={() => setPhone(false)} />}
      <ActionError error={error} />
      {shown.error && <Problem error={shown.error} retry={shown.reload} />}
      <div className="glass-pane">
        {!there && shot && <Picture project={id} name={shot} />}
        {origin && (
          <iframe
            ref={frame}
            key={`${reload}-${version}`}
            title={`${view.project.name}, running`}
            src={origin}
            sandbox="allow-scripts allow-forms allow-same-origin"
            onLoad={() => setThere(true)}
          />
        )}
      </div>
    </section>
  )
}

/** A running service has no screen, so its place is taken by what one would do with it: ask it something. */
/** What a product without pages was last asked, and what it said: something to see while it is not running. */
function Lately({ project }: { project: string }) {
  const { state } = useStore(),
    { reel, data } = useTries(project, state?.projects.find((c) => c.project.id === project)?.tries ?? [])
  if (!data || !reel.steps.length) return null
  return (
    <div className="lately">
      <h3>From its last test</h3>
      <a href={href(project, 'promises', { claim: data.claim.id })} aria-label={`Watch the test: ${data.claim.title}`}>
        <Exchange reel={reel} plain />
      </a>
      <Caption reel={reel} />
    </div>
  )
}
function Service({ view }: { view: ProjectView }) {
  const id = view.project.id,
    { busy, error, act } = useAction()
  const [method, setMethod] = useState('GET'),
    [path, setPath] = useState(view.blueprint?.runtime.health ?? '/'),
    [body, setBody] = useState(''),
    [key, setKey] = useState('')
  const [got, setGot] = useState<{ status: number; type: string; body: string; ms: number } | null>(null)
  // Until the owner asks something, it shows what it was last asked and what it said.
  const { state } = useStore(),
    { reel, data } = useTries(id, got ? [] : (state?.projects.find((c) => c.project.id === id)?.tries ?? []))
  let text = got?.body ?? ''
  if (/json/.test(got?.type ?? ''))
    try {
      text = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      /* shown as it came */
    }
  return (
    <section className="sheet service" aria-label="The running service">
      <div className="service-bar">
        <h2>Ask it something</h2>
        <span className="url">{view.liveUrl}</span>
        <Confirm
          className="quiet"
          confirm="Confirm stop"
          disabled={busy}
          onConfirm={() => void act(() => later(() => post(`/projects/${id}/stop`)))}
        >
          Stop product
        </Confirm>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void act(async () =>
            setGot(await post(`/projects/${id}/request`, { method, path, body: method === 'GET' ? '' : body, authorization: key })),
          )
        }}
      >
        <div className="request-line">
          <select aria-label="Method" value={method} onChange={(e) => setMethod(e.target.value)}>
            {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <input aria-label="Path" value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} autoComplete="off" />
          <button className="primary" disabled={busy || !path.startsWith('/')}>
            {busy ? 'Sending' : 'Send request'}
          </button>
        </div>
        {method !== 'GET' && (
          <label className="field">
            Body
            <textarea
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              spellCheck={false}
              placeholder={'{ "name": "value" }'}
            />
          </label>
        )}
        <details>
          <summary className="muted">Authorization</summary>
          <input
            aria-label="Authorization header"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            placeholder="Bearer and your key"
          />
        </details>
      </form>
      <ActionError error={error} />
      {got ? (
        <div className="answer">
          <p role="status">
            <strong className={got.status < 400 ? 'good' : 'bad'}>{got.status}</strong>{' '}
            <span className="muted">
              in {got.ms} ms{got.type && `, ${got.type.split(';')[0]}`}
            </span>
          </p>
          <pre tabIndex={0}>{text || 'No body.'}</pre>
        </div>
      ) : data && reel.steps.length ? (
        <div className="answer shown">
          <a className="tried" href={href(id, 'promises', { claim: data.claim.id })}>
            <Mark state={data.state} />
            <span>{data.claim.title}</span>
          </a>
          <Exchange reel={reel} />
          <Caption reel={reel} />
        </div>
      ) : (
        <p className="muted answer">Send a request to see what the released version answers.</p>
      )}
    </section>
  )
}

function Stage({ view, shot }: { view: ProjectView; shot: string | null }) {
  const id = view.project.id,
    source = view.project.settings.source,
    working = view.sessions.some((s) => s.status === 'running')
  const [pointing, setPointing] = useState(false),
    [at, setAt] = useState<Pointed | null>(null)
  const { busy, error, act } = useAction()
  const design = useLoad<DesignView>(!view.liveUrl && view.hasDesign ? `/projects/${id}/design` : null, view.phase)
  // Released, and stopped by the owner or never started here.
  const rest =
    !view.liveUrl && !view.command && !source
      ? [...view.releases].filter((r) => r.status === 'live' || r.status === 'stopped').sort((a, b) => b.data.version - a.data.version)[0]
      : undefined
  const web = !!view.liveUrl && view.blueprint?.runtime.surface !== 'service' && !source
  const built = !!view.liveUrl || view.releases.length > 0 || !!source
  // C starts a change.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (
        e.key !== 'c' ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        t.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) ||
        document.querySelector('dialog[open]')
      )
        return
      const box = document.getElementById('change')
      if (box) {
        e.preventDefault()
        box.focus()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const thing = source ? (
    <Repository view={view} />
  ) : web ? (
    <Live view={view} shot={shot} pointing={pointing} setPointing={setPointing} setAt={setAt} />
  ) : view.liveUrl ? (
    <Service view={view} />
  ) : view.command ? (
    <Command view={view} command={view.command} />
  ) : rest ? (
    <section className={shot ? 'window resting' : 'sheet asleep'} aria-label="The product">
      {shot && <Picture project={id} name={shot} />}
      <div>
        <h2>Version {rest.data.version} is not running</h2>
        <p>It was released {when(rest.created)}. Its data is kept, and it starts where it stopped.</p>
        <div className="row">
          <button
            className="primary"
            disabled={busy}
            onClick={() => void act(() => later(() => post(`/projects/${id}/releases/${rest.id}/rollback`)))}
          >
            Start version {rest.data.version}
          </button>
        </div>
      </div>
      {!shot && <Lately project={id} />}
    </section>
  ) : view.hasDesign ? (
    <section className="window" aria-label="Prototype">
      <div className="window-bar">
        <span className="url">Prototype, not yet released</span>
        <a className="button" href={href(id, 'design')}>
          Edit design
        </a>
      </div>
      {design.error && <Problem error={design.error} retry={design.reload} />}
      <div className="glass-pane">
        {design.data && <iframe title="Prototype" sandbox="allow-scripts allow-forms" src={design.data.url} />}
      </div>
    </section>
  ) : (
    <section className="sheet making" aria-label="The work">
      <h2>{view.activity ?? 'Nothing to look at yet'}</h2>
      <p>
        {working
          ? 'The product appears here once it is released. Until then you can follow each agent, and correct it.'
          : 'The running product appears here once it is released. A prototype appears first if one is designed.'}
      </p>
      {working && <AtWork view={view} />}
    </section>
  )
  const seen = source || view.liveUrl || view.command || view.hasDesign
  return (
    <div className="product">
      {thing}
      {seen && !built && <Way phase={view.phase} design={designed(view)} />}
      {seen && working && <AtWork view={view} />}
      <ActionError error={error} />
      {built ? (
        <Ask
          view={view}
          at={at}
          drop={() => setAt(null)}
          pointing={pointing}
          point={
            web
              ? () => {
                  setAt(null)
                  setPointing(!pointing)
                }
              : undefined
          }
        />
      ) : (
        view.map.counts.proven > 0 &&
        !working && (
          <div className="bar glass">
            <p>Not released yet.</p>
            <Confirm
              className="primary"
              confirm="Confirm release"
              disabled={busy}
              onConfirm={() => void act(() => later(() => post(`/projects/${id}/release`)))}
            >
              Release product
            </Confirm>
          </div>
        )
      )}
    </div>
  )
}

export function Product({ view, shot }: { view: ProjectView; shot: string | null }) {
  const id = view.project.id
  const open = view.questions.filter((q) => !q.answer)
  // A product that exists stays in sight; its questions wait in the inbox.
  const asking =
    !view.releases.length &&
    !view.project.settings.source &&
    open.length > 0 &&
    (view.phase === 'discovery' || view.attention.some((a) => a.kind === 'questions'))
  const approving = !!(view.proposal ?? view.blueprint) && view.attention.some((a) => a.kind === 'approve-blueprint')
  if (asking)
    return (
      <div className="sheet page">
        <Interview id={id} questions={view.questions} />
      </div>
    )
  if (approving)
    return (
      <div className="sheet page">
        <Approval view={view} />
      </div>
    )
  if (!view.map.capabilities.length) {
    const failed = view.attention.some((a) => a.kind === 'failed')
    return (
      <div className="sheet making">
        <h2>{view.activity ?? (view.project.paused ? 'Paused' : 'Getting ready')}</h2>
        <p>
          {view.project.paused
            ? 'The project is paused. Resume it to continue.'
            : failed
              ? 'The work stopped before any requirements were written. See what failed above.'
              : 'Your idea is being turned into requirements the product must meet. They light up on the left as they are proven.'}
        </p>
        <Way phase={view.phase} design={designed(view)} />
        <AtWork wide view={view} />
        <blockquote>
          <p>{view.project.idea}</p>
        </blockquote>
      </div>
    )
  }
  return <Stage view={view} shot={shot} />
}
