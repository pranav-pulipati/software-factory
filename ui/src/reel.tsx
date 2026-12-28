import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { ClaimTrace, Evidence, ReelStep } from '../../src/kernel/types.ts'
import { Mark, useLoad } from './ui.tsx'
import { usePictures, useTypeset } from './pictures.tsx'
import { facts, plainly, stems } from './facts.ts'
import { cases } from './cases.ts'
import { CaseList } from './Cases.tsx'
import { Crowd } from './crowd.tsx'
import { typographic } from './sentences.ts'

export const DID: Record<ReelStep['kind'], string> = {
  open: 'Opened',
  click: 'Pressed',
  type: 'Typed',
  choose: 'Chose',
  press: 'Hit',
  run: 'Ran',
  ask: 'Asked',
  restart: 'Restarted',
  hold: 'Checked',
  end: '',
}
export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** The statement the promise stands or falls by: the one that failed, or else the one that shares most words with it. What can be seen on the page convinces more than what was only answered. */
export function deciding(steps: ReelStep[], promise: string): number {
  const failed = steps.findIndex((s) => s.kind === 'hold' && s.failed)
  if (failed >= 0) return failed
  const of = stems(promise)
  let best = -1,
    most = -1
  steps.forEach((s, i) => {
    if (s.kind !== 'hold') return
    const n = [...stems(s.what ?? '')].filter((w) => of.has(w)).length + (s.box ? 1.6 : heard(steps, i) ? -1 : 0)
    if (n >= most) {
      most = n
      best = i
    }
  })
  return best
}
/** A recording as it is told: what only leads up to something, what was said before, and how long every step stays, in ms. */
export type Part = 'ready' | 'again' | null
function direct(steps: ReelStep[], best: number) {
  const same = (s: ReelStep) => s.what?.replace(/\d+/g, '#') ?? '',
    told = new Set<string>()
  const again = steps.map((s, i) => {
    if (s.kind !== 'hold' || s.failed) return false
    const k = same(s),
      had = told.has(k)
    told.add(k)
    return had && i !== best
  })
  const first = steps.some((s) => s.frame) ? steps.findIndex((s) => s.kind === 'click' || s.kind === 'type' || s.kind === 'choose') : -1
  const part = steps.map((s, i): Part => {
    if (s.kind === 'hold') return i < first && !s.box && !s.failed && i !== best ? 'ready' : again[i] ? 'again' : null
    if (s.kind === 'end') return null
    // Until the first page is touched, requests only set the scene for it.
    if (i < first) return 'ready'
    const next = steps.findIndex((x, j) => j > i && x.kind === 'hold')
    return next < 0 || next - i > 3 ? 'ready' : again[next] ? 'again' : null
  })
  const stay = steps.map((s, i): number =>
    s.kind === 'end'
      ? 0
      : part[i]
        ? 130
        : s.kind === 'hold'
          ? i === best
            ? 3200
            : 1700
          : s.kind === 'open' || s.kind === 'click'
            ? 1200
            : s.kind === 'run' || s.kind === 'ask'
              ? 1500
              : 800,
  )
  const whole = stay.reduce((n, x) => n + x, 0)
  return { part, stay: stay.map((x, i) => (i === best ? x : Math.max(60, x * Math.min(1, 28000 / whole)))) }
}
/** Where the scene that decides begins: a few steps before the statement, with whatever was asked last. */
function lead(steps: ReelStep[], best: number): number {
  if (best < 0) return 0
  const asked = steps.slice(0, best).findLastIndex((s) => s.kind === 'run' || s.kind === 'ask')
  return Math.max(0, Math.min(best - 3, asked < 0 ? best : asked))
}
/** Only that scene, for a place where nobody has asked to see the whole of it. */
function scene(steps: ReelStep[], best: number): ReelStep[] {
  if (best < 0) return steps
  const from = lead(steps, best),
    first = steps[from]!
  const seen = first.frame ?? steps.slice(0, from).findLast((s) => s.frame)?.frame,
    end = steps.at(-1)
  return [
    { ...first, ...(seen ? { frame: seen } : {}) },
    ...steps.slice(from + 1, best + 1),
    ...(end?.kind === 'end' ? [{ ...end, frame: steps[best]!.frame ?? end.frame } as ReelStep] : []),
  ]
}

