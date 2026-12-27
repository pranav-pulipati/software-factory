/**
 * The checks of a product all begin alike: people sign up, a household is started. Whoever writes them keeps that in one
 * file. On record every check is whole, so that it can be read, run and handed over by itself: the setup is folded into
 * it when it is saved, and taken out again when it goes back to its author, who then puts a fault in it right once.
 */
const OPEN = '// Setup that several checks share',
  CLOSE = '// End of the shared setup'
const USES = /^import\s*\{([^}]*)\}\s*from\s*['"]\.\/(setup(?:-\d+)?\.mjs)['"];?[ \t]*$/m
const BLOCK = new RegExp(
  `^${OPEN}\\n((?:import .*\\n)*)const \\{ (.*) \\} = \\(\\(\\) => \\{\\n([^]*?)\\nreturn \\{ .* \\}\\n\\}\\)\\(\\)\\n${CLOSE}$`,
  'm',
)
const list = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)

/** A check as it is kept, from the file its author wrote. */
export function fold(source: string, read: (file: string) => string | null): string {
  const m = USES.exec(source),
    setup = m && read(m[2]!)
  if (!m || setup === null) return source
  const lines = setup.split('\n'),
    brought = lines.filter((l) => /^import\s/.test(l)),
    names = list(m[1]!),
    rest = source.replace(m[0], '\0')
  const body = lines
    .filter((l) => !/^import\s/.test(l) && !/^export\s*\{[^}]*\};?\s*$/.test(l))
    .join('\n')
    .replace(/^export\s+(?=(?:async\s+)?(?:const|let|function|class)\b)/gm, '')
    .trim()
  // What the check brings in itself is not brought in twice.
  const own = brought.filter((l) => !rest.split('\n').some((x) => x.trim() === l.trim()))
  return rest.replace('\0', () =>
    [OPEN, ...own, `const { ${names.join(', ')} } = (() => {`, body, `return { ${names.join(', ')} }`, '})()', CLOSE].join('\n'),
  )
}

/** The files an author gets back: every check with its setup beside it, and the same setup only once. */
export function unfold(checks: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {},
    setups = new Map<string, { file: string; brought: Set<string>; names: Set<string> }>()
  for (const [id, source] of Object.entries(checks)) {
    const m = BLOCK.exec(source)
    if (!m) {
      out[`${id}.mjs`] = source
      continue
    }
    const body = m[3]!,
      at = setups.get(body) ?? {
        file: setups.size ? `setup-${setups.size + 1}.mjs` : 'setup.mjs',
        brought: new Set<string>(),
        names: new Set<string>(),
      }
    setups.set(body, at)
    // The setup needs what it uses, also where a check happened to bring that in for itself.
    for (const l of source.split('\n')) if (/^import\s/.test(l)) at.brought.add(l.trim())
    for (const n of list(m[2]!)) at.names.add(n)
    out[`${id}.mjs`] = source.replace(m[0], () => `import { ${list(m[2]!).join(', ')} } from './${at.file}'`)
  }
  for (const [body, x] of setups) out[x.file] = `${[...x.brought, body, `export { ${[...x.names].join(', ')} }`].join('\n')}\n`
  return out
}

/** Checks one after the other for a reader, with a setup they share shown only where it comes first. */
export function readable(): (source: string) => string {
  const seen = new Set<string>()
  return (source) => {
    const m = BLOCK.exec(source)
    if (!m) return source
    if (seen.has(m[3]!)) return source.replace(m[0], () => `// The shared setup shown above, from which it takes ${m[2]}`)
    seen.add(m[3]!)
    return source
  }
}
