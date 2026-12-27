import { auditLocked, isManifest, lockedPackages, type Audit } from './audit.ts'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { availableParallelism, freemem, tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { ReelStep, Runtime } from '../kernel/types.ts'
import { clear, readInside, readUntrusted, writeInside } from '../sandbox/confine.ts'
import { exec, sh } from '../sandbox/sandbox.ts'
import { gather } from './crowd.ts'
import { answersFor, failedTests, type Tried, onlyThese, ran } from './suite.ts'
import type { Repo } from './git.ts'
import { installKey, keepPackages, lendPackages, locksOf } from './packages.ts'

export interface HarnessResult {
  pass: boolean
  failed?: 'assertion' | 'error' | 'timeout' | 'crash'
  message: string
  stack?: string
  /** The last answers over HTTP before it failed, with the headers as they were sent. */ answers?: string[]
  data: Record<string, any>
  notes: string[]
  pageErrors: string[]
  productLog: string
  screenshot: string | null
  /** What the check did, step by step, for a person to watch. */
  reel?: Step[]
  /** The pages that could be reached after a walk, each photographed once. */
  round?: { path: string; title: string; frame: string; /** What stands on it, line by line. */ lines: string[] }[]
  /** The pictures that were asked for, in their order. */
  images?: { png: Buffer | null; said: string }[]
  /** It stopped at a comparison only because the product tells more than was asked for: which fields, and where in the check. */
  more?: { fields: string[]; line: number; column: number }
  /** How long it ran, waiting for its turn not included. */
  ms?: number
}
/**
 * A check that wants a list or an object to be exactly so breaks when the product learns to say more. If each new field is
 * one that the contract names now and did not name before, that single comparison may allow it. Anything else may be a leak.
 */
export function outgrown(source: string, r: Pick<HarnessResult, 'more'>, before: string, now: string): string | null {
  const m = r.more,
    names = (text: string, f: string) => text.split(/[^\w$]+/).includes(f)
  if (!m || !Array.isArray(m.fields) || !m.fields.length) return null
  if (!m.fields.every((f) => typeof f === 'string' && names(now, f) && !names(before, f) && !names(source, f))) return null
  const lines = source.split('\n'),
    line = lines[m.line - 1],
    at = m.column - 1
  if (line?.slice(at, at + 6) !== 'equal(') return null
  lines[m.line - 1] = `${line.slice(0, at)}includes(${line.slice(at + 6)}`
  return lines.join('\n')
}
export type Step = ReelStep
export interface Shot {
  path?: string
  file?: string
  width?: number
  dark?: boolean
  full?: boolean
  script?: string
}
export interface Job {
  mode: 'check' | 'shot' | 'walk' | 'accessibility' | 'operability'
  runtime: Runtime
  source?: string
  nullProduct?: boolean
  /** The version released before this one, for checks of an upgrade. */ previous?: { dir: string; runtime: Runtime } | undefined
  timeoutMs?: number
  /** Keep a recording for people to watch. */ record?: boolean
  /** Count which lines of the product run. */ reach?: boolean
  /** Photograph every kind of page that can be reached from where the walk ends. */ round?: boolean
  /** Examine the pages the check went through for accessibility, except these kinds, which are done. */ examined?: string[]
  path?: string
  file?: string
  width?: number
  height?: number
  full?: boolean
  dark?: boolean
  script?: string
  /** Several pictures at once, and what to do in the product before them. */ shots?: Shot[]
  setup?: string | undefined
  /** What somebody did on the page so far, by the names on the screen, and how much it is enlarged for them. */ acts?: {
    do: string
    on: string
    text?: string
  }[]
  zoom?: number | undefined
}
const HARNESS = join(import.meta.dirname, 'harness.mjs'),
  REACH = join(import.meta.dirname, 'reach.mjs')
export const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16)

