/** How well a name answers what was typed, and which of its letters did. Letters may be left out; words that begin with them count most. */
export function fits(typed: string, name: string): { score: number; at: number[] } | null {
  const q = typed.toLowerCase().replace(/\s+/g, ''),
    n = name.toLowerCase()
  if (!q) return { score: 0, at: [] }
  const starts = (i: number) => i === 0 || /[\s/._-]/.test(name[i - 1]!) || (/[A-Z]/.test(name[i]!) && /[a-z]/.test(name[i - 1]!))
  // What stands there as it was typed is better than anything put together from letters.
  const whole = typed.toLowerCase().trim()
  let best = -1
  for (let i = n.indexOf(whole); i >= 0; i = n.indexOf(whole, i + 1)) {
    if (best < 0 || (starts(i) && !starts(best))) best = i
  }
  if (best >= 0)
    return {
      score: 100 + (best === 0 ? 40 : starts(best) ? 25 : 0) - Math.min(20, n.length / 6),
      at: Array.from({ length: whole.length }, (_, i) => best + i),
    }
  if (q.length < 2) return null
  const at: number[] = []
  let score = 0,
    from = 0
  for (const c of q) {
    let i = -1
    for (let k = n.indexOf(c, from); k >= 0; k = n.indexOf(c, k + 1)) {
      if (k === from && at.length) {
        i = k
        break
      }
      if (starts(k)) {
        i = k
        break
      }
    }
    // A letter in the middle of a word only counts right behind the one before.
    if (i < 0) return null
    score += i === from && at.length ? 6 : 9
    at.push(i)
    from = i + 1
  }
  return { score: score - Math.min(20, n.length / 6), at }
}

/** The same for a thing that is also known by its kind and by other words: "file index" finds index.mjs among the files. */
export function finds(typed: string, name: string, also: string): { score: number; at: number[] } | null {
  const f = fits(typed, name)
  if (f) return f
  const known = also.toLowerCase().split(/\s+/).filter(Boolean),
    terms = typed.toLowerCase().split(/\s+/).filter(Boolean),
    rest = terms.filter((t) => t.length < 2 || !known.some((k) => k.startsWith(t)))
  if (rest.length < terms.length) {
    const r = fits(rest.join(' '), name)
    if (r) return { score: rest.length ? r.score : 1, at: r.at }
  }
  return terms.every((t) => `${name} ${also}`.toLowerCase().includes(t)) ? { score: 1, at: [] } : null
}
