import { useState } from 'react'
import type { CSSProperties } from 'react'
import type { Ask, ChangeReport, FlowLine, FlowRow, ProjectView } from '../../../src/kernel/types.ts'
import { href } from '../router.ts'
import { ROLE, duration, money, plural } from '../format.ts'
import { Icon, useLoad } from '../ui.tsx'
import { usePictures } from '../pictures.tsx'
import { WORK } from '../trades.ts'
import { Answers } from './Decide.tsx'

/** What waits for the owner, decided where it is read. */
export function Asked({ project, ask, settle }: { project: string; ask: Ask; settle: (c: string | null, t: string) => Promise<void> }) {
  return (
    <div className="merge-in">
      <h2>{ask.title}</h2>
      {ask.why && <p>{ask.why}</p>}
      {ask.points.length > 0 && (
        <ul className="merge-points">
          {ask.points.slice(0, 5).map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {(ask.choices.length > 0 || ask.own) && <Answers ask={ask} settle={settle} />}
      {ask.change && (
        <a className="button" href={href(project, 'changes', { at: ask.change })}>
          Read the whole change
        </a>
      )}
    </div>
  )
}

/** The same place before and after. The new one is drawn over the old one, and follows the pointer. */
function Wipe({ project, before, after, title }: { project: string; before: string; after: string; title: string }) {
  const have = usePictures(project, [before, after]),
    a = have.get(before),
    b = have.get(after),
    [cut, setCut] = useState<number | null>(null)
  return (
    <figure
      className={`wipe${a && b ? ' ready' : ''}${cut === null ? '' : ' by-hand'}`}
      style={cut === null ? undefined : ({ '--cut': `${cut}%` } as CSSProperties)}
      onPointerMove={(e) => {
        const o = e.currentTarget.getBoundingClientRect()
        setCut(Math.round(((e.clientX - o.left) / o.width) * 100))
      }}
      onPointerLeave={() => setCut(null)}
    >
      {a && <img src={a} alt={`Before: ${title}`} />}
      {b && <img className="new" src={b} alt={`With this change: ${title}`} />}
      <i aria-hidden="true" />
      <figcaption aria-hidden="true">
        <span>Before</span>
        <span>After</span>
      </figcaption>
    </figure>
  )
}

/** One piece of work: what it changed, who did how much of it, and how it stands. */
export function Work({
  view,
  line,
  rows,
  reached,
  playing,
  replay,
}: {
  view: ProjectView
  line: FlowLine
  rows: FlowRow[]
  reached: number | null
  playing: boolean
  replay: () => void
}) {
  const p = view.project.id,
    change = line.id.startsWith('change-'),
    { data: r } = useLoad<ChangeReport>(change ? `/projects/${p}/changes/${line.id}` : null, line.state),
    told = reached === null ? rows : rows.slice(0, reached + 1),
    last = told.at(-1),
    backs = told.filter((x) => x.kind === 'back').length,
    version = rows.findLast((x) => x.kind === 'released')?.what.match(/\d+/)?.[0],
    state =
      reached !== null
        ? last!.what
        : line.now
          ? line.now.says
          : line.state === 'waiting'
            ? 'Waiting for you'
            : line.state === 'stopped'
              ? 'Stopped before it was merged'
              : version
                ? `Merged as version ${version}`
                : line.state === 'done'
                  ? 'In the product'
                  : 'Being worked on',
    fresh = r?.promises.filter((x) => x.fresh) ?? [],
    met = (r?.promises.filter((x) => x.state === 'proven').length ?? 0) + (r?.kept ?? 0),
    of = (r?.promises.length ?? 0) + (r?.kept ?? 0),
    files = [...(r?.risk?.reading ?? [])].sort((a, b) => b.added + b.removed - a.added - a.removed),
    most = Math.max(1, ...files.map((x) => x.added + x.removed)),
    spent = (r?.agents ?? []).filter((a) => a.costUsd > 0).sort((a, b) => b.costUsd - a.costUsd),
    whole = spent.reduce((s, a) => s + a.costUsd, 0) || 1,
    pair = r?.pairs.find((x) => x.before !== x.after)
  return (
    <div className="merge-in">
      <header>
        <h2>{line.title}</h2>
        <p className={`merge-state is-${line.state}`} aria-live={playing ? 'off' : 'polite'}>
          {state}
        </p>
      </header>
      {pair && <Wipe project={p} before={pair.before} after={pair.after} title={pair.title} />}
      <dl>
        <div>
          <dt>{line.to === null ? 'So far' : 'Took'}</dt>
          <dd>{duration(line.from, reached !== null ? last!.at : line.to)}</dd>
        </div>
        <div>
          <dt>Sent back</dt>
          <dd>{backs ? plural(backs, 'time') : 'Never'}</dd>
        </div>
        {of > 0 && (
          <div>
            <dt>Requirements met</dt>
            <dd>
              {met} of {of}
            </dd>
          </div>
        )}
        {fresh.length > 0 && (
          <div>
            <dt>New ones</dt>
            <dd>{fresh.length}</dd>
          </div>
        )}
      </dl>
      {files.length > 0 && (
        <ul className="merge-files" aria-label="Files it changed">
          {files.slice(0, 5).map((x) => (
            <li key={x.file}>
              <a href={href(p, 'changes', { at: line.id })} title={x.file}>
                {x.file.split('/').slice(-2).join('/')}
              </a>
              <i aria-hidden="true" style={{ '--size': (x.added + x.removed) / most } as CSSProperties}>
                <b style={{ flexGrow: x.added }} />
                <b style={{ flexGrow: x.removed }} />
              </i>
              <span>+{x.added}</span>
              <span>−{x.removed}</span>
            </li>
          ))}
          {files.length > 5 && <li className="muted">{plural(files.length - 5, 'more file')}</li>}
        </ul>
      )}
      {spent.length > 1 && (
        <div className="merge-spent">
          <p>
            <span>{line.to === null ? 'Who did it so far' : 'Who did it'}</span>
            <span>{money(r!.costUsd)}</span>
          </p>
          <div className="spent-bar" role="img" aria-label={spent.map((a) => `${ROLE[a.role]} ${money(a.costUsd)}`).join(', ')}>
            {spent.map((a) => (
              <i key={a.role + a.model} className={`w-${WORK[a.role]}`} style={{ flexGrow: a.costUsd / whole }} />
            ))}
          </div>
          <ul>
            {spent.slice(0, 4).map((a) => (
              <li key={a.role + a.model} className={`w-${WORK[a.role]}`}>
                <i aria-hidden="true" />
                {ROLE[a.role]}
                <span>{money(a.costUsd)}</span>
              </li>
            ))}
            {line.now && !spent.some((a) => a.role === line.now!.role) && (
              <li className={`w-${WORK[line.now.role]}`}>
                <i aria-hidden="true" />
                {ROLE[line.now.role]}
                <span>At it now</span>
              </li>
            )}
          </ul>
        </div>
      )}
      <footer>
        {rows.length > 1 && line.to !== null && (
          <button className="primary" onClick={replay}>
            <Icon name={playing ? 'pause' : 'play'} />
            {playing ? 'Stop' : 'Watch it being made'}
          </button>
        )}
        <a className="button" href={change ? href(p, 'changes', { at: line.id }) : href(p, 'promises')}>
          {change ? 'Read the change' : 'See what it has to do'}
        </a>
      </footer>
    </div>
  )
}