/** Runs one harness job against a built product. The directory is an in-memory overlay: nothing leaks between runs. */
/** Checks share the machine, except those that must run alone. First come, first served, so nobody waits for ever. */
export class Turns {
  #running = 0
  #alone = false
  #queue: { alone: boolean; go: () => void; at: number }[] = []
  #patience: number
  /** How long one that needs the machine to itself lets others go first. */
  constructor(patience = 90_000) {
    this.#patience = patience
  }
  #next() {
    while (!this.#alone && this.#queue.length) {
      // It goes when nothing else waits, or when it has waited long enough: then the others wait for it.
      const alone = this.#queue.findIndex((x) => x.alone),
        due = alone >= 0 && Date.now() - this.#queue[alone]!.at >= this.#patience,
        i = due ? alone : this.#queue.findIndex((x) => !x.alone),
        n = i < 0 ? alone : i,
        x = this.#queue[n]!
      if (x.alone && this.#running) return
      this.#queue.splice(n, 1)
      this.#running++
      this.#alone = x.alone
      x.go()
    }
  }
  async take<T>(alone: boolean, work: () => Promise<T>): Promise<T> {
    await new Promise<void>((go) => {
      this.#queue.push({ alone, go, at: Date.now() })
      this.#next()
    })
    try {
      return await work()
    } finally {
      this.#running--
      if (alone) this.#alone = false
      this.#next()
    }
  }
}
const turns = new Turns()
/** How many checks this machine can run beside each other, three at least. One with a browser takes two threads and about a gigabyte; one without mostly waits. */
export const sideBySide = (pages = true) =>
  Math.max(
    3,
    Math.min(pages ? 8 : 12, Math.floor(availableParallelism() * (pages ? 0.5 : 0.75)), Math.floor(freemem() / (pages ? 1.2e9 : 4e8))),
  )
/** A check that measures speed says so itself. */
export const runsAlone = (source?: string) => /^\s*export\s+const\s+alone\s*=\s*true\b/m.test(source ?? '')
/** Runs one check against a build. Every check of every project goes through here. */
export const harness = (dir: string, job: Job, evidenceDir: string, signal?: AbortSignal, alone = false) =>
  turns.take(alone || runsAlone(job.source), async (): Promise<HarnessResult> => {
    const at = Date.now(),
      r = await run(dir, job, evidenceDir, signal)
    return { ...r, ms: Date.now() - at }
  })
async function run(dir: string, job: Job, evidenceDir: string, signal?: AbortSignal): Promise<HarnessResult> {
  const { source, previous, ...rest } = job,
    nonce = randomUUID(),
    tmp = mkdtempSync(join(tmpdir(), 'factory-check-')),
    out = join(tmp, 'out')
  try {
    mkdirSync(out)
    writeFileSync(join(tmp, 'check.mjs'), source ?? '')
    const timeoutMs = job.timeoutMs ?? 60000
    const r = await exec(
      {
        workspace: dir,
        mode: 'scratch',
        browser: true,
        out,
        memoryMb: 3072,
        env: {
          PATH: '/opt/node/bin:/usr/bin',
          JOB: JSON.stringify({ ...rest, ...(previous ? { previous: previous.runtime } : {}), nonce, timeoutMs }),
        },
        mounts: {
          '/opt/factory/harness.mjs': HARNESS,
          ...(job.reach ? { '/opt/factory/reach.mjs': REACH } : {}),
          '/opt/factory/check.mjs': join(tmp, 'check.mjs'),
          ...(previous ? { '/previous': previous.dir } : {}),
        },
      },
      ['/opt/node/bin/node', '/opt/factory/harness.mjs'],
      { timeoutMs: timeoutMs + 50000, signal },
    )
    const line = r.code === 0 ? r.output.split('\n').findLast((l) => l.startsWith(`@@${nonce}`)) : undefined
    if (!line)
      return {
        pass: false,
        failed: 'crash',
        message: `The check did not report a result (exit ${r.code}).\n${r.output.slice(-2000)}`,
        data: {},
        notes: [],
        pageErrors: [],
        productLog: '',
        screenshot: null,
      }
    const res = JSON.parse(readUntrusted(join(out, 'result.json')).toString('utf8'))
    let screenshot: string | null = null
    if (res.screenshot) {
      const png = readUntrusted(join(out, 'screenshot.png'))
      if (png.toString('latin1', 1, 4) !== 'PNG') throw new Error('the screenshot is not an image')
      screenshot = `${randomUUID()}.png`
      mkdirSync(evidenceDir, { recursive: true })
      writeFileSync(join(evidenceDir, screenshot), png)
    }
    const images =
      job.shots && Array.isArray(res.data?.shots)
        ? job.shots.map((_, i) => {
            const x = res.data.shots[i],
              said = String(x?.said ?? '').slice(0, 900)
            try {
              const png = readUntrusted(join(out, `shot-${i}.png`))
              return { png: x?.name && png.toString('latin1', 1, 4) === 'PNG' ? png : null, said }
            } catch {
              return { png: null, said }
            }
          })
        : undefined
    return {
      ...res,
      ...(images ? { images } : {}),
      ...(job.round ? { round: keepRound(res.data?.round, out, evidenceDir) } : {}),
      screenshot,
      reel: keepReel(res.reel, out, evidenceDir),
    }
  } finally {
    clear(tmp)
  }
}

