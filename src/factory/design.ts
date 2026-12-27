import type { DesignEdit, DesignToken } from '../kernel/types.ts'

const TOKENS = /(<style id="tokens"[^>]*>)([\s\S]*?)(<\/style>)/,
  ROOT = /:root\s*\{([^}]*)\}/
const EDITS = /<style id="edits"[^>]*>([\s\S]*?)<\/style>/

export function lintPrototype(html: string): string[] {
  const out: string[] = [],
    ids = [...html.matchAll(/data-fid="([^"]*)"/g)].map((m) => m[1]!)
  if (!TOKENS.test(html) || !ROOT.test(TOKENS.exec(html)?.[2] ?? ''))
    out.push('there is no <style id="tokens"> with a :root block of custom properties')
  if (ids.length < 5) out.push('meaningful elements need data-fid attributes')
  const markup = html.replace(/<script[\s\S]*?<\/script>/g, ''),
    fixed = [...markup.matchAll(/data-fid="([^"]*)"/g)].map((m) => m[1]!)
  for (const d of new Set(fixed.filter((x, i) => fixed.indexOf(x) !== i))) out.push(`data-fid "${d}" is used more than once in the markup`)
  for (const m of html.matchAll(/(?:src|href)\s*=\s*["'](https?:)?\/\/[^"']+|@import|url\(\s*["']?(?:https?:)?\/\/[^)]+/g))
    out.push(`external request: ${m[0].slice(0, 80)}`)
  return out
}
export function readTokens(html: string): DesignToken[] {
  const root = ROOT.exec(TOKENS.exec(html)?.[2] ?? '')?.[1] ?? ''
  return [...root.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)].map((m) => {
    const value = m[2]!.trim(),
      name = m[1]!
    const kind = /^(#|rgb|hsl|oklch|oklab|color|lab|lch)/i.test(value)
      ? 'color'
      : /font|family/i.test(name) && /[a-z]/i.test(value) && !/^[\d.]+\w*$/.test(value)
        ? 'font'
        : /^-?[\d.]+(px|rem|em|%|ch|vw|vh)$/.test(value)
          ? 'size'
          : 'other'
    return { name, value, kind }
  })
}
/** Direct manipulation may set these and nothing else, with values that cannot leave their declaration. */
const PROPERTIES = new Set([
  'color',
  'background-color',
  'font-size',
  'font-weight',
  'font-family',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-align',
  'text-decoration',
  'text-transform',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'gap',
  'row-gap',
  'column-gap',
  'width',
  'height',
  'min-width',
  'max-width',
  'min-height',
  'max-height',
  'border',
  'border-width',
  'border-style',
  'border-color',
  'border-radius',
  'box-shadow',
  'opacity',
  'display',
  'flex-direction',
  'justify-content',
  'align-items',
  'align-self',
  'flex-wrap',
  'flex',
  'order',
  'grid-template-columns',
  'position',
  'top',
  'right',
  'bottom',
  'left',
  'transform',
  'z-index',
])
const safe = (v: string) => v.length < 200 && !/[;{}<>\\]|url\(|expression|@/i.test(v)
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function applyEdits(html: string, edits: DesignEdit[], tokens: Record<string, string> = {}): string {
  for (const [name, value] of Object.entries(tokens)) {
    if (!/^--[\w-]+$/.test(name) || !safe(value)) throw new Error(`The value for ${name} is not allowed`)
    let found = false
    html = html.replace(
      TOKENS,
      (_, a, css: string, z) =>
        a +
        css.replace(ROOT, (block) =>
          block.replace(new RegExp(`(${name}\\s*:\\s*)[^;}]+`), (_m, k) => {
            found = true
            return k + value
          }),
        ) +
        z,
    )
    if (!found) throw new Error(`There is no token named ${name}`)
  }
  const rules = new Map<string, Record<string, string>>()
  for (const m of (EDITS.exec(html)?.[1] ?? '').matchAll(/\[data-fid="([^"]+)"\]\s*\{([^}]*)\}/g))
    rules.set(
      m[1]!,
      Object.fromEntries(
        m[2]!
          .split(';')
          .map((d) => d.split(/:(.*)/s).map((x) => x?.trim().replace(/\s*!important$/, '')))
          .filter((d) => d[0] && d[1]) as [string, string][],
      ),
    )
  for (const e of edits) {
    if (!/^[\w-]+$/.test(e.fid) || !html.includes(`data-fid="${e.fid}"`)) throw new Error(`There is no element "${e.fid}" in the prototype`)
    const rule = rules.get(e.fid) ?? {}
    for (const [k, v] of Object.entries(e.styles)) {
      if (!PROPERTIES.has(k) || !safe(v)) throw new Error(`${k}: ${v} is not allowed`)
      if (v.trim()) rule[k] = v.trim()
      else delete rule[k]
    }
    rules.set(e.fid, rule)
    if (e.text !== undefined) {
      const re = new RegExp(`(<[^>]*data-fid="${e.fid}"[^>]*>)([^<]*)(<)`)
      if (!re.test(html))
        throw new Error(`The text of "${e.fid}" is produced by the prototype's code; describe the change in words instead`)
      html = html.replace(re, (_, a, _t, z) => a + escape(e.text!) + z)
    }
  }
  const css = [...rules]
    .filter(([, r]) => Object.keys(r).length)
    .map(
      ([f, r]) =>
        `[data-fid="${f}"] { ${Object.entries(r)
          .map(([k, v]) => `${k}: ${v} !important`)
          .join('; ')} }`,
    )
    .join('\n')
  const block = `<style id="edits">\n${css}\n</style>`
  return EDITS.test(html) ? html.replace(EDITS, () => block) : html.replace(/<\/head>/i, () => `${block}\n</head>`)
}
export const tokensCss = (html: string) =>
  `:root {\n${readTokens(html)
    .map((t) => `  ${t.name}: ${t.value};`)
    .join('\n')}\n}\n`
