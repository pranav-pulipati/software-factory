import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, renameSync, statSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { isAbsolute, join, normalize } from 'node:path'
import { promisify } from 'node:util'
import { clear, readInside } from '../sandbox/confine.ts'

/**
 * Installing the same packages again for every commit takes longer than many changes do. What an install brought is kept
 * under everything that decides its result, and only where all of that is known: anything else is installed as always.
 */
const PLAIN =
  /^\s*(?:CI=(?:1|true) )?(?:npm (?:ci|install|i)|(?:(?:npx (?:-y|--yes)|corepack) )?pnpm(?:@[\d.]+)? (?:install|i)|yarn(?: install)?|bun install)(?: --?[\w=.-]+)*\s*$/
const LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb']
/** With these an install can depend on more than is looked at here. */
const MORE = ['.pnpmfile.cjs', '.pnpmfile.mjs', '.yarn', 'patches', '.yarnrc.yml', 'node_modules']
/** The same, said in pnpm-workspace.yaml. */
const ELSEWHERE = /(?:file|link|portal|patch):|patched|pnpmfile|configDep|inject|storeDir|modulesDir|virtualStore/i
/** Only sets up git hooks, which nothing here has a use for. */
const HOOKS = /^(?:husky(?: install)?|lefthook install|simple-git-hooks)$/
const RUNS = ['preinstall', 'install', 'postinstall', 'preprepare', 'prepare', 'postprepare', 'dependencies']
const DAY = 24 * 3600e3
const copy = (from: string, to: string) => promisify(execFile)('cp', ['-a', '--reflink=auto', '-T', '--', from, to])
const real = (path: string) => {
  try {
    return lstatSync(path)
  } catch {
    return undefined
  }
}

const DEPS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions']
/** What a package.json says about the packages an install brings, or null when more than that decides. */
function says(text: string, many: boolean): Record<string, unknown> | null {
  const { version: _, description: __, scripts, ...m } = JSON.parse(text)
  if (RUNS.some((s) => scripts?.[s] && !HOOKS.test(scripts[s]))) return null
  const away = many ? /"(?:file|link|portal|patch):|":"\.{0,2}\// : /"(?:file|link|portal|workspace|patch):|":"\.{0,2}\//
  return DEPS.some((k) => away.test(JSON.stringify(m[k] ?? {}))) ? null : m
}
/** Every folder below `dir` with a package.json, the first one itself (''). Links are not followed. Null when there are too many to look at. */
function members(dir: string): string[] | null {
  const found: string[] = []
  let looked = 0
  const walk = (at: string, deep: number): boolean => {
    for (const e of readdirSync(join(dir, at), { withFileTypes: true })) {
      if (++looked > 50_000) return false
      if (e.isFile() && e.name === 'package.json') found.push(at)
      if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git' && deep < 8 && !walk(join(at, e.name), deep + 1)) return false
    }
    return found.length <= 500
  }
  return walk('', 0) ? found.sort() : null
}
/** A key that begins like this stands for a repository of several packages, each with a node_modules of its own. */
export const MANY = 'many-'

