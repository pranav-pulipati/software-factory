import type { ReelStep } from '../kernel/types.ts'

type One = NonNullable<ReelStep['crowd']>[number]
const MANY = 6
const shape = (s: ReelStep) => `${s.kind} ${(s.what ?? '').replace(/[0-9a-f]{8}-[0-9a-f-]{20,}|\d+/g, '#')}`
const same = (s: ReelStep) => (s.what ?? '').replace(/\d+/g, '#')

/** What one request got: something, an empty hand, a refusal, or a product that broke. */
export function got(s: ReelStep): One {
  const out = (s.output ?? '').trim(),
    code = s.code ?? 0
  if (s.kind === 'run') return { got: code ? 'no' : out ? 'some' : 'none' }
  if (code >= 500) return { got: 'broke' }
  if (code >= 400) return { got: 'no' }
  // A change that answers without a word has been made.
  if (!out && /^(PUT|PATCH|DELETE)\b/.test(s.what ?? '')) return { got: 'some' }
  const id = /"id"\s*:\s*"?([\w-]+)/.exec(out)?.[1]
  // {"job":null}, [] and an empty answer all say that there was nothing to have.
  const empty = !out || /^(null|\[\s*\]|\{\s*\})$/.test(out) || (!id && /^\{\s*"\w+"\s*:\s*(null|\[\s*\])/.test(out))
  return empty ? { got: 'none' } : { got: 'some', ...(id ? { id } : {}) }
}
/** Requests of one kind that follow each other are one step with many answers. What was said after every single one of them is said once. */
export function gather(steps: ReelStep[]): ReelStep[] {
  const out: ReelStep[] = []
  for (let i = 0; i < steps.length;) {
    const s = steps[i]!
    if (s.kind !== 'ask' && s.kind !== 'run') {
      out.push(s)
      i++
      continue
    }
    const k = shape(s),
      asked: ReelStep[] = [],
      said: ReelStep[] = []
    let j = i
    for (; j < steps.length; j++) {
      const x = steps[j]!
      if ((x.kind === 'ask' || x.kind === 'run') && shape(x) === k) {
        asked.push(x)
        continue
      }
      // A statement about each of them belongs to the crowd. One that stands alone ends it.
      if (x.kind === 'hold' && !x.failed && !x.box) {
        const t = same(x),
          again = said.some((y) => same(y) === t),
          next = steps.slice(j + 1, j + 4)
        if (again || next.some((y) => y.kind === 'hold' && same(y) === t)) {
          if (!again) said.push(x)
          continue
        }
      }
      break
    }
    if (asked.length < MANY) {
      out.push(s)
      i++
      continue
    }
    out.push({ ...(asked.find((x) => got(x).got === 'some') ?? s), at: s.at, crowd: asked.map(got) }, ...said)
    i = j
  }
  return out
}
