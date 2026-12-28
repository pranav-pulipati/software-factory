import { useEffect, useRef, useState } from 'react'
import type { ProjectView, ReelStep } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { refresh } from '../store.ts'
import { go, href, watched } from '../router.ts'
import { STATE_WORD, called, plural } from '../format.ts'
import { ActionError, Empty, Mark, useAction } from '../ui.tsx'
import { proofWords } from '../Proof.tsx'
import { usePictures } from '../pictures.tsx'
import { deciding, heard, opening, tidy, useTall } from '../reel.tsx'
import { Way, designed } from './AtWork.tsx'
import { Player } from './Player.tsx'

type Claim = ProjectView['map']['capabilities'][number]['claims'][number]

/** The picture, brought close to what the promise was judged by, with a mark on the very spot. */
function Seen({ project, step }: { project: string; step: ReelStep }) {
  const src = usePictures(project, [step.frame!]).get(step.frame!)
  const tall = useTall(src)
  const [x = 0, y = 0, w = 1, h = 1] = step.box ?? [],
    z = step.box ? Math.max(1, Math.min(1.75, 0.7 / w, 0.56 / h)) : 1
  const shift = (from: number, size: number) => Math.max(1 - z, Math.min(0, 0.5 - z * (from + size / 2))) * 100
  // A phone stands in the tile as a phone, moved up as far as it takes to see the spot.
  if (src && tall) {
    const high = 0.46 * tall,
      up = step.box ? Math.min(0, Math.max(0.56 - high, 0.34 - (y + h / 2) * high)) / high : 0
    return (
      <span className="seen tall" style={{ transform: `translateY(${up * 100}%)`, aspectRatio: 1 / tall }}>
        <img src={src} alt="" />
        {step.box && w * h < 0.45 && <i style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }} />}
      </span>
    )
  }
  return src ? (
    <span className="seen" style={{ transform: z > 1 ? `translate(${shift(x, w)}%, ${shift(y, h)}%) scale(${z})` : undefined }}>
      <img src={src} alt="" />
      {step.box && w * h < 0.45 && <i style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }} />}
    </span>
  ) : null
}
/** Where a promise was decided, and whether that can be seen in a picture. */
function moment(claim: Claim) {
  const steps = (claim.evidence?.data['reel'] ?? []) as ReelStep[],
    at = deciding(steps, claim.title),
    told = at >= 0 && heard(steps, at)
  return {
    steps,
    at,
    told,
    shown: steps[at]?.frame
      ? steps[at]
      : (steps.slice(0, at < 0 ? undefined : at + 1).findLast((s) => s.frame) ?? steps.findLast((s) => s.frame)),
  }
}
const pictured = (c: Claim) => {
  const m = moment(c)
  return !m.told && !!m.shown
}
/** A promise that was decided by an answer and not by a page: what it is called, and what was found. */
function Line({ project, claim: c }: { project: string; claim: Claim }) {
  const { steps, at } = moment(c),
    found = opening(tidy(steps[at]?.what ?? '')),
    held = steps.filter((x) => x.kind === 'hold' && !x.failed).length
  return (
    <li>
      <a className={`claim is-${c.state}`} title={c.title} href={href(project, 'promises', { claim: c.id })}>
        <Mark state={c.state} />
        <span>
          {called(c) !== c.title && <strong>{called(c)}</strong>}
          {(called(c) !== c.title && found) || c.title}
        </span>
        <small>{c.waits ? 'Not released yet' : c.state !== 'proven' ? STATE_WORD[c.state] : held ? plural(held, 'test') : ''}</small>
      </a>
    </li>
  )
}
/** A promise as the moment that decided it. */
function Moment({ project, claim }: { project: string; claim: Claim }) {
  const box = useRef<HTMLAnchorElement>(null),
    [near, setNear] = useState(false)
  // The pictures of a large product are fetched as they come into sight.
  useEffect(() => {
    const o = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setNear(true)
          o.disconnect()
        }
      },
      { rootMargin: '400px' },
    )
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])
  const { shown } = moment(claim)
  return (
    <li>
      <a
        ref={box}
        title={claim.title}
        className={`moment is-${claim.state}${claim.id === watched ? ' grows' : ''}`}
        data-claim={claim.id}
        href={href(project, 'promises', { claim: claim.id })}
      >
        <span className="moment-view">{near && <Seen project={project} step={shown!} />}</span>
        <span className="moment-says">
          <Mark state={claim.state} />
          <span>
            {called(claim)}
            {claim.state !== 'proven' && <strong> {STATE_WORD[claim.state]}</strong>}
            {claim.waits && <small>Not released yet</small>}
            {claim.ends && <small>Ends with a change that waits for you</small>}
          </span>
        </span>
      </a>
    </li>
  )
}

