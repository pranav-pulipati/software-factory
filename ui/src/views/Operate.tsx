import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { AgentSession, FactoryEvent, ProjectView, Run } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { refresh, useStore } from '../store.ts'
import type { Route } from '../router.ts'
import { Tell } from './AtWork.tsx'
import { Trade } from '../marks.tsx'
import { clock, count, duration, modelName, money, plural, when, words } from '../format.ts'
import { ActionError, coded, Confirm, Problem, useAction, useLoad } from '../ui.tsx'
import { answered, typographic, workName } from '../sentences.ts'
import { Prose } from '../prose.tsx'
import { PutRight } from './Plan.tsx'
import { Overview, readiness, unpriced } from './Overview.tsx'
import { Sections } from './Sections.tsx'
import { Settings } from './Settings.tsx'
import type { Section } from './Sections.tsx'

/** What a step of the work was for. Its key is an address inside the factory and means nothing to anyone else. */
function stepName(key: string, view: ProjectView): string {
  const [a = '', id = '', b = '', n = ''] = key.split(':'),
    again = Number(b === 'build' || b === 'verify' ? n : id) > 1 ? ', again' : ''
  if (a === 'task') {
    const t = view.tasks.find((x) => x.id === id)?.title ?? 'A task'
    return b === 'build' ? `Build: ${t}${again}` : b === 'verify' ? `Try it independently: ${t}${again}` : `Given up: ${t}`
  }
  const known: Record<string, string> = {
    change: 'Take in the request',
    blueprint: 'Plan what it must do',
    plan: 'Write the plan down',
    scope: 'Find the requirements that need a test',
    checks: 'Write the hidden tests',
    design: 'Design it',
    interview: 'Work out what to ask',
    research: 'Research',
    brief: 'Write the brief',
    review: 'Review it',
    verify: 'Try every requirement',
    release: 'Release it',
    consent: 'See what it touches',
    promises: 'Write the requirements and their tests',
    strength: 'Try the tests on injected bugs',
    lessons: 'Keep what was learned',
    deliver: 'Deliver it',
    survey: 'Read the code',
    prove: 'Try what the code should do',
    import: 'Copy the repository',
  }
  return (known[a] ?? words(a)) + again
}
const none = (t: string) => <p className="muted">{t}</p>
const later = async (fn: () => Promise<unknown>) => {
  await fn()
  await refresh()
}

function Logs({ view }: { view: ProjectView }) {
  const [tick, setTick] = useState(0)
  const [follow, setFollow] = useState(true)
  const box = useRef<HTMLPreElement>(null)
  const running = !!view.liveUrl
  const { data, error, reload } = useLoad<{ text: string }>(running ? `/projects/${view.project.id}/logs` : null, tick)
  useEffect(() => {
    if (!running || !follow) return
    const t = setInterval(() => setTick((n) => n + 1), 3000)
    return () => clearInterval(t)
  }, [running, follow])
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [data, follow])
  if (!running) return none('The product is not running, so there are no live logs.')
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
        Follow new lines
      </label>
      {error && <Problem error={error} retry={reload} />}
      <pre className="logs" ref={box} tabIndex={0}>
        {data ? data.text || 'The product has not written anything yet.' : 'Loading logs'}
      </pre>
    </>
  )
}

/** Everyone who worked on it, each under the agent that asked for them. */
function Workers({ project, all, of, session }: { project: string; all: AgentSession[]; of: string | null; session: string | null }) {
  const here = all
    .filter((s) => (s.parent && all.some((x) => x.id === s.parent) ? s.parent : null) === of)
    .sort((a, b) => a.started - b.started)
  return here.length ? (
    <ul className="entries sessions workers">
      {here.map((s) => (
        <Session key={s.id} project={project} s={s} at={s.id === session}>
          <Workers project={project} all={all} of={s.id} session={session} />
        </Session>
      ))}
    </ul>
  ) : null
}

