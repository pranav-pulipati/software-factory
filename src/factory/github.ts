import type { GitHubLink, GitHubState } from '../kernel/types.ts'
import type { Consent } from './consent.ts'
import { host, type Origin } from './origin.ts'
import { Part, type Place } from './place.ts'

/** What is remembered of a change that came from GitHub, or went there. */
export interface Abroad {
  request: string
  branch?: string
  commit?: string
  pullRequest?: string
  tried?: { title: string; held: boolean; own: boolean }[]
  issue?: { number: number; title: string; url: string; by: string }
  /** The issue in Linear that it came from. */ ticket?: {
    id: string
    name: string
    title: string
    url: string
    by: string
    /** What it was told last. */ said?: string
  }
  /** The pull request this change goes on with, and what was said there. */
  onto?: { change: string; branch: string; url: string }
  /** Changes of others, not merged yet, that its branch holds too. */ carries?: string[]
  pushed?: string
  heard?: string[]
  told?: boolean
  /** The state of the owner's branch that it was last brought up to. */ refreshed?: string
  merged?: number
  closed?: boolean
}
interface Found {
  number: number
  title: string
  body: string
  url: string
  author?: { login: string }
}
const WRITERS = new Set(['admin', 'maintain', 'write']),
  WORD = /^\/(?:ptah|factory)\b[ \t:]*/i
const quoted = (s: string) =>
  s
    .trim()
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')

/**
 * Work that comes from GitHub and goes back there: an issue with the owner's label becomes a change, the change becomes a
 * pull request with its proof, and what reviewers ask for there becomes the next piece of work on the same branch. It uses
 * the owner's own sign-in, asks and is never called, and does only what the owner switched on for that product.
 *
 * Anyone may write an issue, so its text counts only when somebody who may change the code put the label on it, and only
 * as it was then.
 */