/** Every promise, as the picture of the moment that decided it. Opening one plays how it was tried. */
export function Promises({ view, claim }: { view: ProjectView; claim: string | null }) {
  const id = view.project.id,
    { busy, error, act } = useAction()
  if (claim && !view.map.capabilities.some((c) => c.claims.some((x) => x.id === claim)))
    return (
      <div className="sheet lost">
        <Empty title="This requirement is no longer listed">
          <p>
            It was taken out or written anew since the link was made. <a href={href(id, 'promises')}>See all requirements</a>
          </p>
        </Empty>
      </div>
    )
  if (claim) return <Player key={claim} view={view} claim={claim} close={() => go(href(id, 'promises'))} />
  if (!view.map.capabilities.length)
    return (
      <div className="sheet making">
        <h2>No requirements yet</h2>
        <p>
          {view.project.paused
            ? 'The project is paused. Resume it to have them written.'
            : 'The plan turns your idea into requirements, each one something the product must do. They appear here, and each is tried on the real product.'}
        </p>
        <Way phase={view.phase} design={designed(view)} />
      </div>
    )
  // What still has to be proven comes first.
  const groups = view.map.capabilities
      .map((cap) => ({ cap, left: cap.claims.filter((c) => c.state !== 'proven').length }))
      .sort((a, b) => Number(!a.left) - Number(!b.left)),
    waiting = view.map.capabilities.flatMap((c) => c.claims.filter((x) => x.waits)),
    n = view.map.counts,
    whole = !n.stale && !n.refuted && !n.unproven
  return (
    <div className={`sheet promises${watched ? ' returns' : ''}`}>
      <header>
        <h2>{whole ? `All ${n.proven} requirements met` : proofWords(n)}</h2>
        <button
          className="key"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              await post(`/projects/${id}/verify`)
              await refresh()
            })
          }
        >
          Check them again
        </button>
      </header>
      <p className="section-about">What it has to do, tried on the running product. Press one to see the test.</p>
      {waiting.length > 0 && (
        <p className="muted">
          {plural(waiting.length, 'more requirement', 'more requirements')} {waiting.length === 1 ? 'comes' : 'come'} with{' '}
          {[...new Map(waiting.map((c) => [c.waits!.change, c.waits!.title]))].map(([at, title], i) => (
            <span key={at}>
              {i > 0 && ' and '}
              <a href={href(id, 'changes', { at })}>{title}</a>
            </span>
          ))}
          , which waits for you.
        </p>
      )}
      <ActionError error={error} />
      {groups.map(({ cap, left }) => {
        const order = [...cap.claims].sort((a, b) => Number(a.state === 'proven') - Number(b.state === 'proven')),
          seen = order.filter(pictured),
          told = order.filter((c) => !pictured(c))
        return (
          <section key={cap.id}>
            <header>
              <h3>{cap.title}</h3>
              {typeof cap.data['summary'] === 'string' && <p>{cap.data['summary']}</p>}
              <small>{left ? `${cap.claims.length - left} of ${cap.claims.length} met` : plural(cap.claims.length, 'requirement')}</small>
            </header>
            <div className="shown">
              {seen.length > 0 && (
                <ul className="moments">
                  {seen.map((c) => (
                    <Moment key={c.id} project={id} claim={c} />
                  ))}
                </ul>
              )}
              {told.length > 0 && (
                <ul className="claims">
                  {told.map((c) => (
                    <Line key={c.id} project={id} claim={c} />
                  ))}
                </ul>
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}
