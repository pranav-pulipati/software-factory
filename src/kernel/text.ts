/** What the owner asked for, short enough for a line and never cut inside a word. The whole request is kept beside it. */
export const brief = (request: string): string => {
  const lines = request
      .trim()
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean),
    items = lines.slice(1).filter((x) => /^(\d+[.)]|[-*])\s+/.test(x))
  // "Three additions:" says nothing. The first of them does.
  if (lines[0]?.endsWith(':') && items.length) {
    const one: string = brief(items[0]!.replace(/^(\d+[.)]|[-*])\s+/, ''))
    return items.length > 1 ? `${one}, and ${items.length - 1} more` : one
  }
  const line = lines[0] ?? '',
    first = /^.{12,72}?[.!?:;](?=\s|$)/.exec(line)?.[0].replace(/[.:;]$/, '') ?? line
  // A long sentence is named by its first clause, when that says enough.
  const clause = first.length > 72 ? /^.{24,72}(?=, )/.exec(first)?.[0] : undefined
  if (clause) return clause
  return first.length <= 72 ? first : `${first.slice(0, 72).replace(/[\s,]+\S*$/, '')}\u2026`
}