/** A picture the sandbox took, kept under a name of our own, or nothing where it is not one. */
function keepJpeg(file: string, evidenceDir: string): string | null {
  try {
    const jpg = readUntrusted(file)
    if (jpg.length > 2e6 || jpg[0] !== 0xff || jpg[1] !== 0xd8 || jpg[2] !== 0xff) return null
    const name = `${randomUUID()}.jpg`
    mkdirSync(evidenceDir, { recursive: true })
    writeFileSync(join(evidenceDir, name), jpg)
    return name
  } catch {
    return null
  }
}
function keepRound(round: unknown, out: string, evidenceDir: string): NonNullable<HarnessResult['round']> {
  return (Array.isArray(round) ? round.slice(0, 12) : []).flatMap((x: any) => {
    if (typeof x?.path !== 'string' || !/^t\d{1,2}\.jpg$/.test(x.frame)) return []
    const frame = keepJpeg(join(out, x.frame), evidenceDir)
    return frame
      ? [
          {
            path: x.path.slice(0, 200),
            title: String(x.title ?? '').slice(0, 80),
            frame,
            lines: Array.isArray(x.lines) ? x.lines.slice(0, 600).map((l: unknown) => String(l).slice(0, 300)) : [],
          },
        ]
      : []
  })
}
const KINDS = new Set(['open', 'click', 'type', 'choose', 'press', 'run', 'ask', 'restart', 'hold', 'end'])
/** The sandbox wrote this, so it is taken apart and put together again: known fields, short texts, real pictures. */
function keepReel(reel: unknown, out: string, evidenceDir: string): Step[] {
  if (!Array.isArray(reel)) return []
  const text = (v: unknown, n: number) => (typeof v === 'string' && v ? v.slice(0, n) : undefined),
    num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  const kept = new Map<string, string>()
  return gather(
    reel.slice(0, 1201).flatMap((x: any, i) => {
      if (!x || !KINDS.has(x.kind)) return []
      let frame: string | undefined
      if (typeof x.frame === 'string' && kept.has(x.frame)) frame = kept.get(x.frame)
      else if (typeof x.frame === 'string' && /^f\d{1,2}\.jpg$/.test(x.frame)) {
        frame = keepJpeg(join(out, x.frame), evidenceDir) ?? undefined
        if (frame) kept.set(x.frame, frame)
      } // a step without its picture is still a step
      const box =
        Array.isArray(x.box) && x.box.length === 4 && x.box.every((n: unknown) => num(n) !== undefined) ? (x.box as number[]) : undefined
      const step: Step = {
        kind: x.kind,
        at: num(x.at) ?? i,
        what: text(x.what, 420),
        value: text(x.value, 700),
        code: num(x.code),
        output: text(x.output, 1300),
        saw: text(x.saw, 400),
        wanted: text(x.wanted, 400),
        ...(x.failed === true ? { failed: true } : {}),
        box,
        frame,
      }
      return [JSON.parse(JSON.stringify(step)) as Step]
    }),
  )
}

