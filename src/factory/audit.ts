import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { readInside } from '../sandbox/confine.ts'

export interface Audit {
  tool: string | null
  vulnerabilities: { name: string; severity: string; title: string }[]
  sbom: object | null
  error?: string
}
type Ecosystem = 'PyPI' | 'crates.io' | 'Go' | 'npm' | 'RubyGems' | 'Packagist'
interface Package {
  ecosystem: Ecosystem
  name: string
  version: string
}

/** Every file that says what a product depends on, in any folder. Some are recognised only to say that they cannot be audited. */
const MANIFEST =
  /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|[\w.-]*requirements[\w.-]*\.txt|requirements\/[\w.-]+\.txt|pyproject\.toml|setup\.(py|cfg)|Pipfile(\.lock)?|(uv|poetry|pdm|Cargo)\.lock|Cargo\.toml|go\.mod|Gemfile(\.lock)?|composer\.(json|lock)|pom\.xml|build\.gradle(\.kts)?|mix\.exs|[^/]+\.csproj|pubspec\.yaml|Package\.swift)$/
export const isManifest = (f: string) => MANIFEST.test(f) && !/(^|\/)(node_modules|\.venv|vendor)\//.test(f)
const UNSUPPORTED: Record<string, string> = {
  'npm-shrinkwrap.json': 'use package-lock.json',
  'bun.lockb': 'use the text format, bun.lock',
  'pom.xml': 'Maven',
  'build.gradle': 'Gradle',
  'build.gradle.kts': 'Gradle',
  'mix.exs': 'Mix',
  'pubspec.yaml': 'Dart',
  'Package.swift': 'Swift',
}