export class GitHub extends Part {
  private readonly origin: Origin
  private readonly consent: Consent
  /** Starts a change. The factory gives this, because the parts do not know it. */
  begin: (p: string, request: string, about: Partial<Abroad>) => unknown = () => {
    throw new Error('not connected')
  }
  #seen = new Map<string, Pick<GitHubState, 'problem' | 'held' | 'at'>>()
  #names = new Map<string, string>()
  #may = new Map<string, { ok: boolean; at: number }>()
  constructor(place: Place, origin: Origin, consent: Consent) {
    super(place)
    this.origin = origin
    this.consent = consent
  }
  link(p: string): GitHubLink | null {
    return this.store.project(p)?.settings.github ?? null
  }
  #gh(p: string, args: string[]) {
    return host(this.source(p)!.path, 'gh', args, 60_000)
  }
  async #json<T>(p: string, args: string[]): Promise<T> {
    return JSON.parse(await this.#gh(p, args)) as T
  }
  async #name(p: string) {
    let n = this.#names.get(p)
    if (!n)
      this.#names.set(p, (n = (await this.#json<{ nameWithOwner: string }>(p, ['repo', 'view', '--json', 'nameWithOwner'])).nameWithOwner))
    if (!/^[\w.-]+\/[\w.-]+$/.test(n)) throw new Error('GitHub gave no name for this repository')
    return n
  }
  /** What the owner sees: whether it can be connected, what is on, and what waits. */
  async state(p: string): Promise<GitHubState> {
    const seen = this.#seen.get(p),
      link = this.link(p)
    if (!this.source(p))
      return {
        possible: false,
        repo: null,
        link,
        problem: 'Only a product that came from a repository of yours can be connected',
        held: [],
        at: null,
      }
    try {
      return {
        possible: true,
        repo: await this.#name(p),
        link,
        problem: seen?.problem ?? null,
        held: seen?.held ?? [],
        at: seen?.at ?? null,
      }
    } catch (e: any) {
      return {
        possible: false,
        repo: null,
        link,
        problem: /auth|logged/i.test(e.message)
          ? 'Sign in to GitHub first: run "gh auth login" in a terminal'
          : `GitHub does not know this repository: ${e.message.split('\n')[0].slice(0, 200)}`,
        held: [],
        at: null,
      }
    }
  }
  /** Only the owner connects a product, and says what may happen there without them. */
  async connect(p: string, want: Partial<GitHubLink> | null) {
    if (want === null) {
      this.#seen.delete(p)
      this.#save(p, undefined)
      return this.state(p)
    }
    const s = await this.state(p)
    if (!s.possible) throw new Error(s.problem!)
    const now = this.link(p) ?? { label: 'ptah', issues: false, open: false, answer: false, merge: false, since: Date.now() },
      on = (k: 'issues' | 'open' | 'answer' | 'merge') => (typeof want[k] === 'boolean' ? want[k] : now[k])
    const label = typeof want.label === 'string' && want.label.trim() ? want.label.trim().slice(0, 50) : now.label
    if (/[",\n]/.test(label)) throw new Error('A label has no quotes or commas')
    this.#save(p, {
      label,
      issues: on('issues'),
      open: on('open') || on('merge'),
      answer: on('answer'),
      merge: on('merge'),
      since: now.since,
    })
    return this.state(p)
  }
  #save(p: string, github: GitHubLink | undefined) {
    this.store.updateProject(p, { settings: { ...this.store.project(p)!.settings, github } })
  }
  /** Whether somebody may change the code. Asked again after ten minutes, since rights are taken away too. */
  async #writes(p: string, login: string | undefined) {
    if (!login || !/^[\w-]+(\[bot\])?$/.test(login)) return false
    const key = `${p} ${login}`,
      had = this.#may.get(key)
    if (had && Date.now() - had.at < 600_000) return had.ok
    const ok = WRITERS.has(
      await this.#gh(p, ['api', `repos/${await this.#name(p)}/collaborators/${login}/permission`, '--jq', '.permission']).catch((e) => {
        if (/404|not a user/i.test(e.message)) return 'none'
        throw e
      }),
    )
    this.#may.set(key, { ok, at: Date.now() })
    return ok
  }
  #changes(p: string) {
    return this.store.nodes<Abroad>(p, 'change')
  }
  /** One look at every connected product. A failure is shown there and tried again; it never stops the others. */
  async look() {
    for (const { id: p, archived, paused } of this.store.projects()) {
      const link = this.link(p)
      if (!link || archived || paused || !this.source(p) || !this.blueprint(p) || this.origin.closed) continue
      const held: GitHubState['held'] = []
      let problem: string | null = null
      try {
        if (link.issues) await this.#takeIn(p, link, held)
        await this.#bringBack(p, link)
      } catch (e: any) {
        problem = String(e.message).split('\n')[0]!.slice(0, 400)
      }
      if (problem && this.#seen.get(p)?.problem !== problem) this.store.emit(p, 'github.trouble', { error: problem })
      this.#seen.set(p, { problem, held, at: Date.now() })
    }
  }
  async #takeIn(p: string, link: GitHubLink, held: GitHubState['held']) {
    const known = new Set(this.#changes(p).flatMap((c) => (c.data.issue && !c.data.onto ? [c.data.issue.number] : [])))
    const open = await this.#json<Found[]>(p, [
      'issue',
      'list',
      '--label',
      link.label,
      '--state',
      'open',
      '--limit',
      '30',
      '--json',
      'number,title,body,url,author',
    ])
    for (const i of open.sort((a, b) => a.number - b.number)) {
      if (known.has(i.number)) continue
      const why = await this.#refused(p, link.label, i.number)
      if (why) {
        held.push({ number: i.number, title: i.title.slice(0, 200), url: i.url, why })
        continue
      }
      const by = i.author?.login ?? 'somebody'
      this.begin(p, `${i.title.trim()}\n\n${(i.body ?? '').trim().slice(0, 20_000)}`.trim(), {
        issue: { number: i.number, title: i.title.slice(0, 200), url: i.url, by },
      })
      this.store.emit(p, 'github.issue', { number: i.number, title: i.title.slice(0, 200) }, 'owner')
      // An eye on the issue says that somebody is on it, without a message to everybody who follows it.
      if (link.answer)
        await this.#gh(p, [
          'api',
          '-X',
          'POST',
          `repos/${await this.#name(p)}/issues/${i.number}/reactions`,
          '-f',
          'content=eyes',
          '--silent',
        ]).catch(() => {})
    }
  }
  /** Why an issue is not taken, or null. */
  async #refused(p: string, label: string, number: number): Promise<string | null> {
    const [owner, name] = (await this.#name(p)).split('/') as [string, string]
    const q =
      'query($o:String!,$n:String!,$i:Int!){repository(owner:$o,name:$n){issue(number:$i){lastEditedAt editor{login} timelineItems(last:50,itemTypes:[LABELED_EVENT]){nodes{... on LabeledEvent{createdAt actor{login} label{name}}}}}}}'
    const d = (await this.#json<any>(p, ['api', 'graphql', '-f', `query=${q}`, '-f', `o=${owner}`, '-f', `n=${name}`, '-F', `i=${number}`]))
      .data?.repository?.issue
    const put = (d?.timelineItems?.nodes ?? []).filter((x: any) => x?.label?.name?.toLowerCase() === label.toLowerCase()).at(-1)
    if (!put) return 'Nobody is on record for its label'
    if (!(await this.#writes(p, put.actor?.login)))
      return `${put.actor?.login ?? 'Somebody'} put the label on, and may not change this code`
    if (d.lastEditedAt && Date.parse(d.lastEditedAt) > Date.parse(put.createdAt) && !(await this.#writes(p, d.editor?.login)))
      return 'Its text was changed after the label was put on. Read it again, then take the label off and put it back'
    return null
  }
  async #bringBack(p: string, link: GitHubLink) {
    for (const c of this.#changes(p)) {
      const d = c.data
      if (d.merged || d.closed) continue
      if (
        d.issue &&
        link.answer &&
        !d.told &&
        this.engine.runs(p).some((r) => r.workflow === 'change' && r.input['change'] === c.id && r.status === 'failed')
      ) {
        await this.#gh(p, [
          'issue',
          'comment',
          String(d.issue.number),
          '--body',
          'Ptah could not finish this. The owner of this product has been told why.',
        ])
        this.store.setStatus(p, c.id, c.status, { told: true })
      }
      if (c.status !== 'delivered' || !d.branch || !d.commit) continue
      if (d.onto?.branch === d.branch) {
        if (link.open && d.pushed !== d.commit) {
          await this.origin.pushAgain(p, d.branch)
          this.store.setStatus(p, c.id, c.status, { pushed: d.commit })
        }
      } else if (link.open && !d.pullRequest && c.created >= link.since) {
        const { url } = await this.origin.openPullRequest(p, c.id, true)
        // Whoever asked looks at the first pull request, and would wait there for nothing.
        if (d.onto) await this.#gh(p, ['pr', 'comment', d.onto.url, '--body', `What was asked for here is in ${url}.`])
      }
      const now = this.store.node<Abroad>(p, c.id)!
      // The newest change on a branch speaks for all of it. An answer that got a pull request of its own speaks only for that one.
      const later = this.#changes(p).some(
        (x) => x.data.onto?.change === c.id && x.status !== 'declined' && (!x.data.branch || x.data.branch === now.data.branch),
      )
      if (now.data.pullRequest && !later) await this.#follow(p, link, now.id, now.data)
    }
  }
  /** Every change that went into the same pull request, this one first. */
  #line(p: string, id: string) {
    const all = [id]
    for (
      let x = this.store.node<Abroad>(p, id)?.data.onto?.change;
      x && !all.includes(x);
      x = this.store.node<Abroad>(p, x)?.data.onto?.change
    )
      all.push(x)
    return all
  }
  /** What happened to a pull request since the last look: what its readers ask for, and whether it can be merged. */
  async #follow(p: string, link: GitHubLink, id: string, d: Abroad) {
    const url = d.pullRequest!,
      see = () => this.#json<any>(p, ['pr', 'view', url, '--json', 'number,state,reviewDecision,reviews,comments,mergeable,headRefOid'])
    let v = await see()
    // GitHub works out whether it can be merged only when somebody asks, and says so a moment later.
    if (v.state === 'OPEN' && v.mergeable === 'UNKNOWN' && (link.open || link.merge)) {
      await new Promise((ok) => setTimeout(ok, 3000))
      v = await see()
    }
    const status = () => this.store.node(p, id)!.status
    if (v.state === 'MERGED' || v.state === 'CLOSED') {
      this.store.setStatus(p, id, status(), v.state === 'MERGED' ? { merged: Date.now() } : { closed: true })
      this.store.emit(p, v.state === 'MERGED' ? 'change.merged' : 'change.closed', { change: id, url })
      return
    }
    if (v.state !== 'OPEN') return
    const heard = new Set(d.heard ?? []),
      asks: string[] = [],
      now: string[] = []
    for (const r of (v.reviews ?? []) as any[]) {
      if (heard.has(r.id) || r.state !== 'CHANGES_REQUESTED') continue
      now.push(r.id)
      if ((await this.#writes(p, r.author?.login)) && r.body?.trim())
        asks.push(`${r.author.login} asked for changes:\n${quoted(r.body.slice(0, 8000))}`)
    }
    if (now.length)
      for (const x of await this.#json<any[]>(p, ['api', `repos/${await this.#name(p)}/pulls/${Number(v.number)}/comments?per_page=100`])) {
        const key = `line:${x.id}`
        if (heard.has(key)) continue
        now.push(key)
        if (await this.#writes(p, x.user?.login))
          asks.push(`${x.user.login}, about ${x.path}${x.line ? `, line ${x.line}` : ''}:\n${quoted(String(x.body).slice(0, 4000))}`)
      }
    // Whoever opened a pull request cannot ask for changes to it, so a comment that begins with the word does the same.
    for (const x of (v.comments ?? []) as any[])
      if (!heard.has(x.id) && WORD.test(x.body ?? '')) {
        now.push(x.id)
        if (await this.#writes(p, x.author?.login)) asks.push(`${x.author.login}:\n${quoted(x.body.replace(WORD, '').slice(0, 8000))}`)
      }
    const all = [...heard, ...now].slice(-500)
    if (now.length) this.store.setStatus(p, id, status(), { heard: all })
    if (asks.length) {
      this.begin(
        p,
        `This goes on with the change "${this.store.node(p, id)!.title}", which waits in a pull request. Its readers want this put right:\n\n${asks.join('\n\n')}`,
        { ...(d.issue ? { issue: d.issue } : {}), heard: all, onto: { change: id, branch: d.branch!, url } },
      )
      return
    }
    const base = this.source(p)!.base
    if (
      v.mergeable === 'CONFLICTING' &&
      link.open &&
      v.headRefOid === d.commit &&
      d.refreshed !== base &&
      (await this.origin.behind(p, d.commit!))
    ) {
      this.store.setStatus(p, id, status(), { refreshed: base })
      this.engine.start(p, 'refresh', { branchOf: id })
      return
    }
    if (
      !link.merge ||
      v.mergeable !== 'MERGEABLE' ||
      v.headRefOid !== d.commit ||
      /CHANGES_REQUESTED|REVIEW_REQUIRED/.test(v.reviewDecision ?? '')
    )
      return
    const checks = (await this.origin.pullRequest(p, id)).checks
    if (
      checks.some((c) => c.state !== 'pass') ||
      !d.tried?.some((x) => x.own) ||
      d.tried.some((x) => x.own && !x.held) ||
      (await this.consent.keeps(p, [...this.#line(p, id), ...(d.carries ?? [])]))
    )
      return
    const how = await this.#json<{ mergeCommitAllowed: boolean; squashMergeAllowed: boolean }>(p, [
      'repo',
      'view',
      '--json',
      'mergeCommitAllowed,squashMergeAllowed',
    ])
    await this.#gh(p, [
      'pr',
      'merge',
      url,
      how.mergeCommitAllowed ? '--merge' : how.squashMergeAllowed ? '--squash' : '--rebase',
      '--match-head-commit',
      d.commit!,
    ])
    this.store.setStatus(p, id, status(), { merged: Date.now() })
    this.store.emit(p, 'change.merged', { change: id, url, by: 'factory' })
  }
}