/** An independent copy of a build; instant where the file system can share blocks. */
export const copyTree = (from: string, to: string) => promisify(execFile)('cp', ['-a', '--reflink=auto', '-T', '--', from, to])

/** Tests that failed at times in earlier builds of this product. */
function remembered(root: string, except: string): Set<string> {
  const out = new Set<string>()
  if (!existsSync(root)) return out
  for (const f of readdirSync(root))
    if (f.endsWith('.json') && join(root, f) !== `${except}.json`)
      try {
        for (const s of (JSON.parse(readFileSync(join(root, f), 'utf8')) as Build).stages)
          for (const x of s.unsteady?.split('\n') ?? []) if (x) out.add(x)
      } catch {}
  return out
}
export interface Build {
  dir: string
  ok: boolean
  stages: {
    name: string
    command: string
    code: number
    ms: number
    output: string
    /** Tests that failed at times, or on the version before too, and so say nothing about this commit. */ unsteady?: string
  }[]
}

/**
 * Builds one commit from a clean export: the same directory is later verified and released, so what
 * was tested is what ships. Results are kept per commit. The product's own tests run on a copy, so that they leave nothing
 * behind in what ships, and so that `built` can begin the checks beside them; it is not called when the build fails.
 */
export async function buildCommit(
  repo: Repo,
  sha: string,
  runtime: Runtime,
  root: string,
  cache: string,
  signal?: AbortSignal,
  built?: (dir: string) => void,
  before?: string,
): Promise<Build> {
  // The commands are part of the identity: the same commit built differently is a different build.
  const dir = join(root, `${sha.slice(0, 16)}-${hash(JSON.stringify([runtime.install, runtime.build, runtime.test])).slice(0, 6)}`),
    record = `${dir}.json`
  if (existsSync(record)) {
    const had = JSON.parse(readFileSync(record, 'utf8')) as Build
    if (had.stages.every((s) => !s.code || s.name === 'test')) built?.(dir)
    return had
  }
  const work = `${dir}.part-${randomUUID().slice(0, 6)}`,
    stages: Build['stages'] = []
  const tested = `${work}-test`,
    old = `${work}-before`
  await repo.export(sha, work)
  try {
    const stage = async (name: string, command: string, workspace: string, registries = false) => {
      if (!command.trim()) return true
      const r = await sh(
        { workspace, mode: 'write', cache, registries, browser: name === 'test', memoryMb: 4096, env: { DATA_DIR: '/tmp/data' } },
        `mkdir -p /tmp/data; ${command}`,
        { timeoutMs: 600000, signal },
      )
      stages.push({ name, command, code: r.code, ms: r.ms, output: r.output.slice(-6000) })
      return !r.code
    }
    const suite = async (workspace: string, env: Record<string, string> = {}): Promise<Tried & { ms: number; output: string }> => {
      const r = await sh(
        { workspace, mode: 'write', cache, browser: true, memoryMb: 4096, env: { DATA_DIR: '/tmp/data', ...env } },
        // The sandbox asks for plain output. Projects that test their own colours fail then, through no fault of theirs.
        `mkdir -p /tmp/data; unset NO_COLOR; ${runtime.test}`,
        { timeoutMs: 600000, signal },
      )
      return { code: r.code, ms: r.ms, output: r.output, failed: failedTests(r.output) }
    }
    // The version before, built with the same commands. When that cannot be done, nothing is compared.
    const earlier = async () => {
      if (!before || before === sha) return undefined
      const had = join(root, `${before.slice(0, 16)}-${dir.slice(-6)}`)
      if (existsSync(had) && existsSync(`${had}.json`)) await copyTree(had, old)
      else {
        await repo.export(before, old)
        for (const c of [runtime.install, runtime.build])
          if (
            c.trim() &&
            (
              await sh({ workspace: old, mode: 'write', cache, registries: c === runtime.install, memoryMb: 4096 }, c, {
                timeoutMs: 600000,
                signal,
              })
            ).code
          )
            return undefined
      }
      return suite(old)
    }
    // The same packages as for an earlier commit are taken from there.
    const packages = join(root, '../packages'),
      key = installKey(work, runtime.install),
      locked = locksOf(work),
      at = Date.now()
    const install = async () => {
      if (await lendPackages(packages, key, work)) {
        stages.push({
          name: 'install',
          command: runtime.install,
          code: 0,
          ms: Date.now() - at,
          output: 'Nothing that decides which packages are installed has changed, so they are the ones of an earlier install.',
        })
        return true
      }
      const ok = await stage('install', runtime.install, work, true)
      if (ok) await keepPackages(packages, key, work, locked)
      return ok
    }
    if ((await install()) && (await stage('build', runtime.build, work))) {
      if (runtime.test.trim()) await copyTree(work, tested)
      if (!existsSync(dir)) renameSync(work, dir)
      built?.(dir)
      // It takes a turn like a check does, so that a check that measures speed is not disturbed by it.
      if (runtime.test.trim()) {
        const first = await turns.take(false, () => suite(tested)),
          tries = [first]
        let blamed: Set<string> | null = new Set(),
          past: Tried | undefined
        // Tests that failed at times before are known, and are tried by themselves with the machine to themselves. Anything else is repeated whole.
        const known = remembered(root, dir),
          names0 = [...first.failed],
          few = first.code && names0.length && names0.every((x) => known.has(x)) ? onlyThese(names0, first.output) : null
        const once = few ? await turns.take(true, () => suite(tested, few)) : null,
          cleared = !!once && !once.code && ran(names0, once.output)
        if (cleared) tries.push(once)
        else if (first.code) {
          // Repeated with nothing of ours beside it but the version before, which so has the same conditions.
          const [again, was] = (await turns.take(true, () => Promise.all([suite(tested), earlier()] as const))) as [
            typeof first,
            Tried | undefined,
          ]
          tries.push(again)
          past = was
          blamed = answersFor(tries, past)
          // Different tests failed each time: that is what luck looks like, so it gets a last try alone.
          if (blamed?.size && [...first.failed].some((x) => !again.failed.has(x))) {
            tries.push(await turns.take(true, () => suite(tested)))
            blamed = answersFor(tries, past)
          }
        }
        const last = cleared ? first : tries.at(-1)!,
          bad = !!last.code && (!blamed || blamed.size > 0),
          names = [...new Set(tries.flatMap((t) => [...t.failed]))].filter((x) => !blamed?.has(x))
        stages.push({
          name: 'test',
          command: runtime.test,
          code: bad ? last.code : 0,
          ms: first.ms,
          output: last.output.slice(-6000),
          ...(names.length || (first.code && !bad) ? { unsteady: names.join('\n') || first.output.slice(-2000) } : {}),
        })
      }
    }
    const build = { dir, ok: stages.every((s) => s.code === 0), stages }
    if (!existsSync(dir)) renameSync(work, dir)
    // An install can fail because a registry was unreachable, which says nothing about this commit.
    if (stages.at(-1)?.name !== 'install' || build.ok) writeFileSync(record, JSON.stringify(build))
    else clear(dir)
    return build
  } finally {
    clear(work)
    clear(tested)
    clear(old)
  }
}
/** Removes builds that are old, not among the newest and not in `keep`. Recent ones may be in use by another task. */
export function pruneBuilds(root: string, keep: string[], newest = 4) {
  if (!existsSync(root)) return
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.includes('.part-'))
    .map((d) => d.name)
    .sort((a, b) => statSync(join(root, b)).mtimeMs - statSync(join(root, a)).mtimeMs)
  for (const d of dirs.filter(
    (d, i) => i >= newest && Date.now() - statSync(join(root, d)).mtimeMs > 2 * 3600e3 && !keep.some((k) => k.startsWith(d.slice(0, 16))),
  )) {
    clear(join(root, d))
    rmSync(join(root, `${d}.json`), { force: true })
  }
}

