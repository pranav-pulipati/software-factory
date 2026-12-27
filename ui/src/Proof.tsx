import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { ClaimState, ProductMap } from '../../src/kernel/types.ts'
import { STATE_WORD, called } from './format.ts'
import { Mark } from './ui.tsx'
import { go, href } from './router.ts'

type Counts = Record<ClaimState, number>
const ORDER = ['proven', 'stale', 'refuted', 'unproven'] as const

/** "30 of 30 proven", and what stands in the way when it is not all of them. */
export function proofWords(n: Counts): string {
  const all = ORDER.reduce((s, k) => s + n[k], 0)
  if (!all) return 'No requirements yet'
  const rest = (
    [
      ['stale', 'to check again'],
      ['refuted', 'broken'],
      ['unproven', 'not tried yet'],
    ] as const
  )
    .filter(([k]) => n[k])
    .map(([k, w]) => `${n[k]} ${w}`)
  return [`${n.proven} of ${all} met`, ...rest].join(', ')
}

/**
 * One key for every promise, in the order the product makes them. A key is lit when its promise held, half lit when code
 * has changed since, crossed when it failed, and a dark hollow before it was tried. The promises page says the same in
 * words, so this is one image to a screen reader.
 */
export function Pads({ project, map, selected }: { project: string; map: ProductMap; selected: string | null }) {
  const before = useRef(new Map<string, ClaimState>()),
    [fresh, setFresh] = useState(new Set<string>())
  const [at, setAt] = useState<{ title: string; state: ClaimState } | null>(null)
  const all = map.capabilities.flatMap((c) => c.claims.filter((x) => !x.waits))
  useEffect(() => {
    const now = new Map(all.map((x) => [x.id, x.state] as const))
    // Only what changes while you watch moves. A page that opens shows its state at once.
    if (before.current.size) {
      const f = [...now].filter(([id, s]) => before.current.get(id) !== s).map(([id]) => id)
      if (f.length) setFresh(new Set(f))
    }
    before.current = now
  }, [map])
  if (!all.length) return null
  // Where everything holds there is nothing to pick out: one line says it, and what is not yet proven is named.
  const open = all.filter((x) => x.state !== 'proven')
  if (all.length > 24)
    return (
      <div className="pads-box brief">
        {open.length > 0 && (
          <ul>
            {open.slice(0, 3).map((x) => (
              <li key={x.id}>
                <a href={href(project, 'promises', { claim: x.id })} aria-current={selected === x.id ? 'true' : undefined}>
                  <Mark state={x.state} />
                  <span>{called(x)}</span>
                </a>
              </li>
            ))}
            {open.length > 3 && <li className="muted">and {open.length - 3} more</li>}
          </ul>
        )}
        {open.length > 0 ? (
          <>
            <div className="share" role="img" aria-label={proofWords(map.counts)}>
              <i style={{ width: `${(map.counts.proven / all.length) * 100}%` }} />
            </div>
            <p className="pads-count">{proofWords(map.counts)}</p>
          </>
        ) : (
          <p className="pads-count all-hold">
            <Mark state="proven" /> All {all.length} requirements met
          </p>
        )}
      </div>
    )
  return (
    <div className="pads-box">
      <p className="pads-words">
        {at ? (
          <>
            <strong>{STATE_WORD[at.state]}.</strong> {at.title}
          </>
        ) : null}
      </p>
      <div
        className="pads"
        role="img"
        aria-label={proofWords(map.counts)}
        style={{ '--n': all.length > 96 ? 14 : map.counts.proven === all.length || all.length > 42 ? 10 : 6 } as CSSProperties}
        onMouseLeave={() => setAt(null)}
      >
        {all.map((x) => (
          <i
            key={x.id}
            className={`pad pad-${x.state}${fresh.has(x.id) ? ' fresh' : ''}${selected === x.id ? ' at' : ''}`}
            onMouseEnter={() => setAt({ title: x.title, state: x.state })}
            onClick={() => go(href(project, 'promises', { claim: x.id }))}
          />
        ))}
      </div>
      <p className="pads-count">{proofWords(map.counts)}</p>
    </div>
  )
}

/** The same keys, small, where only the numbers are known. */
export function ProofCount({ counts }: { counts: Counts }) {
  const all = ORDER.reduce((s, k) => s + counts[k], 0)
  if (!all) return null
  // Past two dozen, one key stands for several; a state that exists always has one, and only a finished product is all lit.
  const share = all > 24 ? 24 / all : 1,
    keys = (s: ClaimState) => (s === 'proven' ? Math.floor : Math.ceil)(counts[s] * share)
  return (
    <span className="pads small" role="img" aria-label={proofWords(counts)}>
      {ORDER.flatMap((s) => Array.from({ length: keys(s) }, (_, i) => <i key={s + i} className={`pad pad-${s}`} />))}
    </span>
  )
}
