import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { TaskData } from '../kernel/types.ts'
import type { StepInfo } from '../engine/engine.ts'
import { Part, slug } from './place.ts'

/** Runs a program of the owner in their repository, as them. */
export const host = (cwd: string, cmd: string, args: string[], timeout = 120_000) =>
  new Promise<string>((ok, no) =>
    execFile(cmd, args, { cwd, timeout, maxBuffer: 16e6 }, (e, out, err) =>
      e ? no(new Error(`${cmd} ${args[0]}: ${(err || e.message).trim().slice(0, 800)}`)) : ok(out.trim()),
    ),
  )
interface Tried {
  title: string
  held: boolean
  own: boolean
  before?: boolean
}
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
  /** Builds a commit and tries every requirement on it, without a record in the product. The factory gives this. */
  tryAt: (p: string, sha: string, info: StepInfo) => Promise<{ passed: string[]; failed: string[] } | null> = async () => null
  /** Work alone, on top of `base` and tried as it is there; null when it needs more than that. `on`: the branch it goes on with, which is then a merge. */
  async #apart(
    p: string,
    name: string,
    base: string,
    commits: string[],
    own: Set<string>,
    others: { data: TaskData }[],
    info: StepInfo,
    on?: { tip: string; message: string },
  ): Promise<{ sha: string; tried: Tried[] } | null> {
    const repo = this.repo(p),
      alone = await repo.alone(name, base, commits),
      sha = alone && on ? await repo.joined(alone, [on.tip, base], on.message) : alone,
      r = sha ? await this.tryAt(p, sha, info) : null,
      known = this.place.excused(p),
      elsewhere = new Set(others.flatMap((t) => t.data.claims).filter((id) => !own.has(id))),
      title = (id: string) => this.store.node(p, id)!.title
    if (!sha || !r || !r.failed.every((id) => elsewhere.has(id) || known.has(id))) return null
    return {
      sha,
      tried: [
        ...r.passed.map((id) => ({ title: title(id), held: true, own: own.has(id) })),
        ...r.failed.filter((id) => !elsewhere.has(id)).map((id) => ({ title: title(id), held: false, own: own.has(id), before: true })),
      ],
    }
  }
  /** Whether a delivered branch lacks commits that the owner's branch has by now. */
  async behind(p: string, commit: string) {
    const base = this.source(p)!.base
    return !!base && !(await this.repo(p).holds(commit, base))
  }
  /**
   * Brings a pull request up to date that conflicts with what was merged since: its own work is put on the owner's branch as it is
   * now, tried there, and added to the pull request as an ordinary merge. Nothing is forced, and nothing is pushed that does not hold.
   */
  async refresh(p: string, change: string, info: StepInfo): Promise<{ commit: string | null }> {
    const s = this.source(p)!,
      repo = this.repo(p),
      node = this.store.node<{ branch: string; commit: string }>(p, change)!,
      { branch, commit } = node.data,
      changes = this.store.nodes<{ branch?: string; merged?: number }>(p, 'change'),
      line = changes.filter((c) => c.data.branch === branch),
      all = this.store.nodes<TaskData>(p, 'task'),
      tasks = all.filter((t) => line.some((c) => t.id.startsWith(`${c.id}.`))),
      commits = (await repo.between(s.base, 'main')).filter((c) => tasks.some((t) => t.data.commit === c)),
      own = new Set(tasks.flatMap((t) => t.data.claims)),
      others = all.filter((t) => !tasks.includes(t))
    // Whoever added something to the branch themselves is not overruled.
    if (!commits.length || (await repo.tip(s.path, branch).catch(() => '')) !== commit) return { commit: null }
    const on = { tip: commit, message: `Bring in ${s.branch}` },
      name = `refresh-${change}`
    let r = await this.#apart(p, name, s.base, commits, own, others, info, on),
      carries: string[] = []
    if (!r) {
      // It needs work that is not merged yet either: what came before it goes along, as it did when the branch was sent.
      const held = await repo.between(s.base, commits.at(-1)!),
        merged = new Set(changes.filter((c) => c.data.merged).flatMap((c) => [c.id, c.data.branch ?? ''])),
        open = changes.filter((c) => !merged.has(c.id) && !merged.has(c.data.branch ?? '-') && c.status === 'delivered'),
        along = others.filter((t) => open.some((c) => t.id.startsWith(`${c.id}.`)) && held.includes(t.data.commit ?? '')),
        rest = others.filter((t) => !along.includes(t)),
        both = held.filter((c) => commits.includes(c) || along.some((t) => t.data.commit === c))
      if (along.length) r = await this.#apart(p, name, s.base, both, own, rest, info, on)
      carries = [...new Set(along.map((t) => t.id.split('.')[0]!))]
    }
    if (!r || !(await repo.extend(s.path, branch, r.sha, []))) return { commit: null }
    await this.pushAgain(p, branch)
    this.store.setStatus(p, change, node.status, { commit: r.sha, tried: r.tried, pushed: r.sha, carries }, 'factory', info.run)
    this.store.emit(p, 'change.refreshed', { branch, commit: r.sha, change }, 'factory', info.run)
    return { commit: r.sha }
  }
  /**
   * Puts verified work into the owner's repository as a branch. Where other work came in between that is not part of it, this
   * work alone is put on what it belongs to and tried again there. Only when it does not hold by itself do the others come along,
   * and then they are named.
   */
  async deliverBranch(p: string, sha: string, change: string | undefined, info: StepInfo) {
    const s = this.source(p)!,
      repo = this.repo(p),
      node = change ? this.store.node(p, change) : undefined
    // The planner's title says what was done. Without a planner the change was given a name, and its task only has how the request begins.
    const all = this.store.nodes<TaskData>(p, 'task'),
      tasks = all.filter((t) => change && t.id.startsWith(`${change}.`)),
      name = tasks.length === 1 && !(node && tasks[0]!.data.direct) ? tasks[0]!.title : (node?.title ?? 'work')
    // What goes on with a pull request goes onto its branch, unless something else would come along.
    const before = (id: string | undefined) =>
        (id ? this.store.node<{ onto?: { change: string; branch: string; url: string } }>(p, id) : undefined)?.data.onto,
      onto = before(change),
      line = new Set([change])
    for (let x = onto; x && !line.has(x.change); x = before(x.change)) line.add(x.change)
    const mine = all.filter((t) => [...line].some((x) => x && t.id.startsWith(`${x}.`))),
      others = all.filter((t) => !mine.includes(t)),
      theirs = others.flatMap((t) => t.data.commit ?? []),
      own = new Set(mine.flatMap((t) => t.data.claims)),
      known = this.place.excused(p)
    let added = !!onto && (await repo.extend(s.path, onto.branch, sha, theirs)),
      carries: string[] = [],
      tried: Tried[] | null = null
    if (!added) {
      const base = onto ? await repo.tip(s.path, onto.branch).catch(() => '') : s.base,
        come = base ? await repo.between(base, sha) : [],
        with_ = others.filter((t) => t.data.commit && come.includes(t.data.commit)),
        commits = come.filter((c) => tasks.some((t) => t.data.commit === c))
      if (commits.length && (onto || with_.length)) {
        const apart = await this.#apart(p, `alone-${change}`, base, commits, own, with_, info)
        if (apart) {
          sha = apart.sha
          tried = apart.tried
          added = !!onto && (await repo.extend(s.path, onto.branch, sha, []))
        }
      }
      if (!tried) carries = [...new Set(with_.map((t) => t.id.split('.')[0]!))].filter((id) => !line.has(id))
    }
    const branch = added ? onto!.branch : await repo.send(s.path, `ptah/${slug(name)}`, sha)
    // What was tried on exactly this commit, kept with the change: the product goes on, this branch does not.
    tried ??= this.store
      .productMap(p)
      .capabilities.flatMap((x) => x.claims)
      .filter((x) => x.evidence && (x.evidence.commit === sha || known.has(x.id)))
      .map((x) => ({
        title: x.title,
        held: x.evidence!.pass,
        own: own.has(x.id),
        ...(x.evidence!.commit === sha ? {} : { before: true }),
      }))
    if (node)
      this.store.setStatus(
        p,
        node.id,
        node.status,
        {
          branch,
          commit: sha,
          tried,
          carries,
          along: carries.map((id) => this.store.node(p, id)?.title ?? id),
          ...(added ? { pullRequest: onto!.url } : {}),
        },
        'factory',
        info.run,
      )
    this.store.emit(p, 'change.sent', { branch, commit: sha, change: change ?? null }, 'factory', info.run)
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
        along?: string[]
        onto?: { url: string }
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
      node.data.onto ? `This goes on with ${node.data.onto.url}.` : '',
      node.data.along?.length
        ? `It does not work without other work that is not merged yet, so this branch holds that too: ${node.data.along.map((t) => `"${t}"`).join(', ')}.`
        : '',
      mine.length ? `### What this change makes true\n${mine.map(line).join('\n')}` : '',
      // What still holds is one line, unless something in it does not.
      rest.length
        ? `<details${rest.some((x) => !x.held) ? ' open' : ''}>\n<summary>Everything else that was checked: ${rest.filter((x) => x.held).length} of ${rest.length} proven</summary>\n\n${rest.map(line).join('\n')}\n\n</details>`
        : '',
      tried.length
        ? `Every "proven" line was checked from outside against a clean build of commit ${node.data.commit?.slice(0, 10)}, by a check its author did not see.`
        : '',
      this.store.project(p)?.settings.github
        ? 'To have something put right here, ask for changes in a review, or write a comment that begins with `/ptah`.'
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
