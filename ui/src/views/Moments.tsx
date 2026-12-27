import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { ChangeReport } from '../../../src/kernel/types.ts'
import { href } from '../router.ts'
import { typographic } from '../sentences.ts'
import { Icon } from '../ui.tsx'
import { usePictures } from '../pictures.tsx'
import { useTall } from '../reel.tsx'

/** One moment without the change and with it. */
export interface Moment {
  title: string
  claim: string | null
  before: string
  after: string
  /** What each side shows, where somebody wrote it down. */ says?: { before: string; after: string }
}

/** How much of the picture is not what it was, from 0 to 1. */
async function apart(a: string, b: string): Promise<number> {
  const load = async (src: string) => {
      const i = new Image()
      i.src = src
      await i.decode()
      return i
    },
    [p, q] = await Promise.all([load(a), load(b)]),
    w = 240,
    h = Math.round((w * p.height) / p.width)
  const read = (i: HTMLImageElement) => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.imageSmoothingQuality = 'high'
    g.drawImage(i, 0, 0, w, h)
    return g.getImageData(0, 0, w, h).data
  }
  const x = read(p),
    y = read(q)
  let n = 0
  for (let i = 0; i < x.length; i += 4)
    if (Math.abs(x[i]! - y[i]!) + Math.abs(x[i + 1]! - y[i + 1]!) + Math.abs(x[i + 2]! - y[i + 2]!) > 48) n++
  return n / (x.length / 4)
}
/** Every moment that was photographed on both versions and looks different, the clearest first: not one that hardly changed, nor another screen altogether. */
export function useMoments(project: string, r: ChangeReport): { all: Moment[]; have: Map<string, string>; ready: boolean } {
  const x = r.shown,
    first: Moment[] =
      x?.before.frame && x.after.frame
        ? [
            {
              title: x.round?.pages.find((q) => q.end)?.title ?? x.says,
              claim: null,
              before: x.before.frame,
              after: x.after.frame,
              says: { before: x.before.says, after: x.after.says },
            },
          ]
        : []
  const tries: Moment[] = r.firsts.flatMap((y) =>
      !y.already && y.was.frame && y.now.frame && y.was.frame !== y.now.frame && !r.pairs.some((q) => q.claim === y.claim)
        ? [{ title: y.title, claim: y.claim, before: y.was.frame, after: y.now.frame }]
        : [],
    ),
    round: Moment[] = (x?.round?.pages ?? [])
      .filter((q) => !q.end || !first.length)
      .map((q) => ({ title: q.title, claim: null, before: q.before, after: q.after })),
    pairs: Moment[] = round.length ? round : [...tries, ...r.pairs],
    key = pairs.map((q) => q.after).join()
  const have = usePictures(
      project,
      [...first, ...pairs].flatMap((q) => [q.before, q.after]),
    ),
    [rest, setRest] = useState<Moment[] | null>(null),
    loaded = [...first, ...pairs].every((q) => have.has(q.before) && have.has(q.after))
  useEffect(() => {
    if (loaded)
      void Promise.all(pairs.map(async (q) => ({ q, by: await apart(have.get(q.before)!, have.get(q.after)!).catch(() => 1) }))).then(
        (l) => {
          // Which pages differ was found out when they were photographed. Only pictures of tests are judged here: one word that changed is about a thousandth of a page.
          const names = new Set<string>()
          setRest(
            l
              .filter((y) => round.length || y.by > 0.001)
              .sort((a, b) => Math.abs(a.by - 0.2) - Math.abs(b.by - 0.2))
              .map((y) => y.q)
              .filter((q) => !names.has(q.title) && names.add(q.title))
              .slice(0, 12),
          )
        },
      )
  }, [loaded, key])
  return { all: [...first, ...(rest ?? [])], have, ready: rest !== null }
}
/** The same moment before and after, one over the other. The edge between them follows the hand. */
export function Slide({ m, have, version }: { m: Moment; have: Map<string, string>; version: number | null }) {
  const [x, setX] = useState(50),
    a = have.get(m.before),
    b = have.get(m.after)
  return (
    <div className="window slide" style={{ '--x': `${x}%` } as CSSProperties}>
      {a && b && (
        <>
          <img src={b} alt={`With this change: ${m.says?.after ?? m.title}`} />
          <img className="was" src={a} alt={`Without it: ${m.says?.before ?? m.title}`} />
          <span className="side left" aria-hidden="true">
            {version ? `Version ${version}` : 'Before'}
          </span>
          <span className="side right" aria-hidden="true">
            With this change
          </span>
          <i className="edge" aria-hidden="true" />
          <input
            type="range"
            min={0}
            max={100}
            value={x}
            onChange={(e) => setX(+e.target.value)}
            aria-label="How much of the picture is from before"
            aria-valuetext={`${x} percent from before`}
          />
        </>
      )}
    </div>
  )
}
/** The moments in a row, each as it looks now. */
export function Strip({ all, have, at, pick }: { all: Moment[]; have: Map<string, string>; at: number | null; pick: (n: number) => void }) {
  return (
    <ul className="strip" aria-label="Moments that look different">
      {all.map((m, i) => (
        <li key={m.after + (m.claim ?? '')}>
          <button
            className="quiet"
            aria-pressed={i === at}
            aria-label={typographic(m.title)}
            title={typographic(m.title)}
            onClick={() => pick(i)}
          >
            {have.get(m.after) && <img src={have.get(m.after)} alt="" />}
          </button>
          <small aria-hidden="true">{typographic(m.title)}</small>
        </li>
      ))}
    </ul>
  )
}
/** All of them as large as the window allows: one over the other or side by side, and the whole test behind each. */
export function Large({
  project,
  all,
  have,
  at,
  version,
  pick,
  close,
}: {
  project: string
  all: Moment[]
  have: Map<string, string>
  at: number
  version: number | null
  pick: (n: number) => void
  close: () => void
}) {
  const box = useRef<HTMLDialogElement>(null),
    m = all[at]!,
    tall = useTall(have.get(m.after)),
    [chosen, setBoth] = useState<boolean | null>(null),
    both = chosen ?? !!tall
  useEffect(() => {
    box.current?.showModal()
  }, [])
  const step = (n: number) => pick((at + n + all.length) % all.length)
  return (
    <dialog
      ref={box}
      className="large glass"
      aria-label="Before and after"
      onClose={close}
      onClick={(e) => {
        if (e.target === box.current) box.current.close()
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === 'INPUT') return
        if (e.key === 'ArrowRight') step(1)
        if (e.key === 'ArrowLeft') step(-1)
      }}
    >
      <header>
        <h2>
          {typographic(m.title)}
          {all.length > 1 && (
            <small>
              {at + 1} of {all.length}
            </small>
          )}
        </h2>
        <div className="segmented" role="group" aria-label="How to compare">
          <button aria-pressed={!both} onClick={() => setBoth(false)}>
            Drag
          </button>
          <button aria-pressed={both} onClick={() => setBoth(true)}>
            Side by side
          </button>
        </div>
        <button className="quiet icon-button" aria-label="Close" onClick={() => box.current?.close()}>
          <Icon name="close" />
        </button>
      </header>
      <div className={`stage${tall ? ' tall' : ''}`} key={at} style={tall ? ({ '--tall': tall } as CSSProperties) : undefined}>
        {both ? (
          <div className="both">
            {(
              [
                ['before', m.before],
                ['after', m.after],
              ] as const
            ).map(([side, f]) => (
              <figure key={side}>
                <figcaption>{side === 'before' ? (version ? `Version ${version}` : 'Before') : 'With this change'}</figcaption>
                {have.get(f) && <img src={have.get(f)} alt={m.says?.[side] ?? m.title} />}
              </figure>
            ))}
          </div>
        ) : (
          <Slide m={m} have={have} version={version} />
        )}
      </div>
      <footer>
        {all.length > 1 && <Strip all={all} have={have} at={at} pick={pick} />}
        {m.claim ? (
          <a className="button key" href={href(project, 'promises', { claim: m.claim })}>
            <Icon name="play" />
            Watch the whole test
          </a>
        ) : (
          m.says && <p>{typographic(m.says.after)}</p>
        )}
      </footer>
    </dialog>
  )
}
