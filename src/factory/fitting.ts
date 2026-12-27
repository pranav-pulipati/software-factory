import type { Role } from '../kernel/types.ts'

/**
 * How much intelligence one certain task gets. Nobody can tell from the words of a task how hard it is to think
 * through, the model itself included (docs/research/models-and-effort.md). So it is weighed by facts, begins where
 * its weight says, goes up when somebody independent sends the work back, and what came of it moves the next start.
 */
export type Weight = 'light' | 'usual' | 'heavy'
/** What is known about a task before anybody works on it. */
export interface Facts {
  /** A first version, or something of that size. */ whole?: boolean
  /** A mistake could let somebody do or see what they must not, or lose data. */ careful?: boolean
  /** Promises it has to keep. */ promises?: number
  /** Lines to read, or files to change. */ lines?: number
  files?: number
  /** Words it was asked in. */ words?: number
  /** How often an independent look sent it back. */ refused?: number
}
export interface Outcome {
  role: Role
  weight: Weight
  spec: string
  /** Right the first time, as somebody independent judged it. */ held: boolean
  costUsd: number
  at: number
}
export interface Fit {
  spec: string
  weight: Weight
  basis: 'assumed' | 'learned' | 'tried' | 'raised'
  why: string
}

/**
 * From the least to the most that a role gets. Whoever decides, builds or judges is Opus on every step: there only how hard
 * it thinks changes. `from` is where light, usual and heavy work begins.
 */
export const LADDERS: Record<Role, { steps: string[]; from: [number, number, number] }> = {
  interviewer: { steps: ['claude:sonnet@low', 'claude:sonnet@medium', 'claude:opus@medium'], from: [0, 0, 1] },
  researcher: { steps: ['claude:sonnet@medium', 'claude:opus@medium', 'claude:opus@high'], from: [0, 0, 0] },
  architect: { steps: ['claude:opus@low', 'claude:opus@medium', 'claude:opus@high'], from: [0, 1, 1] },
  designer: { steps: ['claude:opus@medium', 'claude:opus@high'], from: [0, 0, 0] },
  builder: { steps: ['claude:opus@low', 'claude:opus@medium', 'claude:opus@high'], from: [0, 1, 1] },
  engineer: { steps: ['claude:opus@low', 'claude:opus@medium', 'claude:opus@high'], from: [1, 1, 1] },
  helper: { steps: ['claude:haiku@medium', 'claude:sonnet@medium', 'claude:opus@medium'], from: [0, 0, 1] },
  // Examined on 24 December 2026, 56 questions each: Sonnet 47 right for $2.26, Opus 46 for $5.66. Haiku 14 of 28.
  qa: { steps: ['claude:sonnet@medium', 'claude:opus@medium', 'claude:opus@high'], from: [0, 0, 0] },
  visitor: { steps: ['claude:sonnet@low', 'claude:sonnet@medium', 'claude:opus@medium'], from: [0, 0, 0] },
  referee: { steps: ['claude:opus@medium', 'claude:opus@high'], from: [0, 0, 0] },
  reviewer: { steps: ['claude:opus@low', 'claude:opus@medium', 'claude:opus@high'], from: [0, 0, 1] },
  security: { steps: ['claude:opus@medium', 'claude:opus@high'], from: [0, 0, 0] },
  'design-review': { steps: ['claude:sonnet@medium', 'claude:opus@medium'], from: [0, 0, 0] },
  historian: { steps: ['claude:haiku@low', 'claude:sonnet@low'], from: [0, 0, 0] },
}
/** A request in fewer words than this leaves most of the thinking to whoever does it. */
export const BRIEF = 40
/** Work that is judged by somebody independent, so that what came of it can be counted. */
const JUDGED: Role[] = ['builder']
/** Fewer than this say nothing about a step. */
export const ENOUGH = 12
/** One in so many is given to the next lower step, where that step is not known yet. */
const TRY = 4
const FRESH = 90 * 86400_000,
  EQUAL = 1 / 30,
  TOO_OFTEN = 0.6