/** Plays the recording kept with a piece of evidence. */
export function useReel(project: string, evidence: Evidence | undefined, done?: () => void, short = false) {
  const { steps, best, part, stay, checked } = useMemo(() => {
    const all = Array.isArray(evidence?.data['reel']) ? (evidence.data['reel'] as ReelStep[]) : [],
      promise = String(evidence?.data['statement'] ?? '')
    const steps = short ? scene(all, deciding(all, promise)) : all,
      best = deciding(steps, promise)
    return { steps, best, ...direct(steps, best), checked: all.filter((s) => s.kind === 'hold' && !s.failed).length }
  }, [evidence?.id, short])
  const pictures = usePictures(
    project,
    useMemo(() => {
      const f = steps.flatMap((s) => s.frame ?? [])
      return f.length ? f : (evidence?.artifacts.filter((a) => /\.(png|jpg)$/.test(a)).slice(0, 1) ?? [])
    }, [steps, evidence?.id]),
  )
  // It opens on the scene that decides. All that leads up to it is there to be looked at, but nobody is made to sit through it.
  const last = Math.max(0, steps.length - 1),
    first = Math.max(
      0,
      part.findIndex((x) => !x),
    ),
    start = Math.max(first, lead(steps, best)),
    [at, setAt] = useState(start),
    [playing, setPlaying] = useState(false)
  // It opens playing. With motion turned down it opens on the end, where the answer is.
  useEffect(() => {
    if (still()) {
      setAt(last)
      setPlaying(false)
    } else {
      setAt(start)
      setPlaying(steps.length > 1)
    }
  }, [evidence?.id, last, start])
  const step = steps[at],
    shown = steps.slice(0, at + 1).findLast((s) => s.frame)?.frame
  const picture = shown ? pictures.get(shown) : (pictures.values().next().value as string | undefined)
  useEffect(() => {
    if (!playing) return
    if (at >= last) {
      setPlaying(false)
      done?.()
      return
    }
    // A picture that has not arrived is waited for.
    if (shown && !picture) return
    const t = setTimeout(() => setAt(at + 1), stay[at] ?? 1000)
    return () => clearTimeout(t)
  }, [playing, at, last, stay, shown, picture])
  return {
    steps,
    step,
    at,
    last,
    playing,
    picture,
    part,
    checked,
    filmed: steps.some((s) => s.frame),
    close: step?.kind === 'hold' && (at === best || !playing),
    /** From its first step, for whoever wants to see all of it. */
    whole:
      start > 0
        ? () => {
            setAt(0)
            setPlaying(true)
          }
        : undefined,
    toggle: () => {
      if (at >= last) setAt(start)
      setPlaying(at >= last ? true : !playing)
    },
    to: (n: number) => {
      setPlaying(false)
      setAt(Math.max(0, Math.min(last, n)))
    },
    // What was pressed or opened leads to another page, where the ring has no place to come from.
    page: steps.slice(0, at).filter((s) => s.kind === 'open' || s.kind === 'click' || s.kind === 'press' || s.kind === 'restart').length,
    heard: !part[at] && heard(steps, step?.kind === 'end' ? Math.max(0, best) : at),
    talk: steps.slice(0, step?.kind === 'end' && best >= 0 ? best + 1 : at + 1).findLast((s) => s.kind === 'run' || s.kind === 'ask'),
  }
}
/** One promise after another being tried, with a breath between them. A single one stays on its last picture. */
export function useTries(project: string, tries: string[]) {
  const [turn, setTurn] = useState(0),
    claim = tries.length ? tries[turn % tries.length]! : null
  const { data } = useLoad<ClaimTrace>(claim ? `/projects/${project}/claims/${encodeURIComponent(claim)}` : null)
  const next = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(next.current), [])
  const reel = useReel(
    project,
    data?.claim.id === claim ? data?.evidence[0] : undefined,
    useCallback(() => {
      if (tries.length > 1) next.current = setTimeout(() => setTurn((n) => n + 1), 3000)
    }, [tries.length]),
    true,
  )
  return { reel, data }
}
export type Reel = ReturnType<typeof useReel>

