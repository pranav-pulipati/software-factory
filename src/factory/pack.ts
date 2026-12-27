import type { Repo } from './git.ts'

const COMMON = new Set(
  'about above after again also another because before being below between both cannot could does doing during each every existing from give given have here into itself just keep like make more most must only option other over same shall should show shown shows some still such than that their them then there these they this those through under until used user users uses using very want what when where which while will with without work works would your change product name'.split(
    ' ',
  ),
)
const SKIP =
  /(^|\/)(node_modules|vendor|dist|build|coverage)\/|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|cargo\.lock|go\.sum|uv\.lock)$|\.(min\.\w+|map|svg|png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|zip|gz|csv|snap|sqlite|db|wasm)$/i
const TEST = /(^|\/)(tests?|spec|__tests__|examples?|fixtures)\/|[._-](test|spec)\.\w+$|(^|\/)test_/i
export const isTest = (f: string) => TEST.test(f)
export const wordsOf = (request: string) =>
  [...new Set(request.toLowerCase().match(/[a-z_][a-z0-9_-]{3,}/g) ?? [])]
    .map((x) => x.replace(/^[-_]+|[-_]+$/g, ''))
    .filter((x) => x.length > 3 && !COMMON.has(x))
    .slice(0, 14)

/** Text for people, types and tests say less about where to build than the code does. */
const weight = (f: string) =>
  TEST.test(f) ? 0.35 : /\.d\.\w?ts$|(^|\/)(typings|types)\//.test(f) ? 0.35 : /\.(md|txt|rst|html|json|ya?ml|toml)$/i.test(f) ? 0.35 : 1
/** Written by the factory from the promises, which the builder has anyway. */
const OURS = /^docs\/(PRODUCT|RUNBOOK)\.md$|^design\//
const WHOLE = 24_000,
  PART = 14_000

/**
 * What a builder would look up first: which files there are, and the ones the request is most likely about. Long files
 * are shown around the lines that match. Everything is read from a commit, so nothing on disk is trusted.
 */
export async function headStart(repo: Repo, sha: string, request: string, room = 60_000): Promise<string> {
  const files = (await repo.sizes(sha)).filter((f) => !SKIP.test(f.path)),
    score = new Map<string, number>(),
    hits = new Map<string, Map<number, number>>()
  const add = (f: string, n: number) => score.set(f, (score.get(f) ?? 0) + n)
  await Promise.all(
    wordsOf(request).map(async (w) => {
      const seen = new Map<string, number[]>()
      for (const x of (await repo.search(w, 6000)).found) {
        const at = seen.get(x.file)
        if (at) at.push(x.line)
        else seen.set(x.file, [x.line])
      }
      const rare = 1 / Math.sqrt(seen.size || 1)
      for (const [f, lines] of seen) {
        add(f, Math.min(lines.length, 8) * rare)
        const h = hits.get(f) ?? new Map<number, number>()
        hits.set(f, h)
        for (const l of lines) h.set(l, (h.get(l) ?? 0) + rare / Math.sqrt(lines.length))
      }
      for (const f of files) if (f.path.toLowerCase().includes(w)) add(f.path, 2)
    }),
  )
  const worth = (f: string) => (score.get(f) ?? 0) * weight(f),
    small = files.filter((f) => weight(f.path) === 1).reduce((n, f) => n + f.size, 0) <= room
  const code = (f: string) => (small && weight(f) === 1 ? 1 : 0),
    chosen: string[] = []
  let left = room
  for (const f of files
    .filter((x) => !OURS.test(x.path) && (worth(x.path) > 0 || code(x.path)))
    .sort((a, b) => code(b.path) - code(a.path) || worth(b.path) - worth(a.path))) {
    if (left < 1000 || chosen.length >= 20) break
    if (f.size > 2_000_000) continue
    const text = await repo.read(sha, f.path)
    if (text.includes('\0')) continue
    const whole = text.length <= Math.min(left, code(f.path) ? room : WHOLE),
      part = whole ? text : around(text, hits.get(f.path) ?? new Map(), Math.min(left, PART))
    if (!part) continue
    chosen.push(`<file path="${f.path}"${whole ? '' : ' shown="in part"'}>\n${part}${part.endsWith('\n') ? '' : '\n'}</file>`)
    left -= part.length
  }
  return `# Files, with their size in bytes\n${files
    .slice(0, 300)
    .map((f) => `${f.path} (${f.size})`)
    .join(
      '\n',
    )}${files.length > 300 ? `\nand ${files.length - 300} more` : ''}\n\n# The files this is most likely about, as they are now\nYou need not read what is shown here again.\n${chosen.join('\n')}`
}
/** The places of a long file with the best matches, in their order, each with its surroundings. */
function around(text: string, hits: Map<number, number>, room: number) {
  const lines = text.split('\n'),
    keep = new Set<number>()
  let used = 0
  for (const [l] of [...hits].sort((a, b) => b[1] - a[1])) {
    const more: number[] = []
    for (let i = Math.max(1, l - 12); i <= Math.min(lines.length, l + 18); i++) if (!keep.has(i)) more.push(i)
    const size = more.reduce((n, i) => n + lines[i - 1]!.length + 1, 0)
    if (used + size > room) continue
    for (const i of more) keep.add(i)
    used += size
  }
  let out = '',
    last = 0
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (i !== last + 1) out += `[from line ${i}]\n`
    out += lines[i - 1] + '\n'
    last = i
  }
  return out
}