export const words = (text: string) => text.split(/\s+/).filter(Boolean).length
export function weigh(f: Facts): { weight: Weight; because: string } {
  const heavy = f.whole
    ? 'a whole first version'
    : (f.promises ?? 0) > 8
      ? `${f.promises} promises to keep`
      : (f.lines ?? 0) > 600
        ? `${f.lines} lines to go through`
        : (f.files ?? 0) > 12
          ? `${f.files} files to change`
          : ''
  if (heavy) return { weight: 'heavy', because: heavy }
  if (f.careful) return { weight: 'usual', because: 'a mistake could do harm' }
  if (f.promises === undefined && f.lines === undefined && f.files === undefined && f.words === undefined)
    return { weight: 'usual', because: 'nothing says that it is small' }
  const more =
    (f.promises ?? 0) > 3
      ? `${f.promises} promises to keep`
      : (f.lines ?? 0) > 120
        ? `${f.lines} lines to go through`
        : (f.files ?? 0) > 4
          ? `${f.files} files to change`
          : (f.words ?? 0) > 120
            ? 'a long request'
            : (f.words ?? BRIEF) < BRIEF
              ? 'said in few words, so much is left to decide'
              : ''
  return more ? { weight: 'usual', because: more } : { weight: 'light', because: 'small, and a mistake does no harm' }
}

const record = (all: Outcome[], role: Role, weight: Weight, spec: string) => {
  const own = all.filter((x) => x.role === role && x.weight === weight && x.spec === spec),
    held = own.filter((x) => x.held).length
  return {
    n: own.length,
    held,
    rate: own.length ? held / own.length : 0,
    each: held ? own.reduce((s, x) => s + x.costUsd, 0) / held : Infinity,
  }
}
const said = (spec: string) => spec.slice(spec.indexOf(':') + 1).replace('@', ', effort ')

/** @param begin What an exam found best for this role, if one did. */
export function fit(role: Role, facts: Facts, outcomes: Outcome[] = [], begin?: string, now = Date.now()): Fit {
  const { steps, from } = LADDERS[role],
    { weight, because } = weigh(facts),
    top = steps.length - 1,
    all = outcomes.filter((x) => now - x.at < FRESH),
    of = (n: number) => record(all, role, weight, steps[n]!)
  const start = begin === undefined ? -1 : steps.indexOf(begin)
  let at = Math.max(start, from[['light', 'usual', 'heavy'].indexOf(weight)]!),
    basis: Fit['basis'] = 'assumed',
    why = `${weight[0]!.toUpperCase()}${weight.slice(1)} work: ${because}`
  // Where a mistake does harm, the lowest step is never enough.
  if (facts.careful && ['builder', 'reviewer', 'architect', 'helper'].includes(role)) at = Math.max(at, 1)
  const least = at
  if (JUDGED.includes(role)) {
    const here = of(at)
    if (here.n >= ENOUGH && here.rate < TOO_OFTEN && at < top) {
      at++
      basis = 'learned'
      why += `. ${said(steps[at - 1]!)} was right the first time in only ${here.held} of ${here.n}`
    } else if (!facts.careful && at > 0) {
      const lower = of(at - 1)
      if (lower.n >= ENOUGH && here.n >= ENOUGH) {
        if (lower.rate >= here.rate - EQUAL && lower.each < here.each) {
          at--
          basis = 'learned'
          why += `. ${said(steps[at]!)} was right as often, for less`
        }
      }
      // What is not known is tried now and then, where whoever judges the work would notice.
      else if (weight !== 'heavy' && lower.n < ENOUGH && (here.n + lower.n) % TRY === TRY - 1) {
        at--
        basis = 'tried'
        why += `. ${said(steps[at]!)} is being tried on some of these`
      }
    }
  }
  if (facts.refused) {
    at = Math.min(top, Math.max(at, least) + facts.refused)
    basis = 'raised'
    why = `Sent back ${facts.refused === 1 ? 'once' : `${facts.refused} times`}, so more thought goes into it`
  }
  return { spec: steps[at]!, weight, basis, why }
}
/** The next step with the same model, for somebody who is at work already. */
export function harder(role: Role, spec: string): string | null {
  const { steps } = LADDERS[role],
    at = steps.indexOf(spec),
    model = (s: string) => s.split('@')[0]
  return at < 0 ? null : (steps.slice(at + 1).find((s) => model(s) === model(spec)) ?? null)
}
