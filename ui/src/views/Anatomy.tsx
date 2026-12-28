import { Suspense, lazy, useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { Anatomy as Built, ProjectView } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { refresh } from '../store.ts'
import { href } from '../router.ts'
import { called, count, plural } from '../format.ts'
import { typographic } from '../sentences.ts'
import { ActionError, Loading, Mark, Problem, useAction, useLoad } from '../ui.tsx'
import { Guided, inSpace } from './Guide.tsx'
import { Schematic } from '../Schematic.tsx'

const Machine = lazy(() => import('../Machine.tsx'))

const drawn = (it: Built) =>
  it.parts.map((p) => ({ name: typographic(p.name), does: p.does && typographic(p.does), files: p.sizes, layer: p.layer }))
/** Behind a promise that is being tried: the way it takes through the product. To be looked at and not touched. */
export function Way({ project, claim }: { project: string; claim: string }) {
  const { data } = useLoad<Built>(`/projects/${project}/anatomy`)
  return data && data.ways[claim]?.length && data.parts.length > 2 ? <Ways it={data} claim={claim} /> : null
}
function Ways({ it, claim }: { it: Built; claim: string }) {
  const parts = useMemo(() => drawn(it), [it])
  return <Schematic small parts={parts} ties={it.ties} lit={new Set(it.ways[claim]!.map(([n]) => n))} />
}

/** The product as it is built: what things come in through at the top, what everything rests on at the bottom. A promise lights the parts it runs through. */
export default function Anatomy({ view }: { view: ProjectView }) {
  const { data, error, reload } = useLoad<Built>(`/projects/${view.project.id}/anatomy`, view.releases.length)
  if (error) return <Problem error={error} retry={reload} />
  if (!data) return <Loading label="Reading the code" />
  return <Both view={view} it={data} />
}
/** Explained first; the files themselves for whoever wants to see them. */
function Both({ view, it }: { view: ProjectView; it: Built }) {
  const [files, setFiles] = useState(false)
  if (!it.guide)
    return (
      <>
        <p className="section-about">
          Drawn from its code. Things come in at the top, and everything rests on what is below. Each tower is a file, as high as it is
          long. Press a part to see what it does.
        </p>
        <Drawing view={view} it={it} />
        <Follow view={view} />
      </>
    )
  return (
    <>
      <div className="segmented built-as" role="group" aria-label="What to show">
        <button aria-pressed={!files} onClick={() => setFiles(false)}>
          Parts
        </button>
        <button aria-pressed={files} onClick={() => setFiles(true)}>
          Files
        </button>
      </div>
      {files ? <Drawing view={view} it={it} /> : <Guided project={view.project.id} guide={it.guide} />}
    </>
  )
}
/** A product from before Ptah followed actions, or brought in from elsewhere, has nothing to play yet. */
function Follow({ view }: { view: ProjectView }) {
  const { busy, error, act } = useAction(),
    going = view.runs.some((r) => r.workflow === 'reach' && ['queued', 'running'].includes(r.status))
  if (!view.map.counts.proven) return null
  return (
    <div className="follow-first">
      <p>
        {going
          ? 'Every requirement is being tried once more, to see which parts an action goes through. This takes some minutes.'
          : 'See what happens when somebody uses it: a real action is followed from part to part. It takes some minutes and about $0.20 of model use.'}
      </p>
      <button
        className="primary"
        disabled={busy || going}
        onClick={() =>
          void act(async () => {
            await post(`/projects/${view.project.id}/trace`)
            await refresh()
          })
        }
      >
        {going ? 'Following' : 'Follow the actions'}
      </button>
      <ActionError error={error} />
    </div>
  )
}
function Drawing({ view, it }: { view: ProjectView; it: Built }) {
  const claims = useMemo(() => view.map.capabilities.flatMap((c) => c.claims).filter((c) => it.ways[c.id]?.length), [view, it])
  const [claim, choose] = useState<string | null>(() =>
      claims.reduce<string | null>(
        (best, c) => (it.ways[c.id]!.length > (best ? it.ways[best]!.length : 0) && it.ways[c.id]!.length < it.parts.length ? c.id : best),
        null,
      ),
    ),
    [held, hold] = useState<number | null>(null)
  const part = held,
    now = claims.find((c) => c.id === claim),
    parts = useMemo(() => drawn(it), [it])
  const way = useMemo(() => new Map(claim ? it.ways[claim] : []), [it, claim]),
    through = useMemo(() => it.parts.map((_, n) => claims.filter((c) => it.ways[c.id]!.some(([m]) => m === n))), [it, claims])
  const [space, setSpace] = useState(inSpace),
    lit = useMemo(() => (claim ? new Set(way.keys()) : null), [claim, way]),
    press = (n: number) => hold(held === n ? null : n)
  const step = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!by) return
    e.preventDefault()
    const next =
      claims[
        (Math.max(
          0,
          claims.findIndex((c) => c.id === claim),
        ) +
          (claim ? by : 0) +
          claims.length) %
          claims.length
      ]!
    choose(next.id)
    hold(null)
    document.getElementById(`way-${next.id}`)?.focus()
  }
  if (!it.parts.length) return <p className="muted">There is no code yet. The picture is drawn from it.</p>
  const p = part === null ? null : it.parts[part]!,
    uses = p ? it.ties.filter(([a]) => a === part).length : 0,
    used = p ? it.ties.filter(([, b]) => b === part).length : 0
  return (
    <div className={claims.length ? 'anatomy' : 'anatomy alone'}>
      <div className="drawn">
        {space ? (
          <div className="works">
            <Suspense fallback={<div className="machine" />}>
              <Machine
                parts={parts}
                ties={it.ties}
                route={claim ? NOWHERE : it.ties}
                gone={-1}
                lit={lit}
                open={part}
                press={press}
                screen={false}
                fail={() => setSpace(false)}
              />
            </Suspense>
          </div>
        ) : (
          <Schematic parts={parts} ties={it.ties} lit={lit} open={part} press={press} />
        )}
      </div>
      <div className="says" aria-live="polite">
        {p ? (
          <>
            <h3>{typographic(p.name)}</h3>
            {p.does && <p>{typographic(p.does)}.</p>}
            <p className="muted">
              {count(p.lines)} lines{p.files > 1 ? ` in ${plural(p.files, 'file')}` : ''}, used by{' '}
              {used ? plural(used, 'part') : 'no other part'}, uses {uses || 'none'}.{' '}
              {it.followed !== null &&
                (through[part!]!.length
                  ? `${through[part!]!.length === claims.length ? 'Every requirement runs' : `${plural(through[part!]!.length, 'requirement')} ${through[part!]!.length === 1 ? 'runs' : 'run'}`} through it.`
                  : it.every.includes(part!)
                    ? 'It runs while the product starts.'
                    : 'No requirement runs through it.')}
            </p>
            {held === part && through[part!]!.length > 0 && through[part!]!.length < claims.length && (
              <ul className="claims">
                {through[part!]!.slice(0, 6).map((c) => (
                  <li key={c.id}>
                    <button
                      className="quiet"
                      onClick={() => {
                        choose(c.id)
                        hold(null)
                      }}
                    >
                      <Mark state={c.state} label={false} />
                      <span>{typographic(called(c as any))}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : now ? (
          <>
            <h3>{typographic(now.title)}</h3>
            <p className="muted">
              Runs through {plural(way.size, 'part')}, and {count([...way.values()].reduce((a, b) => a + b, 0))} lines of its own.
            </p>
            <p>
              <a className="link" href={href(view.project.id, 'promises', { claim: now.id })}>
                Watch it being tried
              </a>
            </p>
          </>
        ) : (
          <p className="muted">
            {it.followed === null ? (
              'Once the requirements have been followed through it, each one can light its way here.'
            ) : (
              <>
                Drawn from the code: things come in at the top, and everything rests on what is below. Each tower is a file, as high as it
                is long. Choose a requirement to see its way.
                {!it.followed && ' The product has changed since the requirements were followed.'}
              </>
            )}
            {it.left > 0 && ` ${plural(it.left, 'small part')} ${it.left === 1 ? 'is' : 'are'} not shown.`}
          </p>
        )}
      </div>
      {claims.length > 0 && (
        <div className="ways" role="listbox" aria-label="Requirements" onKeyDown={step}>
          {claims.map((c, n) => (
            <button
              key={c.id}
              id={`way-${c.id}`}
              role="option"
              className="quiet"
              aria-selected={c.id === claim}
              tabIndex={c.id === claim || (!claim && !n) ? 0 : -1}
              onClick={() => {
                choose(c.id === claim ? null : c.id)
                hold(null)
              }}
            >
              <Mark state={c.state} label={false} />
              <span>{typographic(called(c as any))}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
/** In which order it came to the parts is not on record, so no line is drawn that would say so. */
const NOWHERE: [number, number][] = []
