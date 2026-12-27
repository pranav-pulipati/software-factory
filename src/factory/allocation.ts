/**
 * Which model does which kind of work. Nobody is given work for its name: a model is chosen by how it did in an exam
 * whose answers are tried, not judged. Until an exam says otherwise, the assumption written next to the role holds.
 */
export interface Trial {
  need: string
  spec: string
  /** The question. Models are compared only on questions both sat. */ item: string
  pass: boolean
  detail: string
  costUsd: number
  seconds: number
  at: number
}
export interface Standing {
  spec: string
  asked: number
  passed: number
  rate: number
  /** What one right answer costs, wrong ones included. */ perSuccess: number
  seconds: number
}
export interface Choice {
  spec: string
  basis: 'measured' | 'assumed'
  why: string
  standings: Standing[]
}

/** Fewer answers than this say nothing. */
export const ENOUGH = 12
/** Models change behind their names, so an old result stops counting. */
const FRESH = 90 * 86400_000
/** Quality comes first: whoever costs less must not be worse than the best by more than this. */
const EQUAL = 1 / 30

const money = (n: number) => `$${n.toFixed(n < 0.1 ? 3 : 2)}`
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0)

export function standing(trials: Trial[], spec: string): Standing {
  const own = trials.filter((t) => t.spec === spec),
    passed = own.filter((t) => t.pass).length,
    cost = sum(own.map((t) => t.costUsd))
  return {
    spec,
    asked: own.length,
    passed,
    rate: own.length ? passed / own.length : 0,
    perSuccess: passed ? cost / passed : Infinity,
    seconds: own.length ? sum(own.map((t) => t.seconds)) / own.length : 0,
  }
}

export function choose(
  all: Trial[],
  need: string,
  assumed: string,
  usable: (spec: string) => boolean = () => true,
  now = Date.now(),
): Choice {
  const recent = all.filter((t) => t.need === need && now - t.at < FRESH && usable(t.spec)),
    specs = [...new Set(recent.map((t) => t.spec))]
  const items = (s: string) => new Set(recent.filter((t) => t.spec === s).map((t) => t.item)),
    base = specs.includes(assumed) ? items(assumed) : null
  if (!base || specs.length < 2)
    return { spec: assumed, basis: 'assumed', why: 'Not compared with another model yet', standings: specs.map((s) => standing(recent, s)) }
  // Only questions that the assumed model and every rival with enough answers have in common are fair to all.
  const rivals = specs.filter((s) => s !== assumed && [...items(s)].filter((i) => base.has(i)).length >= ENOUGH),
    common = [...base].filter((i) => rivals.every((s) => items(s).has(i)))
  const fair = recent.filter((t) => common.includes(t.item)),
    table = [assumed, ...rivals].map((s) => standing(fair, s)).sort((a, b) => b.rate - a.rate || a.perSuccess - b.perSuccess)
  if (!rivals.length || common.length < ENOUGH)
    return { spec: assumed, basis: 'assumed', why: `Fewer than ${ENOUGH} questions in common`, standings: table }
  const best = table[0]!,
    won = table.filter((x) => best.rate - x.rate <= EQUAL).sort((a, b) => a.perSuccess - b.perSuccess)[0]!
  return {
    spec: won.spec,
    basis: 'measured',
    why: `Right in ${won.passed} of ${won.asked}, at ${money(won.perSuccess)} for each right answer${won === best ? '' : `. ${best.spec} was right in ${best.passed}, at ${money(best.perSuccess)}`}`,
    standings: table,
  }
}
