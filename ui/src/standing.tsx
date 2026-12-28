import type { Attention, CapacityView, Gate, ProjectCard, ProjectView } from '../../src/kernel/types.ts'
import { PHASE, plural, when } from './format.ts'

/** One word on where a product stands. What needs the owner comes before everything else. */
export function standing(c: ProjectCard): { word: string; tone: 'broken' | 'needs' | 'working' | 'quiet' } {
  if (c.attention.length) {
    const at = (k: Attention['kind']) => c.attention.find((a) => a.kind === k),
      asked = /^\d+ questions?/.exec(at('questions')?.title ?? '')?.[0]
    // The gravest first, in a word that says what it is.
    return {
      word: at('incident')
        ? 'Is down'
        : at('failed')
          ? 'Work stopped'
          : at('approve-release')
            ? 'Release to decide'
            : at('approve-design')
              ? 'Design to approve'
              : at('approve-blueprint')
                ? 'Plan to approve'
                : (asked ?? 'Needs you'),
      tone: at('incident') || at('failed') ? 'broken' : 'needs',
    }
  }
  if (c.project.paused) return { word: 'Paused', tone: 'quiet' }
  if (c.activity) return { word: c.phase === 'live' || c.phase === 'idle' ? 'In work' : PHASE[c.phase], tone: 'working' }
  return { word: c.phase === 'live' && !c.liveUrl ? 'Ready to use' : PHASE[c.phase], tone: 'quiet' }
}

export function Capacity({ c }: { c: CapacityView }) {
  const row = (label: string, v: number) => (
    <div className="gauge">
      <span>{label}</span>
      <meter min={0} max={1} high={0.9} value={v} aria-label={`${label} of the model plan used`} />
      <span>{Math.round(v * 100)}%</span>
    </div>
  )
  return (
    <div className="capacity" title={`Measured ${when(c.at)}`}>
      {row('Used in 5 hours', c.fiveHour)}
      {row('In 7 days', c.sevenDay)}
      {c.fiveHour > 0.9 && c.resetsAt > Date.now() && <p>Resets {when(c.resetsAt)}</p>}
    </div>
  )
}

export const GATE: Record<Gate['id'], string> = {
  correctness: 'Correctness',
  build: 'Build',
  review: 'Senior review',
  security: 'Security',
  accessibility: 'Accessibility',
  operability: 'Operability',
  design: 'Design',
  strength: 'Tests catch bugs',
}
/** A fault that nothing promised speaks about. */
export const unsaid = (m: { what: string }) => m.what.includes('; the specification leaves this open')
/** The same in two or three words. */
export function weak(view: ProjectView): string {
  const n = view.gates.find((g) => g.id === 'strength')?.missed?.filter((m) => !unsaid(m)).length ?? 0
  return n ? `${plural(n, 'bug')} slipped past` : 'Not all looked at'
}
/** What the number of kept promises does not say: faults its checks missed, and whatever nobody looked at since the last change. */
export function doubts(view: ProjectView): string {
  const missed = view.gates.find((g) => g.id === 'strength')?.missed?.filter((m) => !unsaid(m)).length ?? 0,
    unseen = view.gates
      .filter((g) => !g.mandatory && g.id !== 'strength' && g.state === 'not-evaluated')
      .map((g) => GATE[g.id].toLowerCase())
  const known = view.issues.filter(
    (x) => x.status === 'open' && ['review', 'security', 'own'].includes(x.data.source) && x.data.severity !== 'low',
  ).length
  if (known) return `${plural(known, 'known fault')} ${known === 1 ? 'is' : 'are'} still open`
  return missed
    ? `${plural(missed, 'injected bug')} went unnoticed by the tests`
    : unseen.length
      ? `${unseen.join(' and ')} ${unseen.length > 1 ? 'were' : 'was'} not looked at since the last change`
      : ''
}
