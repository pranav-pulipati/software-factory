import { useEffect, useMemo, useRef, useState } from 'react'
import type { ClaimTrace, Evidence, ProjectView, ReelStep } from '../../../src/kernel/types.ts'
import { post } from '../api.ts'
import { refresh } from '../store.ts'
import { go, href } from '../router.ts'
import { STATE_MEANING, STATE_WORD, when } from '../format.ts'
import { ActionError, Icon, Loading, Mark, Problem, useAction, useLoad } from '../ui.tsx'
import { Caption, Deed, DID, Exchange, Stage, opening, sawn, still, useReel } from '../reel.tsx'
import type { Part } from '../reel.tsx'
import { Details } from './Trace.tsx'

/** The steps in words. What only prepares, and what repeats, is one line each until it is opened. */
function told(reel: ReelStep[], part: Part[], whole: boolean) {
  const out: { s: ReelStep; i: number; n: number; part?: Part }[] = []
  for (let i = 0; i < reel.length;) {
    const s = reel[i]!
    let n = 1
    if (s.kind === 'end') {
      i++
      continue
    }
    if (part[i] && !whole) {
      while (part[i + n] === part[i]) n++
      if (n > 2) {
        out.push({ s, i, n, part: part[i]! })
        i += n
        continue
      }
      n = 1
    }
    out.push({ s, i, n })
    i++
  }
  return out
}

/** What a test saw, where it is short enough to mean something; several bare values are only counted. */
function Seen({ said }: { said: string }) {
  const n = said.split(', ').length
  return n > 2 ? <small title={said}>Compared {n} values</small> : <small>Saw {said}</small>
}

