import type { CSSProperties } from 'react'
import type { AgentSession, Gate, ProjectView, VersionPast } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { refresh } from '../store.ts'
import { href } from '../router.ts'
import { ROLE, money, plural, short, when } from '../format.ts'
import { ActionError, Confirm, Icon, Mark, useAction, useLoad } from '../ui.tsx'
import { typographic } from '../sentences.ts'
import { GATE, doubts, unsaid } from '../standing.tsx'

/** The rows, as what is true once they are ticked. */
const TICK: Record<Gate['id'], string> = {
  correctness: 'Does what it has to',
  build: 'Builds from nothing',
  review: 'Read by a reviewer',
  security: 'Safe',
  accessibility: 'No access barriers found',
  operability: 'Starts and stops cleanly',
  design: 'Looks as designed',
  strength: 'Tests catch bugs',
}
const GATE_STATE = { pass: 'Passed', fail: 'Failed', 'not-evaluated': 'Not checked yet' } as const
/** What needs a look stands first. */
const ORDER = { fail: 0, 'not-evaluated': 1, pass: 2 } as const
/** One sentence on whether this could be released now, and if not, what is in the way. */
export function readiness(view: ProjectView): string {
  const n = view.map.counts,
    left = n.unproven + n.stale,
    must = view.gates.filter((g) => g.mandatory),
    of = (s: Gate['state']) => must.filter((g) => g.state === s && g.id !== 'correctness').map((g) => GATE[g.id].toLowerCase())
  const out = view.releases.find((r) => r.status === 'live'),
    busy = view.runs.some((r) => r.status === 'running')
  const missing = n.refuted
    ? `${plural(n.refuted, 'requirement')} broken`
    : left
      ? `${plural(left, 'requirement')} left to prove`
      : of('fail').length
        ? `${of('fail').join(' and ')} failed`
        : of('not-evaluated').length
          ? `${of('not-evaluated').join(' and ')} still to check`
          : ''
  // Work that stopped is said before what still holds.
  const halted = view.attention.some((a) => a.kind === 'failed')
  if (halted && !missing)
    return out ? `Work on it stopped. Version ${out.data.version} is as it was, with every requirement met` : 'Work on it stopped'
  // What is live stays what it was. What is missing concerns the version that comes next.
  if (missing) return out ? `Version ${out.data.version} is released. The next has ${missing}` : `Not ready: ${missing}`
  const weak = view.gates.some((g) => g.id === 'strength' && g.state === 'fail'),
    blind = weak ? 'Every requirement is met, but its tests miss some bugs' : ''
  const doubt = doubts(view),
    but = doubt && `, but ${doubt}`
  if (out && !busy && !view.liveUrl && !view.command)
    return `Version ${out.data.version} is not running. Every requirement was met when it was last tried${but}`
  return out && !busy
    ? blind
      ? `Released. ${blind}`
      : `Version ${out.data.version} is live. Every requirement is met${but}`
    : blind || `Ready to release${but}`
}
/** Text that a reviewer wrote with marks for lists and emphasis, as its first sentences. */
const gist = (t: string) => {
  const s = t
    .split(/\n\s*\n|\n(?=[-*#])|\s-\s(?=\*\*)/)[0]!
    .replace(/[*_`#]+/g, '')
    .trim()
  return s.length <= 170 ? s : (/^.{40,170}?[.!?](?=\s)/.exec(s)?.[0] ?? `${s.slice(0, 160).replace(/\s\S*$/, '')}…`)
}
/** The finding in one short sentence. What a reviewer wrote in full is with the sessions. */
function gateSays(g: Gate, drawn = true, waits = 0, live = 0): string {
  if (g.id === 'design' && g.state === 'pass')
    return drawn
      ? 'Looks and behaves like the approved design, on a desktop and on a phone'
      : 'Every page was looked at on a desktop and on a phone, full, empty and wrong'
  if (g.id === 'strength')
    return g.detail
      .split('. ')[0]!
      .replace(/ planted faults that break something specified are caught/, ' bugs injected into the product were noticed by its tests')
      .replace(/\b(\d+) (?:claim|promise)(?:\(s\)|s)?(?= added)/, (_, n: string) => plural(Number(n), 'requirement'))
      .replace(/\bclaim(s?)\b/g, 'requirement$1')
  if (g.id === 'correctness' && waits && live)
    return `All ${live} requirements of it were tried and met. ${waits} more ${waits === 1 ? 'waits' : 'wait'} for your yes with a change`
  if (g.id === 'correctness')
    return g.detail.replace(/^(\d+) of (\d+) promises proven$/, (_, a: string, b: string) =>
      a === b ? `All ${a} requirements were tried and met` : `${a} of ${b} requirements were tried and met`,
    )
  if (g.id === 'build' && g.state === 'pass')
    return gist(g.detail).replace(
      /^Built from a clean checkout; the product's own tests pass/,
      'Made from the code alone, and its own tests pass',
    )
  if (g.id === 'security' && g.state === 'pass')
    return gist(g.detail)
      .replace(/^Secret scan clean/, 'No password or key in the code')
      .replace('no third-party packages to audit', 'no packages by others')
      .replace(/no known vulnerabilities in dependencies/, 'no known weakness in what it uses')
      .replace('the change was read for security with the rest of it', 'the last change was read for security')
  if (g.id === 'operability')
    return g.detail.replace(
      /^Ready in ([\d.]+) ms, stops cleanly, restarts, health answers in ([\d.]+) ms$/,
      (_, a: string) => `Ready ${(Number(a) / 1000).toFixed(1)} seconds after its start, and comes back after a restart`,
    )
  return gist(g.detail).replace(/\b0 known vulnerabilities/, 'no known vulnerabilities')
}
/** It passes, but there is something in it that an owner would want to know. */
const noted = (g: Gate) => g.state === 'pass' && /\b[1-9]\d* known vulnerabilit/.test(g.detail)
/** The specification says nothing about it, so no check could be expected to notice. */

/** A session that was cut off never reports its total. Nothing is not the same as unknown. */
export const unpriced = (s: AgentSession) => s.status !== 'running' && s.costUsd === 0 && s.model.startsWith('claude:')

const span = (s: number) =>
  s < 5400 ? `${Math.max(1, Math.round(s / 60))} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`
/** What became of every version, side by side. */
function Past({ view }: { view: ProjectView }) {
  const project = view.project.id,
    at = view.releases.length,
    { busy, error, act } = useAction()
  const { data } = useLoad<VersionPast[]>(`/projects/${project}/history`, at)
  if (!data || data.length < 2) return null
  const most = Math.max(1, ...data.map((v) => v.promises)),
    counted = data.some((v) => v.caught !== null)
  return (
    <section className="past" aria-labelledby="past-title">
      <h3 id="past-title">Version by version</h3>
      <ActionError error={error} />
      <table>
        <thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">Requirements met at release</th>
            {counted && <th scope="col">Caught before release</th>}
            <th scope="col">Agents worked</th>
            <th scope="col">Cost</th>
            <th scope="col">Since then</th>
            <th scope="col">
              <span className="sr">Go back</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {data.map((v) => (
            <tr key={v.version} className={v.until === null ? 'newest' : undefined}>
              <th scope="row">
                <div>
                  <b>{v.version}</b>
                  <span>
                    {v.what ? typographic(v.what) : 'The first version'}
                    <small>{when(v.at)}</small>
                  </span>
                </div>
              </th>
              <td>
                <span className="kept">
                  <i style={{ width: `${(v.promises / most) * 100}%` }} />
                </span>
                <b>{v.promises}</b>
              </td>
              {counted && <td className="caught">{v.caught === null ? '' : v.caught ? plural(v.caught, 'mistake') : 'Nothing'}</td>}
              <td>{v.seconds ? span(v.seconds) : ''}</td>
              <td>{money(v.costUsd)}</td>
              <td>
                {v.tries ? (
                  <>
                    {plural(v.tries, 'requirement')} tried again,{' '}
                    {v.failed ? `${v.failed} failed` : v.tries === 1 ? 'and still met' : 'all still met'}
                  </>
                ) : (
                  'Not tried again'
                )}
                {v.incidents > 0 && <small>{plural(v.incidents, 'incident')}</small>}
              </td>
              <td>
                {view.releases.some((r) => r.data.version === v.version && r.status === 'previous') && (
                  <Confirm
                    className="quiet"
                    confirm={`Confirm: go back to version ${v.version}`}
                    disabled={busy}
                    onConfirm={() =>
                      void act(async () => {
                        await post(`/projects/${project}/releases/${view.releases.find((r) => r.data.version === v.version)!.id}/rollback`)
                        await refresh()
                      })
                    }
                  >
                    Go back to it
                  </Confirm>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** Whether it can be trusted, where it runs and what it took, on one page. */
export function Overview({ view, issues }: { view: ProjectView; issues: number }) {
  const { busy, error, act } = useAction(),
    id = view.project.id
  const live = view.releases.find((r) => r.status === 'live'),
    target = view.project.settings.target,
    strength = view.gates.find((g) => g.id === 'strength'),
    waits = view.map.capabilities.reduce((n, c) => n + c.claims.filter((x) => x.waits).length, 0)
  const roles = [...view.usage.byRole].filter((r) => r.costUsd >= 0.005).sort((a, b) => b.costUsd - a.costUsd),
    most = roles[0]?.costUsd ?? 1,
    lost = view.sessions.filter(unpriced).length
  const [, caught = 0, planted = 0] = (/(\d+) of (\d+)/.exec(strength?.detail ?? '') ?? []).map(Number),
    weak = strength?.missed?.filter((m) => !unsaid(m)) ?? [],
    open = strength?.missed?.filter(unsaid) ?? []
  return (
    <>
      {issues > 0 && !/^Not ready|The next has/.test(readiness(view)) && (
        <p className="aside">
          {issues === 1 ? 'One smaller finding is' : `${issues} smaller findings are`} still open.{' '}
          {issues === 1 ? 'It does not hold' : 'None of them holds'} up a release.{' '}
          <a href={href(id, 'operate', { at: 'issues' })}>Read {issues === 1 ? 'it' : 'them'}</a>
        </p>
      )}
      <ActionError error={error} />
      {live && (
        <div className="going">
          <div className="row">
            {view.liveUrl && (
              <a className="key" href={view.liveUrl} target="_blank" rel="noreferrer">
                <Icon name="open" />
                Open it
              </a>
            )}
            {!view.liveUrl && !view.command && (
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await post(`/projects/${id}/releases/${live.id}/rollback`)
                    await refresh()
                  })
                }
              >
                Start version {live.data.version}
              </button>
            )}
            <a className="key" href={href(id, 'operate', { at: 'settings' })}>
              {target?.version ? 'Update your server' : 'Put it on your server'}
            </a>
          </div>
          <p>
            {view.liveUrl || view.command ? 'On this computer' : 'Released, not running,'} since {when(live.created)}
            {target?.version ? `, and version ${target.version} on ${target.host}` : ''}
          </p>
        </div>
      )}
      <h3>What was checked</h3>
      <ul className="gates" aria-label="What was checked">
        {view.gates
          .filter((g) => g !== strength)
          .sort((a, b) => ORDER[a.state] - ORDER[b.state])
          .map((g) => (
            <li key={g.id} className={`gate-${g.state}`} title={g.commit ? `Checked at ${short(g.commit)}` : undefined}>
              <Mark
                state={
                  noted(g) || (g.id === 'correctness' && g.state === 'pass' && view.map.counts.unproven + view.map.counts.stale > 0)
                    ? 'stale'
                    : g.state === 'pass'
                      ? 'proven'
                      : g.state === 'fail'
                        ? 'refuted'
                        : 'unproven'
                }
                label={false}
              />
              <h3>
                {TICK[g.id]}
                <span className="sr">, {GATE_STATE[g.state]}</span>
              </h3>
              <p>
                {gateSays(
                  g,
                  view.hasDesign,
                  waits,
                  view.map.counts.unproven + view.map.counts.stale + view.map.counts.refuted ? 0 : view.map.counts.proven,
                )}
              </p>
              {noted(g) && <small>Not serious enough to hold up a release. It is listed under Issues.</small>}
            </li>
          ))}
      </ul>
      <Past view={view} />
      <div className="overview">
        {roles.length > 0 && (
          <section className="told-of">
            <h3>What it took</h3>
            <p className="figure">{money(view.usage.costUsd)}</p>
            <table className="spent">
              <thead className="sr">
                <tr>
                  <th scope="col">Role</th>
                  <th scope="col">Cost</th>
                  <th scope="col">Sessions</th>
                </tr>
              </thead>
              <tbody>
                {roles.map((r) => (
                  <tr key={r.role}>
                    <th scope="row">{ROLE[r.role]}</th>
                    <td>
                      <i style={{ width: `${Math.max(1.5, (r.costUsd / most) * 100)}%` }} />
                    </td>
                    <td>{money(r.costUsd)}</td>
                    <td>{plural(r.sessions, 'session')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {lost > 0 && <small>{plural(lost, 'session')} stopped before reporting a cost, which is not in the total.</small>}
          </section>
        )}
        {strength && (
          <section className="told-of">
            <h3>Do the tests notice bugs?</h3>
            {planted > 0 && (
              <>
                <p className="figure">
                  {caught} of {planted}
                </p>
                <div
                  className="faults"
                  role="img"
                  aria-label={`${caught} of ${planted} injected bugs were noticed`}
                  style={{ '--across': Math.min(20, Math.max(12, planted)) } as CSSProperties}
                >
                  {Array.from({ length: Math.min(planted, 80) }, (_, i) => (
                    <i key={i} className={`pad ${i < (caught / planted) * Math.min(planted, 80) ? 'some' : 'none'}`} />
                  ))}
                </div>
              </>
            )}
            <p>
              {planted
                ? `bugs injected into a copy were noticed${/checks(,.*)?$/.exec(gateSays(strength))?.[1] ?? ''}. This is for information and does not hold up a release.`
                : gateSays(strength)}
            </p>
            {(
              [
                [
                  weak,
                  (n: number) => `${plural(n, 'bug')} no test noticed`,
                  'Ptah strengthens weak tests and adds requirements where there were none. These are what is left.',
                ],
                [
                  open,
                  (n: number) => `${plural(n, 'more bug')} touched nothing that was required`,
                  'Someone could notice them, but the plan leaves it open. Ask for a change if it matters to you.',
                ],
              ] as const
            ).map(
              ([list, title, why]) =>
                list.length > 0 && (
                  <details key={why}>
                    <summary>{title(list.length)}</summary>
                    <p className="muted">{why}</p>
                    {list.map((m) => (
                      <div key={m.file + m.line}>
                        <a href={href(id, 'code', { file: m.file, line: m.line })}>
                          {m.file}, line {m.line}
                        </a>{' '}
                        <span className="muted">{m.what.split(';')[0]}</span>
                        <pre>{`- ${m.before.trim()}\n+ ${m.after.trim()}`}</pre>
                      </div>
                    ))}
                  </details>
                ),
            )}
            <div className="row">
              <button
                className="key"
                disabled={busy || !view.map.counts.proven}
                title="Injects bugs into a copy of the product and counts how many the tests notice"
                onClick={() =>
                  void act(async () => {
                    await post(`/projects/${id}/strength`)
                    await refresh()
                  })
                }
              >
                {planted ? 'Inject new bugs' : 'Inject bugs into a copy'}
              </button>
            </div>
          </section>
        )}
      </div>
    </>
  )
}
