import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { TaskData } from '../kernel/types.ts'
import { Part, slug } from './place.ts'

/** Runs a program of the owner in their repository, as them. */
export const host = (cwd: string, cmd: string, args: string[], timeout = 120_000) =>
  new Promise<string>((ok, no) =>
    execFile(cmd, args, { cwd, timeout, maxBuffer: 16e6 }, (e, out, err) =>
      e ? no(new Error(`${cmd} ${args[0]}: ${(err || e.message).trim().slice(0, 800)}`)) : ok(out.trim()),
    ),
  )
/** Where the owner works: their editor, their own repository, branches and pull requests. What they change there is taken in. */
export class Origin extends Part {
  /** Opens the owner's editor on the code. What is saved or committed there is taken in by \`follow\`. */
  async openEditor(p: string) {
    const editor = [process.env.FACTORY_EDITOR, '/usr/bin/code', '/usr/bin/codium', '/usr/bin/cursor', '/usr/bin/zed'].find(
      (x) => x && existsSync(x),
    )
    if (!editor) throw new Error('No editor was found. Set FACTORY_EDITOR to the program to use')
    const path = this.source(p)?.path ?? this.repo(p).path
    if (!existsSync(path)) throw new Error('There is no code yet')
    await new Promise<void>((ok, no) => {
      const c = spawn(editor, [path], { detached: true, stdio: 'ignore' })
      c.once('error', no)
      c.once('spawn', () => {
        c.unref()
        ok()
      })
    })
    return { path }
  }
  /** Puts verified work into the owner's repository as a new branch. */
  async deliverBranch(p: string, sha: string, change: string | undefined, run: string) {
    const s = this.source(p)!,
      node = change ? this.store.node(p, change) : undefined
    // The planner's title says what was done. Without a planner the change was given a name, and its task only has how the request begins.
    const tasks = this.store.nodes<TaskData>(p, 'task').filter((t) => change && t.id.startsWith(`${change}.`)),
      name = tasks.length === 1 && !(node && tasks[0]!.data.direct) ? tasks[0]!.title : (node?.title ?? 'work')
    // What goes on with a pull request goes onto its branch, unless something else would come along.
    const before = (id: string | undefined) =>
        (id ? this.store.node<{ onto?: { change: string; branch: string; url: string } }>(p, id) : undefined)?.data.onto,
      onto = before(change),
      line = new Set([change])
    for (let x = onto; x && !line.has(x.change); x = before(x.change)) line.add(x.change)
    const all = this.store.nodes<TaskData>(p, 'task'),
      mine = all.filter((t) => [...line].some((x) => x && t.id.startsWith(`${x}.`))),
      others = all.filter((t) => !mine.includes(t)).flatMap((t) => t.data.commit ?? [])
    const added = !!onto && (await this.repo(p).extend(s.path, onto.branch, sha, others)),
      branch = added ? onto.branch : await this.repo(p).send(s.path, `factory/${slug(name)}`, sha)
    // What was tried on exactly this commit, kept with the change: the product goes on, this branch does not.
    const own = new Set(mine.flatMap((t) => t.data.claims)),
      excused = this.place.excused(p),
      old = (id: string) => excused.has(id)
    const tried = this.store
      .productMap(p)
      .capabilities.flatMap((x) => x.claims)
      .filter((x) => x.evidence && (x.evidence.commit === sha || old(x.id)))
      .map((x) => ({ title: x.title, held: x.evidence!.pass, own: own.has(x.id), ...(x.evidence!.commit === sha ? {} : { before: true }) }))
    if (node)
      this.store.setStatus(
        p,
        node.id,
        node.status,
        { branch, commit: sha, tried, ...(added ? { pullRequest: onto.url } : {}) },
        'factory',
        run,
      )
    this.store.emit(p, 'change.sent', { branch, commit: sha, change: change ?? null }, 'factory', run)
  }
  /** Pushes with the owner's own git, credentials and settings. */
  async #push(p: string, branch: string, alone: boolean) {
    const at = this.source(p)!.path
    // This is the one place where git runs on the host with the repository's own settings, which can name programs.
    const programs = (
      await host(at, 'git', [
        'config',
        '--show-scope',
        '--get-regexp',
        '^(core\\.(sshcommand|gitproxy|askpass|fsmonitor)|credential\\..*|remote\\..*\\.(receivepack|vcs|proxy)|url\\..*|http\\..*|ssh\\..*)$',
      ]).catch(() => '')
    )
      .split('\n')
      .filter((l) => /^(local|worktree)\s/.test(l) && !/^\S+\s+core\.fsmonitor\s+(true|false)$/.test(l))
      .map((l) => l.replace(/^\S+\s+/, ''))
      .join('; ')
    if (programs && this.#agreed.get(p) !== programs) {
      const again = !alone && this.#shown.get(p) === programs
      if (!alone) this.#shown.set(p, programs)
      if (!again)
        throw new Error(
          `This repository has its own git settings that take effect when it pushes: ${programs.slice(0, 600)}. If you know them, create the pull request ${alone ? 'yourself once' : 'again'} to go on.`,
        )
      this.#agreed.set(p, programs)
    }
    await host(at, 'git', ['-c', 'core.hooksPath=/dev/null', 'push', '--no-verify', '-u', 'origin', branch])
  }
  async pushAgain(p: string, branch: string) {
    await this.#push(p, branch, true)
  }
  /** Pushes a delivered branch and opens a pull request with the owner's own tools and credentials. Called by the owner, or alone where they switched that on. */
  async openPullRequest(p: string, change: string, alone = false) {
    const s = this.source(p),
      node = this.store.node<{
        request: string
        branch?: string
        commit?: string
        pullRequest?: string
        issue?: { number: number }
        tried?: {
          title: string
          held: boolean
          own: boolean
          /** It did not hold when the repository came, and was not tried on this commit. */ before?: boolean
        }[]
      }>(p, change)
    if (!s || !node?.data.branch) throw new Error('That change has not been delivered as a branch')
    if (node.data.pullRequest) return { url: node.data.pullRequest }
    await this.#push(p, node.data.branch, alone)
    const tried = node.data.tried ?? [],
      line = (x: (typeof tried)[number]) =>
        `- ${x.held ? 'proven' : '**does not hold**'}: ${x.title}${x.before ? ' (this was so before the change, and was not tried again)' : ''}`,
      mine = tried.filter((x) => x.own),
      rest = tried.filter((x) => !x.own)
    const text = [
      node.data.issue ? `Closes #${node.data.issue.number}` : '',
      node.data.request,
      mine.length ? `### What this change makes true\n${mine.map(line).join('\n')}` : '',
      rest.length ? `### Everything else that was checked\n${rest.map(line).join('\n')}` : '',
      tried.length
        ? `Every "proven" line was checked from outside against a clean build of commit ${node.data.commit?.slice(0, 10)}, by a check its author did not see.`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    const url = (
      await host(s.path, 'gh', [
        'pr',
        'create',
        '--base',
        s.branch,
        '--head',
        node.data.branch,
        '--title',
        node.title.slice(0, 120),
        '--body',
        text,
      ])
    )
      .split('\n')
      .at(-1)!
    this.store.setStatus(p, change, node.status, { pullRequest: url }, 'owner')
    return { url }
  }
  /** Settings of the repository that name programs: shown to the owner, and agreed to by them. */
  #shown = new Map<string, string>()
  #agreed = new Map<string, string>()
  /** What the host says about a pull request the owner opened: merged or not, and each automated check. */
  async pullRequest(p: string, change: string) {
    const s = this.source(p),
      url = this.store.node<{ pullRequest?: string }>(p, change)?.data.pullRequest
    if (!s || !url) throw new Error('That change has no pull request')
    const out = await new Promise<string>((ok, no) =>
      execFile(
        'gh',
        ['pr', 'view', url, '--json', 'state,reviewDecision,statusCheckRollup'],
        { cwd: s.path, timeout: 30000, maxBuffer: 8e6 },
        (e, o, err) => (e ? no(new Error((err || e.message).trim().slice(0, 400))) : ok(o)),
      ),
    )
    const v = JSON.parse(out),
      checks = ((v.statusCheckRollup ?? []) as any[]).map((c) => {
        const r = String(c.conclusion || c.state || c.status || '').toUpperCase()
        return {
          name: String(c.name ?? c.context ?? 'check'),
          url: String(c.detailsUrl ?? c.targetUrl ?? ''),
          state: /^(SUCCESS|NEUTRAL|SKIPPED)$/.test(r)
            ? ('pass' as const)
            : /^(FAILURE|ERROR|CANCELLED|TIMED_OUT|ACTION_REQUIRED|STARTUP_FAILURE)$/.test(r)
              ? ('fail' as const)
              : ('running' as const),
        }
      })
    return { url, state: String(v.state).toLowerCase(), review: String(v.reviewDecision ?? '').toLowerCase(), checks }
  }
  /** Milliseconds between an owner's edit and the automatic check of it; 0 turns that off. */
  recheckAfter = 2500
  #rechecks = new Map<string, NodeJS.Timeout>()
  /** Runs the checks after the owner stops editing. No model is involved: a failure is shown, not argued about. */
  recheckSoon(p: string) {
    clearTimeout(this.#rechecks.get(p))
    if (!this.recheckAfter) return
    const t = setTimeout(() => {
      this.#rechecks.delete(p)
      if (this.closed || !this.blueprint(p)) return
      if (this.engine.runs(p).some((r) => ['running', 'queued'].includes(r.status))) return this.recheckSoon(p)
      const n = this.store.counts(p)
      if (n.stale || n.refuted) this.engine.start(p, 'verify', { quiet: true })
    }, this.recheckAfter)
    t.unref()
    this.#rechecks.set(p, t)
  }
  closed = false
  close() {
    this.closed = true
    for (const t of this.#rechecks.values()) clearTimeout(t)
  }
  /** Commits whatever the owner changed in the main work tree, for example from the terminal. */
  async adoptOwnerChanges(p: string) {
    const repo = this.repo(p)
    if (!existsSync(join(repo.path, '.git'))) return { commit: null, expired: [] as string[] }
    return repo.exclusive(async () => {
      const nested = repo.nested()
      if (nested.length) throw new Error(`Move these nested git repositories out of the project first: ${nested.join(', ')}`)
      if (!(await repo.main(['status', '--porcelain'])).trim()) return { commit: null, expired: [] as string[] }
      const before = await repo.head()
      await repo.main(['add', '-A'])
      await repo.main(['commit', '-qm', 'Changes made by the owner'], 'Owner <owner@localhost>')
      const commit = await repo.head(),
        files = await repo.changed(before, commit)
      this.store.emit(p, 'code.edited', { path: files.slice(0, 5).join(', '), commit }, 'owner')
      this.recheckSoon(p)
      return { commit, expired: this.store.expireProof(p, files, 'Changes made by the owner', 'owner') }
    })
  }
}
