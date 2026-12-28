import { execFile, spawn } from 'node:child_process'
import { createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { clear, readInside, unlock, writeInside } from '../sandbox/confine.ts'
import type { Commit } from '../kernel/types.ts'

/** Kinds of file that are always shown and searched as text, whatever bytes they hold. */
const TEXT =
  'js mjs cjs jsx ts mts cts tsx py pyi go rs java kt c cc cpp h hpp cs rb php pl lua sh bash zsh html htm css scss vue svelte astro sql json yaml yml toml ini cfg conf env xml svg md txt'.split(
    ' ',
  )
/** Wins over every .gitattributes in the tree: contents cannot hide themselves from a diff, or be left out of or altered in an export. */
const ATTRIBUTES = `* !diff -export-ignore -export-subst -ident\n${TEXT.map((x) => `*.${x} diff\n`).join('')}`
const zero = (s: string) => s.split('\0').filter(Boolean)

/** What was put into `base` at one place to make `to`, and where; null when anything else happened. */
function insertion(base: string[], to: string[]) {
  const more = to.length - base.length
  let at = 0
  while (at < base.length && base[at] === to[at]) at++
  return more > 0 && base.slice(at).every((x, n) => x === to[at + more + n]) ? { at, added: to.slice(at, at + more) } : null
}
/** Puts words that were added to a line where the same neighbours are in another version of it; null when that is no single place. */
function amongWords(ours: string, base: string, theirs: string): string | null {
  const words = (s: string) => s.match(/\w+|\s+|[^\w\s]/g) ?? [],
    [o, b, t] = [words(ours), words(base), words(theirs)],
    put = insertion(b, t)
  if (!put) return null
  // The same addition can be read in several ways: ", b" after "a", or "b, " before "c". Each may have its neighbour here.
  const ways = [put]
  for (let { at, added } = put; at > 0 && b[at - 1] === added.at(-1);)
    ways.push({ at: --at, added: (added = [added.at(-1)!, ...added.slice(0, -1)]) })
  let best = { score: 3, text: '', only: false }
  for (const w of ways)
    for (let at = 1; at < o.length; at++) {
      let left = 0,
        right = 0
      while (left < Math.min(at, w.at) && o[at - 1 - left] === b[w.at - 1 - left]) left++
      while (at + right < o.length && w.at + right < b.length && o[at + right] === b[w.at + right]) right++
      const score = left + right + (left && right ? 1000 : 0),
        text = [...o.slice(0, at), ...w.added, ...o.slice(at)].join('')
      if (score < best.score || (score === best.score && text === best.text)) continue
      best = { score, text, only: score > best.score || !best.text }
    }
  return best.only ? best.text : null
}
/**
 * Settles a conflict between two pieces of work where this one only added something at one place: that is put in, and nothing
 * that the other one brought. Null when anything was changed or taken away, which nobody can settle by looking.
 */
export function onlyAdded(text: string): string | null {
  const out: string[] = []
  let ours: string[] | null = null,
    base: string[] | null = null,
    theirs: string[] | null = null,
    met = false
  for (const l of text.split('\n')) {
    if (/^<{7} /.test(l) && !ours) ours = []
    else if (/^\|{7}( |$)/.test(l) && ours && !base) base = []
    else if (/^={7}$/.test(l) && base && !theirs) theirs = []
    else if (/^>{7} /.test(l) && ours && base && theirs) {
      const lines = insertion(base, theirs)
      if (lines) out.push(...(lines.at ? [...ours, ...lines.added] : [...lines.added, ...ours]))
      else {
        const line = ours.length === 1 && base.length === 1 && theirs.length === 1 ? amongWords(ours[0]!, base[0]!, theirs[0]!) : null
        if (line === null) return null
        out.push(line)
      }
      ours = base = theirs = null
      met = true
    } else (theirs ?? base ?? ours ?? out).push(l)
  }
  return met && !ours ? out.join('\n') : null
}

/**
 * Git for repositories whose contents are untrusted. Git can be made to run programs named in
 * configuration, including that of repositories nested in a work tree, so it never runs on the host:
 * each command gets a sandbox that holds this repository and nothing else. The git directory is
 * always passed explicitly, hooks are off, and nested repositories are removed or refused.
 */
export class Repo {
  readonly path: string
  readonly worktrees: string
  #lock: Promise<unknown> = Promise.resolve()
  constructor(path: string, worktrees: string) {
    this.path = path
    this.worktrees = worktrees
  }

  /** Command line that runs git with only this repository in reach: no network, no home, no other files. */
  #box(args: string[], dir: string, env: Record<string, string>, binds: string[] = []) {
    const ro = ['/usr', '/etc/ld.so.cache', '/etc/alternatives'].flatMap((x) => ['--ro-bind-try', x, x])
    return [
      '--unshare-all',
      '--die-with-parent',
      '--new-session',
      '--cap-drop',
      'ALL',
      ...ro,
      '--symlink',
      'usr/bin',
      '/bin',
      '--symlink',
      'usr/lib',
      '/lib',
      '--symlink',
      'usr/lib64',
      '/lib64',
      '--proc',
      '/proc',
      '--dev',
      '/dev',
      '--tmpfs',
      '/tmp',
      '--bind',
      this.path,
      this.path,
      '--bind',
      this.worktrees,
      this.worktrees,
      ...binds,
      '--clearenv',
      ...Object.entries({
        PATH: '/usr/bin',
        HOME: '/nonexistent',
        LANG: 'C.UTF-8',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0',
        ...env,
      }).flatMap(([k, v]) => ['--setenv', k, v]),
      '--chdir',
      dir,
      '--',
      'git',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'protocol.allow=never',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.quotePath=false',
      '-c',
      'gc.auto=0',
      ...args,
    ]
  }
  #raw(args: string[], dir: string, gitDir: string, author?: string, binds?: string[]): Promise<string> {
    const [name, email] = (author ?? 'Ptah <ptah@localhost>').replace('>', '').split(' <')
    return new Promise((ok, no) =>
      execFile(
        '/usr/bin/bwrap',
        this.#box(
          args,
          dir,
          {
            GIT_DIR: gitDir,
            GIT_WORK_TREE: dir,
            GIT_AUTHOR_NAME: name!,
            GIT_AUTHOR_EMAIL: email!,
            GIT_COMMITTER_NAME: name!,
            GIT_COMMITTER_EMAIL: email!,
          },
          binds,
        ),
        { maxBuffer: 64e6, timeout: 600000, killSignal: 'SIGKILL', env: { PATH: '/usr/bin' } },
        (e, out, err) =>
          e
            ? no(
                Object.assign(new Error(`git ${args[0]}: ${(err || out || e.message).trim().slice(0, 1500)}`), {
                  stdout: out,
                  exit: e.code,
                }),
              )
            : ok(out),
      ),
    )
  }
  #guarded = false
  #guard() {
    const info = join(this.path, '.git/info'),
      f = join(info, 'attributes')
    if (this.#guarded || !existsSync(join(this.path, '.git'))) return
    mkdirSync(info, { recursive: true })
    if (!existsSync(f) || readFileSync(f, 'utf8') !== ATTRIBUTES) writeFileSync(f, ATTRIBUTES)
    this.#guarded = true
  }
  main(args: string[], author?: string) {
    this.#guard()
    return this.#raw(args, this.path, join(this.path, '.git'), author)
  }
  tree(name: string, args: string[], author?: string) {
    this.#guard()
    return this.#raw(args, this.dir(name), join(this.path, '.git/worktrees', name), author)
  }
  dir(name: string) {
    return join(this.worktrees, name)
  }

  /** Repositories inside a builder's work tree have no purpose here and could run programs through their configuration. */
  #purge(dir: string, top = true) {
    if (top) unlock(dir)
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, f.name)
      if (f.name === '.git') {
        if (!top) clear(p)
      } else if (f.isDirectory()) this.#purge(p, false)
    }
  }
  /** The owner's own nested repositories are not deleted, only reported. */
  nested(dir = this.path, top = true): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
      f.name === '.git' ? (top ? [] : [dir]) : f.isDirectory() ? this.nested(join(dir, f.name), false) : [],
    )
  }
  /** Entries that are neither files nor directories: symbolic links could point the host elsewhere, submodules are foreign code. */
  async special(ref: string) {
    return zero(await this.main(['ls-tree', '-r', '-z', ref]))
      .filter((l) => /^(120000|160000)/.test(l))
      .map((l) => {
        const [entry, ...path] = l.split('\t')
        return { path: path.join('\t'), entry: entry! }
      })
  }

  /** Serialises everything that moves `main`. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.#lock.then(fn, fn)
    this.#lock = p.catch(() => {})
    return p
  }

  async init(files: Record<string, string>) {
    if (existsSync(join(this.path, '.git'))) return
    mkdirSync(this.path, { recursive: true })
    mkdirSync(this.worktrees, { recursive: true })
    await this.main(['init', '-q', '-b', 'main', this.path])
    for (const [f, c] of Object.entries(files)) writeInside(this.path, f, c)
    await this.main(['add', '-A'])
    await this.main(['commit', '-qm', 'Start the repository'])
  }
  // ---- the owner's own repository: read when asked, and given new branches; its checkout is never touched
  #file = ['-c', 'protocol.file.allow=always']
  /** The branch checked out in a repository on this machine, and whether it has uncommitted work. */
  async inspect(source: string) {
    if (!existsSync(join(source, '.git'))) throw new Error(`${source} is not the top folder of a git repository`)
    if (!lstatSync(join(source, '.git')).isDirectory())
      throw new Error('That folder is a linked work tree. Use the main checkout of the repository')
    mkdirSync(this.path, { recursive: true })
    mkdirSync(this.worktrees, { recursive: true })
    const at = (a: string[]) => this.#raw(a, source, join(source, '.git'), undefined, ['--ro-bind', source, source])
    const branch = (
      await at(['symbolic-ref', '--short', 'HEAD']).catch(() => {
        throw new Error('That repository has no branch checked out')
      })
    ).trim()
    await at(['rev-parse', '--verify', '-q', `refs/heads/${branch}`]).catch(() => {
      throw new Error('That repository has no commits yet')
    })
    return { branch, dirty: (await at(['--no-optional-locks', 'status', '--porcelain'])).trim() !== '' }
  }
  async tip(source: string, branch: string) {
    return (
      await this.#raw(['rev-parse', `refs/heads/${branch}`], source, join(source, '.git'), undefined, [
        '--ro-bind',
        join(source, '.git'),
        join(source, '.git'),
      ])
    ).trim()
  }
  /** Identifies the uncommitted state of the main work tree; empty when it is clean. */
  async fingerprint() {
    const files = (await this.main(['--no-optional-locks', 'status', '--porcelain', '-z'])).split('\0').filter(Boolean)
    return files
      .map((f) => {
        const s = lstatSync(join(this.path, f.slice(3)), { throwIfNoEntry: false })
        return `${f}:${s?.mtimeMs}:${s?.size}`
      })
      .join('\n')
  }
  async #fetch(source: string, branch: string, to: string) {
    await this.#raw(
      [...this.#file, 'fetch', '-q', '--no-tags', '--update-head-ok', '--update-shallow', source, `+refs/heads/${branch}:${to}`],
      this.path,
      join(this.path, '.git'),
      undefined,
      ['--ro-bind', source, source],
    )
  }
  async import(source: string, branch: string) {
    // Complete only once main exists: an earlier attempt may have stopped halfway.
    if (
      existsSync(join(this.path, '.git')) &&
      (await this.main(['rev-parse', '--verify', '-q', 'main^{commit}']).then(
        () => true,
        () => false,
      ))
    )
      return
    mkdirSync(this.path, { recursive: true })
    mkdirSync(this.worktrees, { recursive: true })
    await this.main(['init', '-q', '-b', 'main', this.path])
    await this.#fetch(source, branch, 'refs/heads/main')
    await this.main(['reset', '-q', '--hard', 'main'])
  }
  /** The lines that lie between two commits, without where they are: the same work has the same ones wherever it was put. */
  async #lines(from: string, to: string) {
    const out = await this.main(['diff', '--no-renames', '--no-color', '-U0', from, to])
    return out
      .split('\n')
      .filter((l) => /^[-+]/.test(l))
      .join('\n')
  }
  /**
   * What was sent alone is the same work as here in other commits. Once the owner has merged it, git is told so, or it would see a
   * conflict with what was built on it since. A host that squashes makes one new commit of it, which is known by its lines.
   */
  async #ownBack() {
    const refs = async (...how: string[]) =>
        (await this.main(['for-each-ref', '--format=%(objectname)', ...how, 'refs/sent'])).split('\n').filter(Boolean),
      had = (sha: string) => this.main(['merge', '-q', '-s', 'ours', '--no-edit', '-m', 'Sent before', sha])
    for (const sha of await refs('--merged=upstream')) if (!(await this.holds('main', sha))) await had(sha)
    const single = (await this.main(['rev-list', '--reverse', '--first-parent', '--no-merges', '--max-count=200', 'main..upstream']))
      .split('\n')
      .filter(Boolean)
    if (!single.length) return
    const sent = new Set<string>()
    for (const sha of await refs('--no-merged=upstream')) {
      const base = await this.main(['merge-base', sha, 'upstream']).catch(() => '')
      if (base) sent.add(await this.#lines(base.trim(), sha))
    }
    sent.delete('')
    if (sent.size)
      for (const sha of single) {
        const before = await this.main(['rev-parse', '--verify', '-q', `${sha}^`]).catch(() => '')
        if (!before || !sent.has(await this.#lines(before.trim(), sha))) continue
        await this.main(['merge', '-q', '--no-edit', '-m', 'Bring in what came before', before.trim()])
        await had(sha)
      }
  }
  /** Brings in what the owner committed since. Returns the files that changed. */
  async sync(source: string, branch: string): Promise<string[]> {
    return this.exclusive(async () => {
      const before = await this.head()
      await this.#fetch(source, branch, 'refs/heads/upstream')
      try {
        await this.#ownBack()
        await this.main(['merge', '-q', '--no-edit', '-m', `Bring in ${branch}`, 'upstream'])
      } catch (e) {
        const files = zero(await this.main(['diff', '--name-only', '-z', '--diff-filter=U']))
        await this.main(['merge', '--abort']).catch(() => {})
        throw files.length
          ? new Error(
              `Your branch ${branch} and the work here changed the same lines in: ${files.join(', ')}. Merge the delivered branch into yours and commit; the rest happens by itself. If you do not want that branch, take its change back first: ptah take-back`,
            )
          : e
      }
      return this.changed(before, await this.head())
    })
  }
  /** Creates a branch in the owner's repository. Never moves one that exists, and runs none of its hooks. */
  async send(source: string, wanted: string, sha: string): Promise<string> {
    await this.main(['update-ref', `refs/sent/${sha}`, sha])
    const binds = ['--bind', join(source, '.git'), join(source, '.git')]
    // A branch called "factory" leaves no room for "factory/...".
    if (
      await this.#raw(['rev-parse', '--verify', '-q', 'refs/heads/factory'], this.path, join(source, '.git'), undefined, binds).then(
        () => true,
        () => false,
      )
    )
      wanted = wanted.replace('/', '-')
    for (let n = 1; ; n++) {
      const branch = n === 1 ? wanted : `${wanted}-${n}`
      const at = await this.#raw(
        ['rev-parse', '--verify', '-q', `refs/heads/${branch}`],
        this.path,
        join(source, '.git'),
        undefined,
        binds,
      ).then(
        (x) => x.trim(),
        () => '',
      )
      if (at === sha) return branch
      if (at) continue
      await this.#raw(
        [
          ...this.#file,
          'push',
          '-q',
          '--receive-pack=git -c core.hooksPath=/dev/null -c receive.autogc=false -c gc.auto=0 -c maintenance.auto=false receive-pack',
          join(source, '.git'),
          `${sha}:refs/heads/${branch}`,
        ],
        this.path,
        join(this.path, '.git'),
        undefined,
        binds,
      )
      return branch
    }
  }
  /** These commits alone, on top of `base`: the new commit, or null when they need what lies between. */
  async alone(name: string, base: string, commits: string[]): Promise<string | null> {
    await this.close(name)
    await this.main(['worktree', 'add', '-q', '--detach', this.dir(name), base])
    try {
      for (const c of commits)
        await this.tree(name, ['-c', 'merge.conflictStyle=diff3', 'cherry-pick', '--allow-empty', '--keep-redundant-commits', c]).catch(
          async (e) => {
            const files = zero(await this.tree(name, ['diff', '--name-only', '-z', '--diff-filter=U']))
            if (!files.length) throw e
            for (const f of files) {
              const text = onlyAdded(readInside(this.dir(name), f).toString('utf8'))
              if (text === null) throw e
              writeInside(this.dir(name), f, text)
            }
            await this.tree(name, ['add', '--', ...files.map((f) => `:(literal)${f}`)])
            await this.tree(name, ['-c', 'core.editor=true', 'cherry-pick', '--continue'])
          },
        )
      const sha = (await this.tree(name, ['rev-parse', 'HEAD'])).trim()
      // Kept under a name of its own, or git would clean it away one day.
      await this.main(['update-ref', `refs/sent/${sha}`, sha])
      return sha
    } catch {
      return null
    } finally {
      await this.close(name)
    }
  }
  /** A commit with the files of `sha` that goes on from all of `parents`. */
  async joined(sha: string, parents: string[], message: string) {
    const made = (await this.main(['commit-tree', `${sha}^{tree}`, ...parents.flatMap((x) => ['-p', x]), '-m', message])).trim()
    await this.main(['update-ref', `refs/sent/${made}`, made])
    return made
  }
  /** Which commits lie between the two, oldest first; none when one of them is not known here. */
  async between(from: string, to: string): Promise<string[]> {
    return (await this.main(['rev-list', '--reverse', '--topo-order', `${from}..${to}`]).catch(() => '')).split('\n').filter(Boolean)
  }
  /** Adds to a branch that was sent before. False when somebody else added to it, or when the work of others would come along. */
  async extend(source: string, branch: string, sha: string, others: string[]): Promise<boolean> {
    const at = await this.#raw(['rev-parse', '--verify', '-q', `refs/heads/${branch}`], this.path, join(source, '.git'), undefined, [
      '--ro-bind',
      join(source, '.git'),
      join(source, '.git'),
    ]).then(
      (x) => x.trim(),
      () => '',
    )
    if (!at) return false
    const come = await this.main(['rev-list', `${at}..${sha}`]).then(
      (x) => new Set(x.trim().split('\n')),
      () => null,
    )
    if (!come || !(await this.holds(sha, at)) || others.some((x) => come.has(x))) return false
    await this.main(['update-ref', `refs/sent/${sha}`, sha])
    if (at !== sha)
      await this.#raw(
        [
          ...this.#file,
          'push',
          '-q',
          '--receive-pack=git -c core.hooksPath=/dev/null -c receive.autogc=false -c gc.auto=0 -c maintenance.auto=false receive-pack',
          join(source, '.git'),
          `${sha}:refs/heads/${branch}`,
        ],
        this.path,
        join(this.path, '.git'),
        undefined,
        ['--bind', join(source, '.git'), join(source, '.git')],
      ).catch(() => {})
    // Git refuses a branch the owner has checked out. Then the work gets a branch of its own.
    return (
      (
        await this.#raw(['rev-parse', '--verify', '-q', `refs/heads/${branch}`], this.path, join(source, '.git'), undefined, [
          '--ro-bind',
          join(source, '.git'),
          join(source, '.git'),
        ])
      ).trim() === sha
    )
  }
  /** What matches any of the patterns, in one pass, in files of every kind. */
  async grep(patterns: string[], sha: string, files?: string[]) {
    const out = await this.main([
      'grep',
      '-a',
      '-o',
      '-n',
      '-z',
      '-P',
      ...patterns.flatMap((p) => ['-e', p]),
      sha,
      '--',
      ...(files ?? []),
    ]).catch((e) => {
      if (e.exit === 1) return ''
      throw e
    })
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [f, n, ...text] = l.split('\0')
        return { file: f!.slice(f!.indexOf(':') + 1), line: Number(n), text: text.join('\0') }
      })
  }

  async head(ref = 'main') {
    return (await this.main(['rev-parse', ref])).trim()
  }

  /** A work tree for one task, on its own branch. Keeps earlier attempts; drops uncommitted leftovers. */
  /** Whether git leaves this out of a commit. */
  ignores(name: string, path: string) {
    return this.tree(name, ['check-ignore', '-q', '--', path]).then(
      () => true,
      () => false,
    )
  }
  async open(name: string) {
    if (existsSync(this.dir(name)) && existsSync(join(this.path, '.git/worktrees', name))) {
      this.#purge(this.dir(name))
      await this.tree(name, ['reset', '-q', '--hard'])
      await this.tree(name, ['clean', '-fdq'])
    } else {
      clear(this.dir(name))
      await this.main(['worktree', 'prune'])
      const exists = await this.main(['rev-parse', '--verify', '-q', `refs/heads/task/${name}`]).then(
        () => true,
        () => false,
      )
      await this.main([
        'worktree',
        'add',
        '-q',
        ...(exists ? [this.dir(name), `task/${name}`] : ['-b', `task/${name}`, this.dir(name), 'main']),
      ])
    }
    return this.dir(name)
  }
  /** Keeps what an interrupted session left in its work tree. Returns whether there was anything. */
  async salvage(name: string): Promise<boolean> {
    if (!existsSync(this.dir(name)) || !existsSync(join(this.path, '.git/worktrees', name))) return false
    // A crash can leave git's own files half written; then the tree is made again from its last commit.
    try {
      const before = await this.head(`task/${name}`)
      return (await this.commit(name, 'Interrupted work')) !== before
    } catch {
      clear(this.dir(name))
      return false
    }
  }
  async close(name: string) {
    clear(this.dir(name))
    await this.main(['worktree', 'prune'])
    await this.main(['branch', '-D', `task/${name}`]).catch(() => {})
  }
  /** Commits everything in the work tree; returns the new head either way. */
  async commit(name: string, message: string, author?: string) {
    this.#purge(this.dir(name))
    await this.tree(name, ['add', '-A'])
    if ((await this.tree(name, ['status', '--porcelain'])).trim()) await this.tree(name, ['commit', '-qm', message], author)
    return (await this.tree(name, ['rev-parse', 'HEAD'])).trim()
  }
  /** Brings main into the task branch. Conflicts are committed with their markers for the builder to resolve. */
  async absorb(name: string): Promise<string[]> {
    try {
      await this.tree(name, ['merge', '-q', '--no-edit', 'main'])
      return []
    } catch (e) {
      const files = zero(await this.tree(name, ['diff', '--name-only', '-z', '--diff-filter=U']))
      if (!files.length) throw e
      await this.tree(name, ['add', '-A'])
      await this.tree(name, ['commit', '-qm', 'Merge main with conflicts to resolve'])
      return files
    }
  }
  /** One commit on top of `base` with the task's final tree, so that main never carries the content of rejected attempts. */
  async squash(name: string, base: string, message: string, author: string) {
    return (await this.tree(name, ['commit-tree', 'HEAD^{tree}', '-p', base, '-m', message], author)).trim()
  }
  /** Moves main to a verified commit, or returns false when main has moved on since. */
  async advance(sha: string): Promise<boolean> {
    if (
      !(await this.main(['merge-base', '--is-ancestor', 'main', sha]).then(
        () => true,
        () => false,
      ))
    )
      return false
    await this.main(['merge', '-q', '--ff-only', sha])
    return true
  }
  async commitMain(files: Record<string, string>, message: string, author?: string) {
    for (const [f, c] of Object.entries(files)) writeInside(this.path, f, c)
    await this.main(['add', '--', ...Object.keys(files)])
    if ((await this.main(['status', '--porcelain', '--', ...Object.keys(files)])).trim())
      await this.main(['commit', '-qm', message, '--', ...Object.keys(files)], author)
    return this.head()
  }
  async changed(from: string, to: string) {
    return zero(await this.main(['diff', '--name-only', '-z', '--no-renames', from, to]))
  }
  async files(ref = 'main') {
    return zero(await this.main(['ls-tree', '-r', '-z', '--name-only', ref]))
  }
  async sizes(ref = 'main'): Promise<{ path: string; size: number }[]> {
    return zero(await this.main(['ls-tree', '-r', '-l', '-z', ref])).flatMap((l) => {
      const [about, path] = l.split('\t'),
        [mode, , , size] = about!.split(/\s+/)
      return path && mode?.startsWith('100') ? [{ path, size: Number(size) }] : []
    })
  }
  async read(sha: string, file: string) {
    return this.main(['cat-file', 'blob', `${sha}:${file}`])
  }
  /** Text in the current files, found literally and without regard to case. */
  async search(text: string, limit = 300) {
    const out = await this.main(['grep', '-I', '-n', '-z', '-F', '-i', '-e', text, 'main', '--']).catch((e) => {
      if (e.exit === 1) return ''
      throw e
    })
    const all = out.split('\n').filter(Boolean)
    return {
      total: all.length,
      found: all.slice(0, limit).map((l) => {
        const [f, n, ...t] = l.split('\0')
        return { file: f!.slice(5), line: Number(n), text: t.join('\0').slice(0, 400) }
      }),
    }
  }
  /** Takes back a commit, one file of it, or one hunk of one file, as a new commit. The patch comes from git, never from the caller. */
  async undo(sha: string, file: string | undefined, hunk: number | undefined, message: string, author: string) {
    await this.main(['rev-parse', '--verify', '-q', `${sha}^`]).catch(() => {
      throw new Error('The first commit cannot be undone')
    })
    let patch = await this.main([
      'diff',
      '--binary',
      '--full-index',
      '--no-renames',
      `${sha}^`,
      sha,
      '--',
      ...(file ? [`:(literal)${file}`] : []),
    ])
    if (!patch.trim()) throw new Error('That commit did not change this')
    if (hunk !== undefined) {
      const at = [...patch.matchAll(/^@@ /gm)].map((m) => m.index)
      if (!file || !(hunk in at)) throw new Error('No such part of the change')
      patch = patch.slice(0, at[0]) + patch.slice(at[hunk], at[hunk + 1])
    }
    const f = join(this.worktrees, `undo-${process.pid}.patch`)
    writeFileSync(f, patch)
    // Applying is all or nothing, so a refusal leaves the owner's work tree as it was.
    try {
      await this.main(['apply', '-R', '--index', '--recount', f])
    } catch {
      throw new Error('Later changes touch the same lines, so this cannot be undone by itself. Ask for a change instead')
    } finally {
      rmSync(f, { force: true })
    }
    await this.main(['commit', '-qm', message], author)
    return this.head()
  }
  async diff(sha: string) {
    return this.main(['show', '--diff-merges=first-parent', '--patch', '--format=%H%n%an, %ad%n%n%B', sha])
  }
  async holds(ref: string, sha: string) {
    return this.main(['merge-base', '--is-ancestor', sha, ref]).then(
      () => true,
      () => false,
    )
  }
  /** The lines of a file, as it is at `ref`, that came with one of these commits. */
  async broughtBy(ref: string, file: string, commits: string[]): Promise<{ n: number; text: string }[]> {
    const out = await this.main(['blame', '-s', '-l', '--no-progress', ref, '--', file]).catch(() => '')
    return out.split('\n').flatMap((l) => {
      const m = /^\^?([0-9a-f]{39,40}) (?:\S+ +)??(\d+)\) ?(.*)$/.exec(l) ?? /^\^?([0-9a-f]{39,40}) .*? +(\d+)\) ?(.*)$/.exec(l)
      return m && commits.some((c) => c.startsWith(m[1]!)) ? [{ n: Number(m[2]), text: m[3]! }] : []
    })
  }
  async log(limit = 200): Promise<Commit[]> {
    const out = await this.main([
      'log',
      `-${limit}`,
      '--topo-order',
      '--diff-merges=first-parent',
      '--name-only',
      '--format=%x01%H%x02%ct%x02%an%x02%s%x02',
      'main',
    ])
    return out
      .split('\x01')
      .filter(Boolean)
      .map((c) => {
        const [sha, ts, author, subject, files] = c.split('\x02')
        return {
          sha: sha!,
          ts: Number(ts) * 1000,
          author: author!,
          subject: subject!,
          files: files!.trim().split('\n').filter(Boolean).length,
        }
      })
  }
  /** Full history as one file. */
  async bundle(to: string) {
    this.#guard()
    await new Promise<void>((ok, no) => {
      const g = spawn(
        '/usr/bin/bwrap',
        this.#box(['bundle', 'create', '-q', '-', 'main', '--tags'], this.path, { GIT_DIR: join(this.path, '.git') }),
        { env: { PATH: '/usr/bin' }, stdio: ['ignore', 'pipe', 'ignore'] },
      )
      const w = createWriteStream(to)
      g.on('error', no)
      w.on('error', no)
      g.stdout.pipe(w)
      g.on('close', (c) => {
        if (c) no(new Error('could not bundle the repository'))
      })
      w.on('close', ok)
    })
  }
  /** Writes the tree of one commit, without history, into an empty directory. */
  async export(sha: string, to: string) {
    this.#guard()
    mkdirSync(to, { recursive: true })
    await new Promise<void>((ok, no) => {
      const g = spawn('/usr/bin/bwrap', this.#box(['archive', sha], this.path, { GIT_DIR: join(this.path, '.git') }), {
        env: { PATH: '/usr/bin' },
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const x = spawn('tar', ['-x', '-C', to], { stdio: [g.stdout, 'ignore', 'ignore'] })
      x.on('error', no)
      g.on('error', no)
      x.on('close', (c) => (c ? no(new Error(`could not export ${sha}`)) : ok()))
    })
  }
}
export const safeName = (s: string) => basename(s).replace(/[^A-Za-z0-9_-]/g, '-')