const SECRETS: [string, RegExp][] = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Stripe live key', /\b[rs]k_live_[0-9A-Za-z]{20,}/],
]
/** Scans a whole commit, or only the given files of it. */
export async function scanSecrets(repo: Repo, sha: string, files?: string[]) {
  const out: { title: string; detail: string; file: string }[] = []
  const batches = files ? Array.from({ length: Math.ceil(files.length / 500) }, (_, i) => files.slice(i * 500, i * 500 + 500)) : [undefined]
  for (const b of batches)
    for (const x of await repo.grep(
      SECRETS.map(([, re]) => re.source),
      sha,
      b?.map((f) => `:(literal)${f}`),
    ))
      for (const [name, re] of SECRETS)
        if (re.test(x.text)) out.push({ title: `Possible ${name} in ${x.file}`, detail: `Line ${x.line}`, file: x.file })
  return out
}
/**
 * Known vulnerabilities and a bill of materials of one commit. The manifests come from the commit and
 * not from a built directory, where the product's own commands could have changed them.
 */
export async function auditCommit(repo: Repo, sha: string, cache: string, signal?: AbortSignal): Promise<Audit> {
  const dir = mkdtempSync(join(tmpdir(), 'factory-manifests-'))
  try {
    for (const f of (await repo.files(sha)).filter(isManifest)) writeInside(dir, f, await repo.read(sha, f))
    return await auditDependencies(dir, cache, signal)
  } finally {
    clear(dir)
  }
}
export async function auditDependencies(dir: string, cache: string, signal?: AbortSignal): Promise<Audit> {
  const locked = auditLocked(dir, signal),
    all: Audit[] = []
  for (const d of lockedPackages(dir).npm) all.push(await auditNpm(dir, d, cache, signal))
  all.push(await locked)
  const error = all
      .map((x) => x.error)
      .filter(Boolean)
      .join('; '),
    first = all.find((x) => x.sbom)?.sbom
  return {
    tool: [...new Set(all.map((x) => x.tool).filter(Boolean))].join(' and ') || null,
    vulnerabilities: all.flatMap((x) => x.vulnerabilities),
    sbom: first ? { ...first, components: all.flatMap((x) => (x.sbom as { components?: object[] } | null)?.components ?? []) } : null,
    ...(error ? { error } : {}),
  }
}
async function auditNpm(root: string, folder: string, cache: string, signal?: AbortSignal): Promise<Audit> {
  // Only the two manifests are looked at, in an empty directory: nothing the product installed or configured can answer for npm.
  const clean = mkdtempSync(join(tmpdir(), 'factory-manifests-'))
  for (const f of ['package.json', 'package-lock.json']) writeFileSync(join(clean, f), readInside(root, folder ? `${folder}/${f}` : f))
  const box = {
    workspace: clean,
    mode: 'scratch' as const,
    cache,
    registries: true,
    out: mkdtempSync(join(tmpdir(), 'factory-audit-')),
    env: { PATH: '/opt/node/bin:/usr/bin' },
  }
  try {
    await sh(
      box,
      'npm audit --json > /out/audit.json 2>/out/err; npm sbom --sbom-format cyclonedx --package-lock-only > /out/sbom.json 2>/dev/null; true',
      { timeoutMs: 90000, signal },
    )
    const read = (f: string) => {
      try {
        return JSON.parse(readUntrusted(join(box.out, f), 60e6).toString())
      } catch {
        return null
      }
    }
    const a = read('audit.json'),
      sbom = read('sbom.json')
    if (!a?.vulnerabilities)
      return {
        tool: 'npm audit',
        vulnerabilities: [],
        sbom,
        error: `npm audit gave no result: ${String(a?.message ?? a?.error?.summary ?? 'unknown')}`,
      }
    return {
      tool: 'npm audit',
      sbom,
      vulnerabilities: Object.values<any>(a.vulnerabilities).map((v) => ({
        name: v.name,
        severity: v.severity === 'moderate' ? 'medium' : v.severity,
        title: v.via.map((x: any) => x.title ?? x).join('; '),
      })),
    }
  } finally {
    clear(box.out)
    clear(clean)
  }
}