/** What decides which packages an install brings, or null when that is not certain. Reads files of a builder. */
export function installKey(dir: string, install: string): string | null {
  try {
    if (!PLAIN.test(install) || MORE.some((f) => real(join(dir, f)))) return null
    const text = readInside(dir, 'package.json').toString('utf8'),
      space = real(join(dir, 'pnpm-workspace.yaml')) ? readInside(dir, 'pnpm-workspace.yaml').toString('utf8') : '',
      many = !!space || !!JSON.parse(text).workspaces
    if (ELSEWHERE.test(space)) return null
    const at = many ? members(dir) : ['']
    if (!at) return null
    const all = at.map((d) => [d, says(readInside(dir, join(d, 'package.json')).toString('utf8'), many)] as const)
    // Which commands a member brings depends on its files too.
    if (all.some(([d, m]) => !m || (d && m.bin))) return null
    const files = [...LOCKS, '.npmrc', '.yarnrc', '.node-version', '.nvmrc', 'bunfig.toml', 'pnpm-workspace.yaml']
      .filter((f) => real(join(dir, f)))
      .map((f) => [f, readInside(dir, f).toString('base64')])
    const hash = createHash('sha256')
      .update(JSON.stringify([process.version, install.trim(), many ? all : all[0]![1], files]))
      .digest('hex')
      .slice(0, 24)
    return many ? MANY + hash : hash
  } catch {
    return null
  }
}
/** Links that lead out of the place would bring what is there at another time. */
const staysInside = (dir: string, at: string) =>
  readdirSync(join(dir, at), { withFileTypes: true }).every((e) => {
    if (!e.isSymbolicLink()) return true
    const to = readlinkSync(join(dir, at, e.name))
    return !isAbsolute(to) && !normalize(join(at, to)).startsWith('..')
  })
/** Without a lock file newer versions may have come out, so those are asked for again after a day. */
const fresh = (at: string) => {
  const t = real(at)?.mtimeMs
  return t !== undefined && Date.now() - t < (LOCKS.some((f) => existsSync(join(at, 'was-locked', f))) ? 7 : 1) * DAY
}

/** Puts the packages of an earlier install into `dir`, with the lock files it wrote unless not wanted. False when there are none for exactly this. */
export async function lendPackages(store: string, key: string | null, dir: string, locks = true): Promise<boolean> {
  const at = key && join(store, key)
  if (!at || !fresh(at)) return false
  try {
    await copy(join(at, 'node_modules'), join(dir, 'node_modules'))
    if (key!.startsWith(MANY) && real(join(at, 'members'))?.isDirectory())
      for (const n of readdirSync(join(at, 'members'))) {
        const to = join(dir, decodeURIComponent(n))
        if (real(to)?.isDirectory()) await copy(join(at, 'members', n), join(to, 'node_modules'))
      }
    if (locks)
      for (const f of LOCKS)
        if (real(join(at, f))?.isFile()) {
          clear(join(dir, f))
          await copy(join(at, f), join(dir, f))
        }
    return true
  } catch {
    clear(join(dir, 'node_modules'))
    return false
  }
}
/** Keeps what an install brought, before anything else has run on it. `locked` are the lock files the commit itself has. */
export async function keepPackages(store: string, key: string | null, dir: string, locked: string[]) {
  if (!key || !real(join(dir, 'node_modules'))?.isDirectory()) return
  const at = join(store, key),
    part = `${at}.part-${randomUUID().slice(0, 6)}`
  try {
    const more = key.startsWith(MANY) ? members(dir)!.filter((d) => d && real(join(dir, d, 'node_modules'))?.isDirectory()) : []
    if (!['', ...more].every((d) => staysInside(dir, join(d, 'node_modules')))) return
    mkdirSync(join(part, 'was-locked'), { recursive: true })
    await copy(join(dir, 'node_modules'), join(part, 'node_modules'))
    if (more.length) mkdirSync(join(part, 'members'))
    for (const d of more) await copy(join(dir, d, 'node_modules'), join(part, 'members', encodeURIComponent(d)))
    for (const f of LOCKS) if (real(join(dir, f))?.isFile()) await copy(join(dir, f), join(part, f))
    for (const f of locked) mkdirSync(join(part, 'was-locked', f))
    clear(at)
    renameSync(part, at)
    const all = readdirSync(store)
      .filter((f) => !f.includes('.part-'))
      .sort((a, b) => statSync(join(store, b)).mtimeMs - statSync(join(store, a)).mtimeMs)
    for (const f of all.slice(3)) clear(join(store, f))
  } catch {
    clear(part)
  } // it is only a saving
}
export const locksOf = (dir: string) => LOCKS.filter((f) => real(join(dir, f))?.isFile())