/** Tables of a TOML file: name to body. Enough for manifests, which are written by hand or by known tools. */
const tables = (text: string) => {
  const out = new Map<string, string>()
  for (const m of ('[]\n' + text).matchAll(/^\[+([^\]\n]*)\]+[^\n]*\n([\s\S]*?)(?=^\[+[\w."' -]+\]+\s*(?:#.*)?$|(?![\s\S]))/gm))
    out.set(m[1]!.trim(), (out.get(m[1]!.trim()) ?? '') + m[2]!)
  return out
}
const entries = (body = '', not = /^$/) =>
  body.split('\n').some((l) => {
    const k = /^\s*["']?([\w.-]+)["']?\s*=/.exec(l)?.[1]
    return !!k && !not.test(k)
  })

/** Exact versions from the lock files below `dir`, and what is wrong with each manifest that cannot be audited. */
export function lockedPackages(dir: string): { packages: Package[]; problems: string[]; npm: string[] } {
  const packages = new Map<string, Package>(),
    problems: string[] = [],
    files: string[] = [],
    npm: string[] = []
  const walk = (d: string) => {
    for (const f of readdirSync(join(dir, d), { withFileTypes: true })) {
      const at = d ? `${d}/${f.name}` : f.name
      if (f.isDirectory()) {
        if (f.name !== '.git') walk(at)
      } else if (isManifest(at)) files.push(at)
    }
  }
  walk('')
  files.sort((a, b) => a.split('/').length - b.split('/').length)
  const text = (f: string) => readInside(dir, f).toString(),
    folder = (f: string) => f.split('/').slice(0, -1).join('/')
  const locked = new Map<string, number>() // packages found per folder and ecosystem
  const add = (f: string, ecosystem: Ecosystem, name: string, version: string) => {
    packages.set(`${ecosystem} ${name} ${version}`, { ecosystem, name, version })
    const k = `${folder(f)} ${ecosystem}`
    locked.set(k, (locked.get(k) ?? 0) + 1)
  }
  /** Whether a lock in this folder or one above it names any package. */
  const covered = (f: string, eco: Ecosystem) => {
    for (let d = folder(f); ; d = folder(d)) {
      if (locked.get(`${d} ${eco}`)) return true
      if (!d) return false
    }
  }
  const arrays = (f: string, eco: Ecosystem, own: (t: string) => boolean) => {
    for (const t of text(f)
      .split(/^\[\[package\]\]\s*$/m)
      .slice(1)) {
      const at = (k: string) => new RegExp(`^${k} = "([^"]+)"`, 'm').exec(t)?.[1],
        n = at('name'),
        v = at('version')
      if (n && v && !own(t)) add(f, eco, n, v)
    }
  }
  const json = (f: string): any => {
    try {
      return JSON.parse(text(f))
    } catch {
      problems.push(`${f} is not valid JSON`)
      return {}
    }
  }
  const python = (n: string) => n.toLowerCase().replace(/[-_.]+/g, '-')
  const wants = (f: string) => {
    const j = json(f)
    return [...Object.keys(j.dependencies ?? {}), ...Object.keys(j.devDependencies ?? {}), ...Object.keys(j.optionalDependencies ?? {})]
  }

  for (const f of files) {
    const name = f.split('/').at(-1)!
    if (/^(uv|poetry|pdm)\.lock$/.test(name)) arrays(f, 'PyPI', (t) => /^source = \{ (editable|virtual|directory) =/m.test(t))
    else if (name === 'Cargo.lock') arrays(f, 'crates.io', (t) => !/^source = "/m.test(t))
    else if (name === 'Pipfile.lock') {
      const j = json(f)
      for (const part of [j.default, j.develop])
        for (const [n, x] of Object.entries<any>(part ?? {}))
          if (/^==/.test(x.version ?? '')) add(f, 'PyPI', python(n), x.version.slice(2))
          else problems.push(`${f} has no exact version of ${n}`)
    } else if (name === 'composer.lock') {
      const j = json(f)
      for (const x of [...(j.packages ?? []), ...(j['packages-dev'] ?? [])])
        add(f, 'Packagist', x.name, String(x.version).replace(/^v/, ''))
    } else if (name === 'Gemfile.lock')
      for (const m of text(f).matchAll(/^ {4}([\w.-]+) \(([^)\s]+)\)$/gm)) add(f, 'RubyGems', m[1]!, m[2]!)
    else if (name === 'pnpm-lock.yaml')
      for (const m of text(f).matchAll(/^ {2}'?\/?((?:@[\w.-]+\/)?[\w.-]+)[@/](\d[^:(')_\s]*)[^:\n]*:/gm)) add(f, 'npm', m[1]!, m[2]!)
    else if (name === 'yarn.lock')
      for (const m of text(f).matchAll(/^"?((?:@[\w.-]+\/)?[\w.-]+)@(?!workspace:)[^\n]*:\n {2}"?version"?:? "?([^"\n]+)"?$/gm)) {
        if (!/@workspace:/.test(m[0]!.split('\n')[0]!)) add(f, 'npm', m[1]!, m[2]!)
      }
    else if (name === 'bun.lock')
      for (const m of text(f).matchAll(/^\s+"[^"\n]+": \["((?:@[\w.-]+\/)?[\w.-]+)@(\d[^"]*)"/gm)) add(f, 'npm', m[1]!, m[2]!)
    else if (/requirements/.test(f) && name.endsWith('.txt'))
      for (const raw of text(f)
        .replace(/\\\r?\n/g, ' ')
        .split(/\r?\n/)) {
        const l = raw
          .replace(/(^|\s)#.*/, '')
          .split(/\s--hash|\s*;/)[0]!
          .trim()
        if (!l || /^--(index-url|no-binary|only-binary|require-hashes|prefer-binary)\b/.test(l) || /^(-e\s+)?\.\/?$/.test(l)) continue
        const other = /^(?:-r|-c|--requirement|--constraint)[\s=]*(\S+)$/.exec(l)?.[1]
        if (other && files.includes(join(folder(f), other))) continue
        const m = /^([\w.-]+)\s*(?:\[[^\]]*\])?\s*===?\s*([\w.!+-]+)$/.exec(l)
        if (m) add(f, 'PyPI', python(m[1]!), m[2]!)
        else problems.push(`${f} does not pin an exact version: ${l.slice(0, 80)}`)
      }
    else if (name === 'go.mod') {
      const t = text(f).replace(/\/\/.*$/gm, ''),
        lines = [
          ...[...t.matchAll(/^\s*(require|replace)\s*\(([\s\S]*?)^\s*\)/gm)].flatMap((m) =>
            m[2]!.split('\n').map((l) => [m[1]!, l.trim()]),
          ),
          ...[...t.matchAll(/^\s*(require|replace)\s+([^(\s].*)$/gm)].map((m) => [m[1]!, m[2]!.trim()]),
        ]
      for (const [kind, l] of lines) {
        if (!l) continue
        const m = /^"?([^\s"]+)"?\s+v([^\s"]+)$/.exec(kind === 'replace' ? (l.split('=>')[1]?.trim() ?? '') : l)
        if (m) add(f, 'Go', m[1]!, m[2]!)
        else if (kind === 'require') problems.push(`${f} has a line that cannot be read: ${l.slice(0, 80)}`)
      }
    }
  }
  // Now the manifests that need one of those locks.
  for (const f of files) {
    const name = f.split('/').at(-1)!,
      none = (eco: string) => problems.push(`${f} has dependencies but there is no ${eco} that names them`)
    if (UNSUPPORTED[name] || name.endsWith('.csproj')) problems.push(`${f} cannot be audited (${UNSUPPORTED[name] ?? '.NET'})`)
    else if (name === 'pyproject.toml') {
      const t = tables(text(f)),
        project = t.get('project') ?? '',
        groups = [...t]
          .filter(([k]) => /^(project\.optional-dependencies|dependency-groups|tool\.pdm\.dev-dependencies)$/.test(k))
          .some(([, b]) => /=\s*\[[^\]]*["']\w/.test(b))
      const poetry =
        [...t].some(
          ([k, b]) => /^tool\.poetry\.(dependencies|dev-dependencies|group\.[^.]+\.dependencies)$/.test(k) && entries(b, /^python$/),
        ) || [...t.keys()].some((k) => /^tool\.poetry\.(dependencies|dev-dependencies)\./.test(k))
      if (
        (groups ||
          poetry ||
          /^dependencies\s*=\s*\[[^\]]*["']\w/m.test(project) ||
          /^dynamic\s*=\s*\[[^\]]*dependencies/m.test(project) ||
          /^optional-dependencies\s*=/m.test(project)) &&
        !covered(f, 'PyPI')
      )
        none('lock file')
    } else if (/^setup\.(py|cfg)$/.test(name)) {
      if (/(install|extras)_require/.test(text(f)) && !covered(f, 'PyPI')) none('lock file')
    } else if (name === 'Pipfile') {
      const t = tables(text(f))
      if ((entries(t.get('packages')) || entries(t.get('dev-packages'))) && !covered(f, 'PyPI')) none('Pipfile.lock')
    } else if (name === 'Cargo.toml') {
      if (
        [...tables(text(f))].some(([k, b]) =>
          /(^|\.)(dev-|build-)?dependencies$/.test(k) ? entries(b) : /(^|\.)(dev-|build-)?dependencies\./.test(k),
        ) &&
        !covered(f, 'crates.io')
      )
        none('Cargo.lock')
    } else if (name === 'Gemfile') {
      if (/^\s*gem\s/m.test(text(f)) && !covered(f, 'RubyGems')) none('Gemfile.lock')
    } else if (name === 'composer.json') {
      const j = json(f)
      if (
        [...Object.keys(j.require ?? {}), ...Object.keys(j['require-dev'] ?? {})].some((x) => x.includes('/')) &&
        !covered(f, 'Packagist')
      )
        none('composer.lock')
    } else if (name === 'package.json') {
      const names = wants(f),
        here = folder(f)
      if (!names.length && !files.includes(join(here, 'package-lock.json'))) continue
      if (files.includes(join(here, 'package-lock.json'))) {
        const lock = json(join(here, 'package-lock.json')),
          known = lock.packages ?? {},
          missing = names.filter((n) => !known[`node_modules/${n}`] && !lock.dependencies?.[n])
        if (missing.length) problems.push(`${join(here, 'package-lock.json')} does not cover ${missing.slice(0, 5).join(', ')}`)
        npm.push(here)
      } else {
        // A workspace is covered by the lock file of a folder above it.
        let up = here,
          found = covered(f, 'npm')
        while (up && !found) {
          up = folder(up)
          const l = join(up, 'package-lock.json')
          if (files.includes(l) && json(l).packages?.[up ? here.slice(up.length + 1) : here]) found = true
        }
        if (!found) problems.push(`${f} has no package-lock.json, so its dependencies cannot be audited`)
      }
    }
  }
  return { packages: [...packages.values()], problems: [...new Set(problems)], npm }
}

const RATE: Record<string, string> = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' }
/**
 * Asks the public OSV database about exact versions. Only names and versions of public packages are
 * sent. Runs on the host because nothing of the product is executed.
 */
export async function auditLocked(dir: string, signal?: AbortSignal, base = 'https://api.osv.dev/v1'): Promise<Audit> {
  const { packages, problems } = lockedPackages(dir),
    none: Audit = { tool: null, vulnerabilities: [], sbom: null }
  const wrong = problems.length ? problems.slice(0, 5).join('; ') + (problems.length > 5 ? `; and ${problems.length - 5} more` : '') : ''
  if (!packages.length) return wrong ? { ...none, error: wrong } : none
  const sbom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    components: packages.map((p) => ({
      type: 'library',
      name: p.name,
      version: p.version,
      purl: `pkg:${{ PyPI: 'pypi', 'crates.io': 'cargo', Go: 'golang', npm: 'npm', RubyGems: 'gem', Packagist: 'composer' }[p.ecosystem]}/${p.name}@${p.ecosystem === 'Go' ? 'v' : ''}${p.version}`,
    })),
  }
  const ask = async (path: string, body?: object): Promise<any> => {
    const r = await fetch(base + path, {
      ...(body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
      signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]),
    })
    if (!r.ok) throw new Error(`it answered ${r.status}`)
    return r.json()
  }
  try {
    const hits: { p: Package; id: string }[] = []
    for (let i = 0; i < packages.length; i += 500) {
      const part = packages.slice(i, i + 500),
        r = await ask('/querybatch', {
          queries: part.map((p) => ({ package: { name: p.name, ecosystem: p.ecosystem }, version: p.version })),
        })
      part.forEach((p, k) => {
        for (const v of r.results[k]?.vulns ?? []) hits.push({ p, id: v.id })
      })
    }
    const ids = [...new Set(hits.map((h) => h.id))].slice(0, 200),
      about = new Map<string, any>()
    for (let i = 0; i < ids.length; i += 10)
      await Promise.all(ids.slice(i, i + 10).map(async (id) => about.set(id, await ask(`/vulns/${encodeURIComponent(id)}`))))
    // The same fault often has several entries; the one with a rating speaks for all.
    const seen = new Map<string, { name: string; severity: string; title: string; rated: boolean }>()
    for (const { p, id } of hits) {
      const v = about.get(id)
      if (!v || v.withdrawn) continue
      const names = [id, ...(v.aliases ?? [])],
        key = names.map((n) => `${p.name} ${n}`),
        rate = RATE[String(v.database_specific?.severity).toUpperCase()],
        note = v.affected?.some((a: any) => a.database_specific?.informational)
      const found = {
        name: p.name,
        severity: rate ?? (note ? 'low' : 'high'),
        title: `${
          v.summary ||
          String(v.details ?? '')
            .split('\n')[0]!
            .slice(0, 160) ||
          'Known vulnerability'
        } (${id}, version ${p.version})`,
        rated: !!rate,
      }
      const old = key.map((k) => seen.get(k)).find(Boolean)
      if (old && (old.rated || !found.rated)) {
        for (const k of key) seen.set(k, old)
        continue
      }
      if (old) for (const [k, x] of seen) if (x === old) seen.set(k, found)
      for (const k of key) seen.set(k, found)
    }
    return {
      tool: 'OSV',
      sbom,
      vulnerabilities: [...new Set(seen.values())].map(({ rated: _, ...x }) => x),
      ...(wrong ? { error: wrong } : {}),
    }
  } catch (e: any) {
    signal?.throwIfAborted()
    return { tool: 'OSV', vulnerabilities: [], sbom, error: `The vulnerability database could not be asked: ${e.message}` }
  }
}
