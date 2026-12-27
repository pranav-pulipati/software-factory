import type { CSSProperties } from 'react'
import type { ReelStep } from '../../src/kernel/types.ts'
import { tally } from './tally.ts'

/** One tile for each request, lit where it got something. */
export function Crowd({ step }: { step: ReelStep }) {
  const all = step.crowd!,
    seen = new Set<string>(),
    told = tally(step),
    most = 1500
  const kind = all.slice(0, most).map((x) => {
    if (x.got !== 'some' || !x.id) return x.got
    const had = seen.has(x.id)
    seen.add(x.id)
    return had && told.some((t) => t.got === 'twice') ? 'twice' : 'some'
  })
  // Wide enough to be read as a crowd, and never so large that a dozen look like buttons.
  const across = Math.max(6, Math.ceil(Math.sqrt(kind.length * 2.6)))
  return (
    <div
      className={`exchange crowd${kind.length > 400 ? ' many' : ''}`}
      style={{ '--across': across, '--n': kind.length } as CSSProperties}
    >
      <p className="asked" title={step.what}>
        <b>{step.what}</b>
      </p>
      <p className="fact-lead">
        {step.kind === 'ask' ? 'Asked' : 'Ran'} {all.length} times{all.length > most && `. The first ${most} are drawn`}
      </p>
      <div className="crowd-tiles" aria-hidden="true">
        {kind.map((k, i) => (
          <i key={i} className={`pad ${k}`} style={{ '--i': i } as CSSProperties} />
        ))}
      </div>
      <ul className="crowd-says">
        {told.map((t) => (
          <li key={t.got}>
            <i className={`pad ${t.got}`} aria-hidden="true" />
            <b>{t.n}</b> {t.text}
          </li>
        ))}
      </ul>
    </div>
  )
}