function Runs({ view, events, at, session }: { view: ProjectView; events: FactoryEvent[]; at: string | null; session: string | null }) {
  const { busy, error, act } = useAction()
  const [guidance, setGuidance] = useState<Record<string, string>>({})
  useEffect(() => {
    if (at && !session) document.getElementById(`run-${at}`)?.scrollIntoView({ block: 'start' })
  }, [at, session])
  if (!view.runs.length) return none('Nothing has run yet.')
  // Bookkeeping that went well is nobody's news.
  const runs = view.runs
    .filter((r) => r.status !== 'done' || !['reach', 'names'].includes(r.workflow) || r.id === at)
    .sort((a, b) => b.created - a.created)
  const steps = (run: Run) => {
    const m = new Map<string, { status: string; attempt: number; started: number; ended: number | null; error: string }>()
    for (const e of events) {
      if (e.run !== run.id || !e.type.startsWith('step.')) continue
      const key = String(e.data['key'])
      const status = e.type.slice(5)
      const prev = m.get(key)
      m.set(key, {
        status: status === 'started' ? 'running' : status,
        attempt: Number(e.data['attempt'] ?? 1),
        started: status === 'started' ? e.ts : prev ? prev.started : 0,
        ended: status === 'started' ? null : e.ts,
        error: String(e.data['error'] ?? ''),
      })
    }
    return [...m].filter(([, x]) => x.status !== 'done' || !x.ended || x.ended - x.started >= 1000)
  }
  return (
    <>
      <ActionError error={error} />
      <ul className="entries tasks">
        {runs.map((r) => {
          const s = steps(r)
          const active = r.status === 'running' || r.status === 'queued' || r.status === 'waiting' || r.status === 'parked'
          return (
            <li key={r.id} id={`run-${r.id}`}>
              <details open={active || r.status === 'failed' || r.id === at}>
                <summary>
                  <h3>{workName(r)}</h3>
                  <span className={r.status === 'done' ? 'muted' : `status status-${r.status}`}>
                    {r.status === 'done' ? duration(r.created, r.updated) : words(r.status)}
                  </span>
                </summary>
                <p className="muted">
                  Started {when(r.created)}
                  {r.wakeAt ? `. Resumes ${when(r.wakeAt)}` : ''}
                  {r.waitingFor ? '. It waits for you, in the Inbox' : ''}
                </p>
                {r.error && <pre tabIndex={0}>{r.error}</pre>}
                {s.length > 0 && (
                  <ul className="steps">
                    {s.map(([key, st]) => (
                      <li key={key}>
                        <span>{typographic(stepName(key, view))}</span>
                        {st.status === 'done' ? <span /> : <span className={`status status-${st.status}`}>{words(st.status)}</span>}
                        <span className="muted">
                          {st.started ? duration(st.started, st.ended) : ''}
                          {st.attempt > 1 ? `, attempt ${st.attempt}` : ''}
                        </span>
                        {st.status === 'failed' && <p>{st.error}</p>}
                      </li>
                    ))}
                  </ul>
                )}
                <PutRight
                  caught={
                    typeof r.input['change'] === 'string'
                      ? view.tasks.filter((t) => t.id.startsWith(`${r.input['change']}.`)).flatMap((t) => t.data.caught ?? [])
                      : []
                  }
                  done={r.status === 'done'}
                />
                <Workers project={view.project.id} all={view.sessions.filter((x) => x.run === r.id)} of={null} session={session} />
                {r.status === 'failed' && (
                  <div className="row">
                    <input
                      aria-label="Guidance for the retry"
                      placeholder="Guidance for the retry (optional)"
                      value={guidance[r.id] ?? ''}
                      onChange={(e) => setGuidance({ ...guidance, [r.id]: e.target.value })}
                    />
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act(() => later(() => post(`/runs/${r.id}/retry`, guidance[r.id] ? { guidance: guidance[r.id] } : {})))
                      }
                    >
                      Retry run
                    </button>
                  </div>
                )}
                {active && (
                  <Confirm
                    confirm="Confirm cancel"
                    disabled={busy}
                    onConfirm={() => void act(() => later(() => post(`/runs/${r.id}/cancel`)))}
                  >
                    Cancel run
                  </Confirm>
                )}
              </details>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function Session({ project, s, at, children }: { project: string; s: AgentSession; at?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(!!at),
    me = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (at) {
      setOpen(true)
      me.current?.scrollIntoView({ block: 'center' })
    }
  }, [at])
  const [tick, setTick] = useState(0)
  const { data, error } = useLoad<{ lines: { ts: number; text: string }[] }>(
    open ? `/projects/${project}/sessions/${s.id}` : null,
    `${tick}:${s.status}`,
  )
  useEffect(() => {
    if (!open || s.status !== 'running') return
    const t = setInterval(() => setTick((n) => n + 1), 3000)
    return () => clearInterval(t)
  }, [open, s.status])
  return (
    <li ref={me} className={at ? 'at' : undefined}>
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span>
            <strong>
              <Trade role={s.role} />
            </strong>
            {s.status !== 'done' && <span className={`status status-${s.status}`}>{words(s.status)}</span>}
          </span>
          <span className="muted">{modelName(s.model)}</span>
          <span className="muted">{when(s.started)}</span>
          <span className="muted">{duration(s.started, s.ended)}</span>
          <span>
            {unpriced(s) ? <span className="muted">Unknown</span> : s.costUsd > 0 && s.costUsd < 0.005 ? 'Under 1¢' : money(s.costUsd)}
          </span>
        </summary>
        {/^\s*[{[]/.test(s.summary) ? answered(s.summary).map((t) => <p key={t}>{t}</p>) : <Prose text={s.summary} />}
        <p className="muted">
          {unpriced(s)
            ? 'It was stopped before it could report what it used.'
            : `${count(s.inputTokens)} tokens in, ${count(s.outputTokens)} out`}
        </p>
        {error && <p className="action-error">{error}</p>}
        {data &&
          (data.lines.length ? (
            <pre className="logs" tabIndex={0}>
              {data.lines.map((l) => `${clock(l.ts)}  ${l.text}`).join('\n')}
            </pre>
          ) : (
            none(s.status === 'running' ? 'It is thinking.' : 'No activity was recorded.')
          ))}
        {s.status === 'running' && <Tell project={project} s={s} />}
      </details>
      {children}
    </li>
  )
}

/** Where sections went that used to stand alone. */
const MOVED: Record<string, string> = {
  server: 'settings',
  outside: 'settings',
  orders: 'settings',
  releases: 'gates',
  incidents: 'issues',
  agents: 'runs',
  cost: 'gates',
}
const Incidents = ({ view }: { view: ProjectView }) => (
  <ul className="entries">
    {view.incidents.map((i) => (
      <li key={i.id}>
        <div className="task-head">
          <h3>{i.title}</h3>
          <span className={`status status-${i.status}`}>{words(i.status)}</span>
        </div>
        <p className="muted">{when(i.created)}</p>
        {typeof i.data['action'] === 'string' && <p>The product was {i.data['action']}.</p>}
        {typeof i.data['log'] === 'string' && (
          <details>
            <summary>Show the log</summary>
            <pre tabIndex={0}>{i.data['log']}</pre>
          </details>
        )}
      </li>
    ))}
  </ul>
)

export default function Operate({ view, route }: { view: ProjectView; route: Route }) {
  const { events } = useStore()
  const id = view.project.id
  const rank = { critical: 0, high: 1, medium: 2, low: 3 }
  const issues = [...view.issues].sort(
    (a, b) => Number(a.status !== 'open') - Number(b.status !== 'open') || rank[a.data.severity] - rank[b.data.severity],
  )
  const open = issues.filter((i) => i.status === 'open').length

  const sections: Section[] = [
    {
      id: 'gates',
      title: 'Overview',
      heading: view.gates.length ? readiness(view) : undefined,
      body: view.gates.length ? <Overview view={view} issues={open} /> : none('Nothing has been checked yet.'),
    },
    {
      id: 'issues',
      title: 'Issues',
      heading: open ? `${plural(open, 'finding')} still open` : issues.length ? 'No finding is still open' : undefined,
      about: issues.length ? 'What reviewers found while it was made. Press one to read what is wrong and where.' : undefined,
      note: open ? `${open} open` : '',
      body:
        issues.length || view.incidents.length ? (
          <>
            {view.incidents.length > 0 && (
              <>
                <h3>When it was live</h3>
                <Incidents view={view} />
                <h3>Found by reviewers</h3>
              </>
            )}
            <ul className="entries tasks">
              {issues.map((i) => (
                <li key={i.id}>
                  <details>
                    <summary>
                      <h3>{coded(i.title)}</h3>
                      <span className={i.status === 'open' ? `status status-sev-${i.data.severity}` : 'muted'}>
                        {i.status === 'open' ? words(i.data.severity) : words(i.status)}
                      </span>
                    </summary>
                    {typographic(i.data.detail)
                      .split(/\n+|\s+(?=(?:Fix|Cause|Suggested fix|Impact|Effect|Wrong result|Input|Example):\s)/)
                      .map((part, n) => (
                        <p key={n}>{coded(part)}</p>
                      ))}
                    <p className="muted">
                      Found by {words(i.data.source).toLowerCase()}
                      {i.data.file ? (
                        <>
                          {' '}
                          in <code>{i.data.file}</code>
                        </>
                      ) : null}
                    </p>
                  </details>
                </li>
              ))}
            </ul>
          </>
        ) : (
          none('No issues have been raised, and nothing has gone wrong while it was live.')
        ),
    },
    ...(view.liveUrl ? [{ id: 'logs', title: 'Live logs', body: <Logs view={view} /> }] : []),
    {
      id: 'runs',
      title: 'Work done',
      about: 'Everything agents did for this product, the newest first. Press one for its steps and what they cost.',
      body: <Runs view={view} events={events} at={route.run} session={route.session} />,
    },
    { id: 'settings', apart: true, title: 'Settings', body: <Settings view={view} /> },
  ]
  return <Sections name={`${id}/operate`} sections={sections} to={route.run ? 'runs' : route.at && (MOVED[route.at] ?? route.at)} />
}
