import type { ReelStep } from '../../src/kernel/types.ts'

type One = NonNullable<ReelStep['crowd']>[number]
const plural = (w: string) => (/(s|x|ch|sh)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`),
  one = (w: string) => w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1')
const an = (w: string) => `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`
/** What the answers are: named by the answer itself, {"job": {"id": ...}}, or else by the address it was asked of. */
export function thing(s: ReelStep): string {
  const inner = /^\{\s*"([a-z]+)"\s*:\s*[{[]\s*\{?\s*"id"/i.exec(s.output ?? '')?.[1],
    path = (s.what ?? '')
      .split(/[\s?]/)[1]
      ?.split('/')
      .filter((x) => /^[a-z]{3,}$/.test(x))
      .at(-1)
  const w = one(inner ?? path ?? '')
  return s.kind === 'ask' && w ? w : 'answer'
}
/** The crowd in words: how many got something, whether any two got the same, and how many got nothing. */
export function tally(s: ReelStep): { got: One['got'] | 'twice'; n: number; text: string }[] {
  const all = s.crowd ?? [],
    n = (g: One['got']) => all.filter((x) => x.got === g).length,
    name = thing(s),
    ids = all.flatMap((x) => (x.got === 'some' && x.id ? [x.id] : []))
  const some = n('some'),
    kinds = new Set(ids).size,
    unique = ids.length === some && some > 1 && kinds === some,
    twice = ids.length - kinds,
    looking = /^(GET|HEAD)\b/.test(s.what ?? '')
  return [
    ...(some
      ? [
          {
            got: 'some' as const,
            n: some,
            text:
              !ids.length && name !== 'answer'
                ? some === 1
                  ? 'was answered'
                  : 'were answered'
                : `got ${some === 1 ? an(name) : unique ? `${an(name)}, no two the same` : kinds === 1 && ids.length === some ? `the same ${name}` : name === 'answer' ? 'an answer' : plural(name)}`,
          },
        ]
      : []),
    ...(twice && kinds > 1 && !looking ? [{ got: 'twice' as const, n: twice, text: `got ${an(name)} another one had` }] : []),
    ...(n('none') ? [{ got: 'none' as const, n: n('none'), text: 'found nothing left to get' }] : []),
    ...(n('no') ? [{ got: 'no' as const, n: n('no'), text: n('no') === 1 ? 'was refused' : 'were refused' }] : []),
    ...(n('broke') ? [{ got: 'broke' as const, n: n('broke'), text: 'broke the product' }] : []),
  ]
}