/** One promise, and the recording of the check that tried it. The owner can play it, stop it anywhere and look closely. */
export function Player({ view, claim, close }: { view: ProjectView; claim: string; close: () => void }) {
  const project = view.project.id
  const { data: loaded, error, reload } = useLoad<ClaimTrace>(`/projects/${project}/claims/${encodeURIComponent(claim)}`, view)
  // What is known already is shown at once, so that a recording opens without a gap. The rest follows.
  const early0 = useMemo((): ClaimTrace | null => {
      for (const c of view.map.capabilities)
        for (const x of c.claims)
          if (x.id === claim)
            return {
              claim: x,
              state: x.state,
              capability: c.title,
              tasks: [],
              files: [],
              checkSource: null,
              evidence: x.evidence ? [{ ...x.evidence, stale: x.state === 'stale' }] : [],
              releases: [],
            }
      return null
    }, [view, claim]),
    data = loaded ?? early0
  const [more, setMore] = useState(false),
    [whole, setWhole] = useState(false),
    head = useRef<HTMLHeadingElement>(null),
    list = useRef<HTMLOListElement>(null)
  const { busy, error: failed, act } = useAction()
  // What is being watched stays, even if the promise is tried again meanwhile. The newer recording is offered.
  const [kept, keep] = useState<Evidence | undefined>(undefined),
    latest = data?.claim.id === claim ? data.evidence[0] : undefined
  useEffect(() => {
    if (latest && kept?.subject !== claim) {
      keep(latest)
      setWhole(false)
    }
  }, [latest?.id, claim])
  const newest = kept?.subject === claim ? kept : latest,
    play = useReel(project, newest),
    { steps: reel, step, at, last, playing, picture, toggle, to } = play
  // Only the list moves. The page stays where the recording is.
  useEffect(() => {
    const l = list.current,
      e = (l?.querySelector('.now') ?? (at ? l?.lastElementChild : null)) as HTMLElement | null | undefined
    if (!l || !e) return
    const a = l.getBoundingClientRect(),
      b = e.getBoundingClientRect()
    l.scrollTo({ top: l.scrollTop + b.top - a.top - (a.height - b.height) / 2, behavior: still() ? 'auto' : 'smooth' })
  }, [at])
  useEffect(() => {
    head.current?.focus({ preventScroll: true })
  }, [data?.claim.id])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        /^(INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY)$/.test(t.tagName) ||
        document.querySelector('dialog[open]')
      )
        return
      if (e.key === ' ') {
        e.preventDefault()
        toggle()
      }
      if (e.key === 'ArrowRight') to(at + 1)
      if (e.key === 'ArrowLeft') to(at - 1)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  if (error) return <Problem error={error} retry={reload} />
  if (!data) return <Loading label="Loading the requirement" />
  // A product with pages is also tried without opening one. Then there is no picture, and what it answered is shown.
  const seen = reel.length ? play.filmed : /web/.test(view.blueprint?.runtime.surface ?? '') || !!picture
  const early = data.state === 'unproven' && !!newest
  const all = view.map.capabilities.flatMap((c) => c.claims.map((x) => x.id)),
    here = all.indexOf(claim)
  const beside = (n: number) => {
    const c = all[here + n]
    if (c) go(href(project, 'promises', { claim: c }))
  }
  const version = newest && view.releases?.find((r) => r.data.commit === newest.commit)?.data.version,
    tries = data.evidence.filter((e) => e.kind !== 'attempt'),
    held = tries.filter((e) => e.pass).length
  return (
    <div className="player">
      <div className="evidence">
        {!reel.length && !picture ? (
          <div className="untried">
            <i className="pad" aria-hidden="true" />
            <p>{newest ? 'No recording of this one' : 'Not tried yet'}</p>
          </div>
        ) : seen ? (
          <Stage reel={play} />
        ) : (
          <Exchange reel={play} />
        )}
        {(reel.length > 0 || picture) && <Caption reel={play} />}
      </div>
      <section className="say glass" aria-label="The requirement">
        <header>
          <span>{data.capability}</span>
          <button
            className="icon-button"
            onClick={() => beside(-1)}
            disabled={here <= 0}
            aria-label="Previous requirement"
            title="Previous requirement (K)"
          >
            <Icon name="back" />
          </button>
          <button
            className="icon-button"
            onClick={() => beside(1)}
            disabled={here >= all.length - 1}
            aria-label="Next requirement"
            title="Next requirement (J)"
          >
            <Icon name="chevron" />
          </button>
          <button className="icon-button key" onClick={close} aria-label="All requirements" title="All requirements (Esc)">
            <Icon name="close" />
          </button>
        </header>
        <h2 ref={head} tabIndex={-1} className={data.claim.title.length > 110 ? 'long' : undefined}>
          {data.claim.title}
        </h2>
        <p className="verdict">
          <Mark state={data.state} />
          <span>
            <strong>{early ? 'Tried' : STATE_WORD[data.state]}</strong>{' '}
            {newest ? `${version ? `on version ${version}, ` : ''}${when(newest.ts)}` : ''}
            {data.state === 'proven' && tries.length > 1 && (
              <>
                <br />
                {held === tries.length
                  ? held === 2
                    ? 'Met both times it was tried'
                    : `Met all ${held} times it was tried`
                  : `Met ${held} of the ${tries.length} times it was tried`}
              </>
            )}
            {data.state !== 'proven' && (
              <>
                <br />
                {early ? 'The work it belongs to is not finished, so it does not count yet.' : STATE_MEANING[data.state]}
              </>
            )}
          </span>
        </p>
        {latest && newest && latest.id !== newest.id && (
          <button className="key newer" onClick={() => keep(latest)}>
            Tried again since. Watch the newest
          </button>
        )}
        {newest && !newest.pass && (
          <pre className="broke" tabIndex={0}>
            {String(newest.data['message'] || newest.summary)}
          </pre>
        )}
        {reel.length > 0 ? (
          <ol className="did" ref={list} aria-label="What the test did">
            {play.whole && (
              <li className="whole">
                <button onClick={play.whole}>
                  <span>Play all of it from the start</span>
                </button>
              </li>
            )}
            {told(reel, play.part, whole).map(({ s, i, n, part }) =>
              part ? (
                <li key={i} className={at >= i && at < i + n ? 'now' : i > at ? 'ahead' : ''}>
                  <button aria-expanded={false} onClick={() => setWhole(true)}>
                    <span>{part === 'ready' ? `Got ready in ${n} steps` : `The same again, ${n} steps`}</span>
                  </button>
                </li>
              ) : (
                <li
                  key={i}
                  className={`${at >= i && at < i + n ? 'now' : i > at ? 'ahead' : ''}${s.kind === 'hold' ? ' hold' : ''}${s.failed ? ' bad' : ''}`}
                >
                  <button onClick={() => to(i)}>
                    {s.kind === 'hold' ? (
                      <span>
                        {opening(s.what)}
                        {s.failed && s.wanted && (
                          <small>
                            Expected {s.wanted}, saw {s.saw}
                          </small>
                        )}
                        {sawn(s, reel.slice(0, i).findLast((x) => x.kind !== 'hold')?.code) && (
                          <Seen said={sawn(s, reel.slice(0, i).findLast((x) => x.kind !== 'hold')?.code)!} />
                        )}
                      </span>
                    ) : (
                      <span>
                        <Deed s={s} />
                      </span>
                    )}
                  </button>
                </li>
              ),
            )}
          </ol>
        ) : (
          <div className="unfilmed">
            <p>
              {newest
                ? 'This test ran before recordings were kept. Try the requirements again to watch it.'
                : 'Nothing has tried this requirement yet.'}
            </p>
            <button
              className="key"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await post(`/projects/${project}/verify`)
                  await refresh()
                })
              }
            >
              Try every requirement again
            </button>
            <ActionError error={failed} />
          </div>
        )}
        {newest && (
          <button className="more" onClick={() => setMore(true)}>
            How it was checked
          </button>
        )}
      </section>
      {reel.length > 0 && (
        <div className="deck glass">
          <button
            className="key round"
            onClick={() => to(at - 1)}
            disabled={!reel.length || at <= 0}
            aria-label="Step back"
            title="Step back (Left arrow)"
          >
            <Icon name="back" />
          </button>
          <button
            className="key round play"
            onClick={toggle}
            disabled={!reel.length}
            aria-label={playing ? 'Pause' : 'Play'}
            title="Play or pause (Space)"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              {playing ? (
                <path d="M5 3h3.4v14H5zM11.600 3H15v14h-3.400z" />
              ) : (
                <path d="M5.500 3v14a.8.8 0 0 0 1.200.7l11-7a.8.8 0 0 0 0-1.400l-11-7a.8.8 0 0 0-1.200.7z" />
              )}
            </svg>
          </button>
          <button
            className="key round"
            onClick={() => to(at + 1)}
            disabled={!reel.length || at >= last}
            aria-label="Step forward"
            title="Step forward (Right arrow)"
          >
            <Icon name="chevron" />
          </button>
          <input
            type="range"
            min={0}
            max={last}
            value={at}
            disabled={!reel.length}
            onChange={(e) => to(Number(e.target.value))}
            aria-label="Place in the recording"
            aria-valuetext={step ? `${DID[step.kind]} ${step.what ?? ''}`.trim() || 'The verdict' : 'No recording'}
            style={{ '--at': last ? at / last : 0 } as React.CSSProperties}
          />
          <span className="count">
            {!reel.length
              ? 'No recording'
              : step?.kind === 'end'
                ? step.failed
                  ? 'Not met'
                  : 'Met'
                : `Step ${at + 1} of ${reel.filter((s) => s.kind !== 'end').length}`}
          </span>
        </div>
      )}
      {more && <Details view={view} data={data} close={() => setMore(false)} />}
    </div>
  )
}
