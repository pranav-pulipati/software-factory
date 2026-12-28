import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { Anatomy as Built, Moment } from '../../../src/kernel/types.ts'
import { href } from '../router.ts'
import { count, plural } from '../format.ts'
import { typographic } from '../sentences.ts'
import { Icon } from '../ui.tsx'
import { usePictures } from '../pictures.tsx'
import { Said, useTall } from '../reel.tsx'
import { Schematic } from '../Schematic.tsx'

const Machine = lazy(() => import('../Machine.tsx'))

type Told = NonNullable<Built['guide']>
const STAY = (words: string) => 1500 + words.length * 34

/** What was on the screen when the action began, or what it ended with. Both lie there, so that one turns into the other. */
function Seen({ project, begin, end, over }: { project: string; begin: Moment; end: Moment; over: boolean }) {
  const names = [begin.step.frame, end.step.frame].flatMap((f) => f ?? []),
    have = usePictures(project, names),
    now = over ? end : begin,
    tall = useTall(have.get(end.step.frame ?? begin.step.frame ?? ''))
  if (!names.length)
    return (
      <div className="tour-seen said">
        <Said key={String(over)} step={now.step} about={now.says} plain />
      </div>
    )
  return (
    <div className={`tour-seen${tall ? ' tall' : ''}`}>
      {[begin, end].map((m, i) => {
        const src = have.get(m.step.frame ?? '')
        return src && <img key={i} src={src} alt={(i === 1) === over ? m.says : ''} className={(i === 1) === over ? 'on' : undefined} />
      })}
    </div>
  )
}
/** Where a computer cannot draw in space, the flat drawing takes its place. */
export const inSpace = (() => {
  let can: boolean | null = null
  return () => (can ??= !!document.createElement('canvas').getContext('webgl2'))
})()
const told = (m: Moment) => (m.step.frame ? {} : { ask: m.step.what ?? '', answer: m.step.output ?? '' })
/** The product explained: what each part is for, and what happens between a press and what it leads to. Every step was seen to run. */
export function Guided({ project, guide }: { project: string; guide: Told }) {
  const [n, choose] = useState(0),
    [at, setAt] = useState(0),
    [playing, play] = useState(false),
    [open, setOpen] = useState<number | null>(null),
    [space, setSpace] = useState(inSpace),
    small = matchMedia('(max-width: 700px)').matches
  const tour = guide.tours[n] ?? guide.tours[0],
    steps = tour ? [{ part: -1, says: tour.begin.says }, ...tour.steps, { part: -1, says: tour.end.says }] : [],
    last = steps.length - 1
  // The person is one end of every action, so they have a place in the picture.
  const legs = useMemo(
      () =>
        guide.tours.map((t) => {
          const all = [-1, ...t.steps.map((s) => s.part), -1]
          return all
            .slice(1)
            .map((p, i) => [all[i]!, p] as [number, number])
            .filter(([a, b]) => a !== b)
        }),
      [guide],
    ),
    every = useMemo(() => legs.flat(), [legs]),
    flow = useMemo(() => {
      // The order in which the actions come to the parts is the order in which they stand. Whoever takes no turn comes last.
      const turn = guide.parts.map((_, i) => {
        const k = every.findIndex(([, b]) => b === i)
        return k < 0 ? Infinity : k - every.slice(0, k + 1).findLastIndex(([a]) => a < 0)
      })
      return guide.parts.map((_, i) => i).sort((a, b) => (turn[a] === turn[b] ? a - b : turn[a]! - turn[b]!))
    }, [guide, every]),
    parts = useMemo(() => {
      return guide.parts.map((p) => ({
        name: typographic(p.name),
        does: typographic(p.does),
        files: p.files.map((f) => f.lines).sort((a, b) => b - a),
        layer: p.layer,
      }))
    }, [guide, every]),
    // Two steps in the same part are one place, so the way is as long as the places it goes through.
    gone = steps
      .slice(0, at + 1)
      .flatMap((s, i) => (i && s.part !== steps[i - 1]!.part ? [[steps[i - 1]!.part, s.part] as [number, number]] : [])),
    through = useMemo(() => (tour ? new Set(tour.steps.map((s) => s.part)) : null), [tour])
  const frames = tour ? [tour.begin.step.frame, tour.end.step.frame].flatMap((f) => f ?? []) : [],
    have = usePictures(project, frames)
  useEffect(() => {
    if (!playing) return
    if (at >= last) return play(false)
    const t = setTimeout(() => setAt(at + 1), STAY(steps[at]!.says) * (at ? 1 : 0.5))
    return () => clearTimeout(t)
  }, [playing, at, n])
  const to = (i: number) => {
      play(false)
      setOpen(null)
      setAt(Math.max(0, Math.min(last, i)))
    },
    keys = (e: KeyboardEvent<HTMLElement>) => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
      if (by) {
        e.preventDefault()
        to(at + by)
        e.currentTarget.querySelectorAll('button')[Math.max(0, Math.min(last, at + by))]?.focus()
      }
    },
    press = (i: number) => {
      play(false)
      setOpen(open === i ? null : i)
    }
  const part = open === null ? null : guide.parts[open]!,
    now = steps[at],
    name = (s: { part: number }, i: number) => (s.part < 0 ? (i ? 'What comes back' : 'On the screen') : parts[s.part]!.name)
  return (
    <div className="guided">
      {tour && guide.tours.length > 1 && (
        <div className="segmented tours" role="group" aria-label="An action to follow">
          {guide.tours.map((t, i) => (
            <button
              key={t.claim + t.title}
              aria-pressed={i === n}
              onClick={() => {
                choose(i)
                to(0)
              }}
            >
              {typographic(t.title)}
            </button>
          ))}
        </div>
      )}
      <div className="works">
        <div className="works-scene">
          {space ? (
            <Suspense fallback={<div className="machine" />}>
              <Machine
                parts={parts}
                ties={guide.ties}
                route={legs[n] ?? NOWHERE}
                gone={gone.length}
                lit={through}
                open={open}
                press={press}
                screen={!!tour}
                flow={flow}
                room={part && !small ? 350 : 0}
                {...(tour
                  ? {
                      shots: [
                        { src: have.get(tour.begin.step.frame ?? ''), ...told(tour.begin) },
                        { src: have.get(tour.end.step.frame ?? ''), ...told(tour.end) },
                      ],
                    }
                  : {})}
                fail={() => setSpace(false)}
              />
            </Suspense>
          ) : (
            <div className="drawn">
              <Schematic
                parts={parts}
                ties={guide.ties}
                legs={every}
                {...(tour ? { person: 'Whoever uses it' } : {})}
                lit={through}
                at={gone}
                open={open}
                press={press}
              />
              {tour && <Seen key={n} project={project} begin={tour.begin} end={tour.end} over={at === last} />}
            </div>
          )}
          {part && (
            <aside className="part-open glass" aria-live="polite">
              <button className="key icon-button" aria-label="Close" onClick={() => setOpen(null)}>
                <Icon name="close" />
              </button>
              <h3>{typographic(part.name)}</h3>
              <p>{typographic(part.does)}</p>
              <p className="muted">
                {count(part.files.reduce((s, f) => s + f.lines, 0))} lines in {plural(part.files.length, 'file')}. The lit lines lead to
                what it works with.
              </p>
              <ul>
                {part.files.slice(0, 7).map((f) => (
                  <li key={f.path}>
                    <a href={href(project, 'code', { file: f.path })}>{f.path}</a>
                    <span>{count(f.lines)}</span>
                  </li>
                ))}
              </ul>
              {part.files.length > 7 && <p className="muted">and {part.files.length - 7} more</p>}
            </aside>
          )}
        </div>
        {tour && now && (
          <div className="works-says">
            <div className="tour-bar">
              <button
                className="primary"
                onClick={() => {
                  setOpen(null)
                  if (playing) return play(false)
                  if (at >= last) setAt(0)
                  play(true)
                }}
              >
                <Icon name={playing ? 'pause' : 'play'} />
                {playing ? 'Stop' : at >= last ? 'Again' : at ? 'Go on' : 'Follow it'}
              </button>
              <button className="key icon-button" aria-label="One step back" disabled={!at} onClick={() => to(at - 1)}>
                <Icon name="back" />
              </button>
              <button className="key icon-button" aria-label="One step on" disabled={at >= last} onClick={() => to(at + 1)}>
                <Icon name="chevron" />
              </button>
            </div>
            <div className="told-now" aria-live="polite">
              <div key={at}>
                <b>{name(now, at)}</b>
                {now.part >= 0 && parts[now.part]!.does && <small>{parts[now.part]!.does}</small>}
                <p>{typographic(now.says)}</p>
              </div>
            </div>
            <ol className="stations" onKeyDown={keys}>
              {steps.map((s, i) => (
                <li key={i} className={i < at ? 'been' : undefined}>
                  <button
                    className="quiet"
                    aria-current={i === at ? 'step' : undefined}
                    aria-label={`Step ${i + 1}: ${name(s, i)}`}
                    title={name(s, i)}
                    tabIndex={i === at ? 0 : -1}
                    onClick={() => to(i)}
                  />
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
      <p className="muted works-note">
        Drawn from the code: each tower is a file, as high as it is long. Drag to turn it, press a part to open it.
        {tour && (
          <>
            {' '}
            The light went this way while <a href={href(project, 'promises', { claim: tour.claim })}>this requirement</a> was tried.
          </>
        )}
      </p>
    </div>
  )
}
const NOWHERE: [number, number][] = []