/** Keys and tokens a check was handed are nobody's business on a screen. An id is not one. */
const veil = (text: string) =>
  text.replace(/[A-Za-z0-9_-]{24,}/g, (x) =>
    /\d/.test(x) && /[a-z]/.test(x) && /[A-Z]/.test(x) ? `${x.slice(0, 4)}\u2022\u2022\u2022\u2022\u2022\u2022` : x,
  )
/** A check works in a temporary folder of its own, which says nothing about the product. */
export const tidy = (text: string) => veil(text).replace(/\/tmp\/(?:[\w.-]+\/)+/g, '')
/** A statement as a sentence. What a check kept for its own log is left out. */
export const opening = (t = '') => {
  const s = plainly(t).replace(/:\s*(?:undefined|null)\s*$/, '')
  return typographic(s.charAt(0).toUpperCase() + s.slice(1))
}
/** Whether what is said here was answered, not seen: then a picture of a page would only show something else. */
export function heard(steps: ReelStep[], at: number): boolean {
  const s = steps[at]
  if (!s || s.box) return false
  const did = s.kind === 'hold' || s.kind === 'end' ? steps.slice(0, at).findLast((x) => x.kind !== 'hold') : s
  return (did?.kind === 'ask' || did?.kind === 'run') && !!(did.output || did.code !== undefined)
}

/** A command nobody would type, because it brings a whole program with it. */
const program = (s: ReelStep) => s.kind === 'run' && ((s.what ?? '').trim().split('\n').length > 3 || (s.what ?? '').length > 220)
/** What was found where a statement was checked, when it says more than that it was right. */
export function sawn(s: ReelStep, code?: number): string {
  return !s.saw || s.failed || String(code) === s.saw ? '' : plainValue(s.saw)
}
/** Of a large answer only what the check asked for: the fields it named, with what they were. */
export function named(saw: string, wanted: string): string {
  const flat = (t: string) =>
    new Map(
      [
        ...t
          .replace(/^\s*\{/, '')
          .replace(/[[{][^[\]{}]*[\]}]/g, '""')
          .matchAll(/(?:^|[,\n])\s*(\w+): ('[^']*'|-?[\d.]+|true|false)/g),
      ].map((m) => [m[1]!, m[2]!.replace(/'/g, '')] as const),
    )
  const has = flat(saw)
  return [...flat(wanted).keys()]
    .filter((k) => has.has(k))
    .slice(0, 4)
    .map((k) => `${k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()} ${has.get(k)}`)
    .join(', ')
}
/** A value that a check compared, as somebody would write it down; nothing when only a program could read it. */
export function plainValue(text: string): string {
  let v: unknown = text
  try {
    v = JSON.parse(text)
  } catch {
    if (/^\[[^{[]*\]$/s.test(text))
      try {
        v = JSON.parse(text.replace(/undefined/g, 'null').replace(/'/g, '"'))
      } catch {
        /* It is told as it stands. */
      }
  }
  if (Array.isArray(v)) {
    if (!v.length) return 'nothing'
    if (v.some((x) => x !== null && typeof x === 'object')) return ''
    const w = v.map((x) => (x === null ? 'nothing' : String(x)))
    v = w.length > 5 ? `${w.slice(0, 4).join(', ')} and ${w.length - 4} more` : w.join(', ')
  }
  if (/^[[{]/.test(String(v).trim())) return ''
  const t = typeof v === 'object' || typeof v === 'boolean' ? '' : veil(String(v)).replace(/\s+/g, ' ').trim()
  return /^(true|false|undefined|null|0)$/.test(t) || t.length > 110 ? '' : t
}
/** One thing the check did, as a person would tell it: Typed "Oat milk" into What was it for? */
export function Deed({ s }: { s: ReelStep }) {
  const what = tidy(s.what ?? '')
  if (s.crowd)
    return (
      <>
        {DID[s.kind]} {s.crowd.length} times <b>{what}</b>
      </>
    )
  if (s.value && (s.kind === 'type' || s.kind === 'choose'))
    return (
      <>
        {DID[s.kind]} <b>{veil(s.value)}</b>
        {what && (
          <>
            {' '}
            {s.kind === 'type' ? 'into' : 'for'} {what}
          </>
        )}
      </>
    )
  return program(s) ? (
    <>
      Ran <b>a program written for this check</b>
    </>
  ) : (
    <>
      {DID[s.kind]} <b>{what}</b>
    </>
  )
}
/** What is happening, in one line under the picture. It ends on the key of the promise lighting up, or breaking. */
export function Caption({ reel }: { reel: Reel }) {
  const { step, at, part, checked: n, filmed } = reel
  let line: ReactNode = null
  if (step?.kind === 'end')
    line = (
      <span className={`held${step.failed ? ' broke' : ''}`} role="status">
        <i className="pad">
          <i className={`pad pad-${step.failed ? 'refuted' : 'proven'}`} />
        </i>
        <span>
          <b>{step.failed ? 'Not met' : 'Met'}</b>
          {n > 0 && <span>{step.failed ? `${n} held before it` : n === 1 ? '1 thing checked' : `${n} things checked`}</span>}
        </span>
      </span>
    )
  else if (step?.kind === 'hold' && !part[at])
    line = (
      <span key={at} className={`asserted${step.failed ? ' bad' : ''}`}>
        <Mark state={step.failed ? 'refuted' : 'proven'} label={false} />
        <span>{opening(step.what)}</span>
      </span>
    )
  // Without pictures the question stands above its answer already.
  else if (step && (filmed || part[at] || (step.kind !== 'ask' && step.kind !== 'run')))
    line = part[at] ? (
      <span className="leading">{part[at] === 'ready' ? 'Getting ready' : 'The same again, with other data'}</span>
    ) : (
      <span className="leading">
        <Deed s={step} />
      </span>
    )
  return <p className="caption">{line}</p>
}
/** Whether the picture at this step was taken on the page the step happened on. A place on another page would be pointed at wrongly. */
export const own = (steps: ReelStep[], at: number) => {
  const f = steps.slice(0, at + 1).findLastIndex((s) => s.frame)
  return (
    f === at ||
    (f >= 0 &&
      !steps.slice(f, at).some((s, i) => (s.kind === 'open' && i > 0) || s.kind === 'click' || s.kind === 'press' || s.kind === 'restart'))
  )
}
/** The product during the check: what is being touched, then what was looked at, brought closer. */
export function Scene({ reel }: { reel: Reel }) {
  const { picture } = reel,
    step = own(reel.steps, reel.at) ? reel.step : reel.step && { ...reel.step, box: undefined }
  // Something as wide as the page is ringed just inside its edges.
  const box =
    step?.box &&
    (([x, y, w, h]) => {
      const l = Math.max(x!, 0.012),
        t = Math.max(y!, 0.016)
      return [l, t, Math.min(x! + w!, 0.972) - l, Math.min(y! + h!, 0.984) - t]
    })(step.box)
  // The picture moves in on what decides, as far as it stays sharp and the whole of the thing stays in sight.
  const phone = matchMedia('(max-width: 860px)').matches,
    tall = useTall(picture),
    z =
      !tall && box && (reel.close || phone)
        ? Math.max(1, Math.min(phone ? 2.6 : 1.6, (phone ? 0.94 : 0.66) / box[2]!, (phone ? 0.7 : 0.5) / box[3]!))
        : 1,
    shift = (from: number, size: number) => Math.max(1 - z, Math.min(0, 0.5 - z * (from + size / 2))) * 100
  return (
    <span className="scene">
      {picture && (
        <span
          className="lens"
          style={
            box && z > 1
              ? ({
                  transform: `translate(${shift(box[0]!, box[2]!)}%, ${shift(box[1]!, box[3]!)}%) scale(${z})`,
                  '--z': z,
                } as CSSProperties)
              : undefined
          }
        >
          <img src={picture} alt={step?.what ? `The product: ${DID[step.kind]} ${step.what}` : 'The product during the test'} />
          {box && (
            <span
              key={`${reel.page} ${step!.box}`}
              className={`ring${step!.kind === 'hold' ? (step!.failed ? ' wrong' : ' right') : ''}`}
              style={{ left: `${box[0]! * 100}%`, top: `${box[1]! * 100}%`, width: `${box[2]! * 100}%`, height: `${box[3]! * 100}%` }}
            >
              {step!.kind === 'hold' && <Mark state={step!.failed ? 'refuted' : 'proven'} label={false} />}
            </span>
          )}
        </span>
      )}
    </span>
  )
}
/** The product as it was seen. Where it answered without showing anything, the page steps back and the answer stands in front of it. */
/** Height by width of a picture taken on a phone; nothing for one of an ordinary window. */
export function useTall(src: string | null | undefined): number {
  const [tall, setTall] = useState(0)
  useEffect(() => {
    if (!src) return
    const i = new Image()
    let on = true
    i.onload = () => {
      if (on) setTall(i.naturalHeight > i.naturalWidth * 1.15 ? i.naturalHeight / i.naturalWidth : 0)
    }
    i.src = src
    return () => {
      on = false
    }
  }, [src])
  return tall
}
export const Stage = ({ reel, plain }: { reel: Reel; plain?: boolean }) => {
  const tall = useTall(reel.picture)
  return (
    <div
      className={`window still${reel.heard ? ' heard' : ''}${tall && !reel.heard ? ' tall' : ''}`}
      style={tall && !reel.heard ? ({ '--tall': Math.min(tall, 2.2) } as CSSProperties) : undefined}
    >
      <Scene reel={reel} />
      {reel.heard && <Exchange reel={reel} plain={plain} />}
    </div>
  )
}
/** What a product without a screen was asked, and what it said: as facts, with the exact words one press away. */
export function Exchange({ reel, plain = false }: { reel: Reel; plain?: boolean }) {
  const { talk: step } = reel,
    about = reel.steps.slice(reel.steps.indexOf(step!), reel.at + 1).findLast((s) => s.kind === 'hold')?.what ?? ''
  return step ? (
    <Said step={step} about={about} plain={plain} />
  ) : (
    <div className="exchange">
      <p>The test starts the product and begins.</p>
    </div>
  )
}
/** One question to the product and its answer. */
export function Said({ step, about = '', plain = false }: { step: ReelStep; about?: string; plain?: boolean }) {
  const answer = useTypeset(tidy(step.output ?? '')),
    told = useMemo(() => facts(step.output ?? '', about), [step.output, about]),
    tried = useMemo(() => cases(step.output ?? '', about), [step.output, about])
  if (step.crowd) return <Crowd step={step} />
  const given = step.value && step.value.trim() !== '{}' ? veil(step.value) : ''
  return (
    <div className="exchange">
      {program(step) ? (
        <>
          <p className="fact-lead">A program written for this check</p>
          <details className="exact">
            <summary>Show the program</summary>
            <pre tabIndex={0}>{tidy(step.what ?? '')}</pre>
          </details>
        </>
      ) : (
        <p className="asked" title={step.what}>
          <b>{step.kind === 'ask' ? tidy(step.what ?? '') : `$ ${tidy(step.what ?? '')}`}</b>
        </p>
      )}
      {given && !(plain && given.split('\n').length > 5) && <pre className="given">{given}</pre>}
      {tried ? (
        <>
          <CaseList of={tried} />
          {!plain && (
            <details className="exact">
              <summary>Exactly what it answered</summary>
              <pre tabIndex={0}>{answer}</pre>
            </details>
          )}
        </>
      ) : told ? (
        <>
          {told.lead && <p className="fact-lead">{opening(told.lead)}</p>}
          {told.rows.length > 0 && (
            <dl className="told-facts">
              {told.rows.map(([k, v], i) => (
                <div key={k} className={i < (told.first ?? 0) ? 'hit' : undefined}>
                  <dt>{k}</dt>
                  <dd>{veil(v)}</dd>
                </div>
              ))}
            </dl>
          )}
          {told.more > 0 && <p className="coda">and {told.more} more</p>}
          {told.cut && <p className="coda">A long answer. Its end was not recorded.</p>}
          {!plain && (
            <details className="exact">
              <summary>Exactly what it answered</summary>
              <pre tabIndex={0}>{answer}</pre>
            </details>
          )}
        </>
      ) : (
        <pre className={answer.trim().includes('\n') ? undefined : 'one'} tabIndex={plain ? undefined : 0}>
          {answer || '(nothing printed)'}
        </pre>
      )}
      {step.code !== undefined && (
        <p className="coda">{step.kind === 'ask' ? `Answered ${step.code}` : step.code ? `Ended with exit code ${step.code}` : ''}</p>
      )}
    </div>
  )
}
