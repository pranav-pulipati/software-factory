import { mkdirSync, writeFileSync } from 'node:fs'
import { clear } from '../sandbox/confine.ts'
import { isBehaviour } from '../kernel/store.ts'
import { answers, type Gate, type IssueData, type Runtime, type TaskData } from '../kernel/types.ts'
import { all, type StepInfo } from '../engine/engine.ts'
import * as C from './contracts.ts'
import { systemFor } from './roles.ts'
import { auditCommit, harness, hash, scanSecrets, type Build } from './verify.ts'
import { isManifest } from './audit.ts'
import { Senior } from './senior.ts'
import { ownCopy, proves } from './proving.ts'
import { Cases } from './cases.ts'
import { Part, type Place, type Issue, blocking, wellBuilt, leftOut, many } from './place.ts'
import type { Origin } from './origin.ts'
import type { Checks } from './checks.ts'
import type { Tools } from './tools.ts'
import type { Own } from './own.ts'
import { harmOf } from './risk.ts'

/** As many whole sentences as fit. */
const sentences = (t: string, max: number) => {
  if (t.length <= max) return t
  const cut = t.slice(0, max),
    at = cut.search(/[.!?][^.!?]*$/)
  return at > 40 ? cut.slice(0, at + 1) : `${cut.replace(/\s+\S*$/, '')}…`
}

/** A finding is gone when its reviewer says so, and not when nobody mentions it again. */
const recheck = (x: Issue[]) =>
  x.length
    ? `\n\n# Earlier findings\nYou reported these before. Look at each in the current code, answer under \`earlier\` whether it is gone, and do not list it under issues again. Look for damage done by the fixes too.\n\n${x.map((i, n) => `## Earlier finding ${n + 1}: ${i.title}\n${i.detail}${i.file ? `\nFile: ${i.file}` : ''}`).join('\n\n')}`
    : ''
const answered = (x: Issue[]) => (o: any) =>
  x.flatMap((i, n) => (o.earlier.some((y: any) => y.number === n + 1) ? [] : [`earlier has no answer about finding ${n + 1}: ${i.title}`]))
const judged = (source: Issue['source'], before: Issue[], r: any): Issue[] => [
  ...r.issues.map((x: any) => ({ ...x, source })),
  ...before.filter(
    (x, n) => !r.earlier.some((y: any) => y.number === n + 1 && y.resolved) && !r.issues.some((y: any) => y.title === x.title),
  ),
]

/** Known weaknesses of packages that were in use before, said once: how many, and the worst packages first. */
export function inherited(all: { name: string; severity: string }[]): Issue {
  const bad = all.filter(blocking),
    of = new Map<string, number>()
  for (const v of bad.length ? bad : all) of.set(v.name, (of.get(v.name) ?? 0) + 1)
  const names = [...of].sort((a, b) => b[1] - a[1]).map(([n]) => n)
  return {
    title: 'Packages it already used have known weaknesses',
    severity: bad.length ? 'medium' : 'low',
    detail: `${all.length} known ${all.length === 1 ? 'weakness' : 'weaknesses'} in ${many(new Set(all.map((v) => v.name)).size, 'package')}, ${bad.length} of them rated high or critical. None comes from this change. Update these first: ${names.slice(0, 8).join(', ')}${names.length > 8 ? `, and ${names.length - 8} more` : ''}.`,
    source: 'audit',
  }
}

/** What stands between finished work and a release: review, security, accessibility, operability. */
export class Gates extends Part {
  private readonly origin: Origin
  private readonly checks: Checks
  private readonly tools: Tools
  private readonly own: Own
  readonly senior: Senior
  readonly cases: Cases
  constructor(place: Place, origin: Origin, checks: Checks, tools: Tools, own: Own) {
    super(place)
    this.origin = origin
    this.checks = checks
    this.tools = tools
    this.own = own
    this.senior = new Senior(place.store, place.workforce)
    this.cases = new Cases(place, tools)
  }
  /** Promises of changes that are not in the product yet. Until they are, nobody expects main to keep them. */
  coming(p: string) {
    return new Set(
      this.store
        .nodes<TaskData>(p, 'task')
        .filter((t) => t.data.direct && t.status !== 'done')
        .flatMap((t) => t.data.claims),
    )
  }
  /** What the reviewers of a first version saw last. Later they look at what changed since, and answer for what they found. */
  #looked = new Map<string, { sha: string; issues: Issue[] }>()
  forget(p: string, id: string) {
    this.senior.forget(p, id)
    this.cases.forget(p, id)
    this.#looked.delete(`${p} ${id}`)
  }
  /** What was found on a commit that is not main yet, by commit. */
  held = new Map<string, (() => void)[]>()
  gate(p: string, id: Gate['id'], commit: string, pass: boolean, summary: string, data: object, run: string, artifacts: string[] = []) {
    const held = this.held.get(commit)
    if (held) return void held.push(() => this.gate(p, id, commit, pass, summary, data, run, artifacts))
    this.store.addEvidence(
      { project: p, subject: id, kind: 'gate', commit, pass, summary, data: data as Record<string, unknown>, artifacts },
      run,
    )
  }
  /** Promises that nobody here has to answer for. They stay visible, and stop nothing. */
  arrived(p: string) {
    return this.place.excused(p)
  }
  /** Whether main is exactly the commit that passed every check and review, so that doing them again could only repeat them. */
  async asReviewed(p: string) {
    await this.origin.adoptOwnerChanges(p)
    const sha = await this.repo(p).head(),
      map = this.store.productMap(p),
      coming = this.coming(p),
      old = this.arrived(p)
    return (
      this.gates(p).every(
        (g) => !g.mandatory || (g.id === 'correctness' && old.size > 0) || (g.state === 'pass' && (g.commit === null || g.commit === sha)),
      ) &&
      map.capabilities.every((x) =>
        x.claims.every((y) => coming.has(y.id) || old.has(y.id) || (y.state === 'proven' && y.evidence?.commit === sha)),
      )
    )
  }
  /** The senior reader's findings, on record for the commit it read. */
  async read(p: string, info: StepInfo, w: Parameters<Senior['read']>[2]) {
    const before = this.store.nodes<IssueData>(p, 'issue').filter((x) => x.status === 'open' && x.data.source === 'review')
    const work = this.store.node<TaskData>(p, w.key),
      t = work?.kind === 'task' && w.base && !w.whole ? work.data : undefined
    // In a repository that others depend on, the reader also runs what was there before.
    const beside = !!t && !!this.place.source(p)?.base,
      copy = beside || proves(t) ? await ownCopy(this.place, this.tools, p, w, info, beside) : null,
      own = copy ? { ...copy, ...(beside ? { careful: true, beside } : {}) } : {}
    if (copy && beside) this.cases.lay(p, w.key, copy.dir)
    const r = await this.senior.read(
        p,
        this.repo(p),
        {
          ...w,
          ...own,
          before: before.map((x) => ({
            title: x.title,
            severity: x.data.severity,
            detail: x.data.detail,
            file: x.data.file ?? '',
            source: 'review',
          })),
        },
        info,
      ),
      left = r.found.filter((x) => !r.stops.includes(x) && !x.old)
    if (copy && beside) this.cases.keep(p, w.key, w.base!, copy.dir)
    this.gate(
      p,
      'review',
      w.sha,
      !r.stops.length,
      r.stops.length
        ? many(r.stops.length, 'finding')
        : left.length
          ? `Read; ${many(left.length, 'lesser finding')} noted`
          : sentences(r.summary, 300),
      { issues: r.found },
      info.run,
    )
    const record = () =>
      this.store.tx(() => {
        for (const x of before) if (r.gone.includes(x.title)) this.store.setStatus(p, x.id, 'fixed', {}, 'review', info.run)
        for (const x of left)
          this.store.putNode(
            p,
            { id: `issue-${hash(x.source + x.title)}`, kind: 'issue', title: x.title, status: 'open', data: x },
            x.source,
            info.run,
          )
      })
    const task = this.store.node<TaskData>(p, w.key)
    if (task?.kind === 'task') this.store.setStatus(p, task.id, task.status, { touches: r.touches })
    // A first version that is read before it is handed in is still being worked on: what is found may be gone by then.
    const held = this.held.get(w.sha)
    if (held) held.push(record)
    else if (!w.whole) record()
    return r
  }
  /** Every reviewer looks at the same commit, independently. */
  async review(
    p: string,
    info: StepInfo,
    candidate?: {
      sha: string
      dir: string
      build: string
      /** A first version is looked at by everyone, under this name. */ whole?: string
    },
  ): Promise<Issue[]> {
    const key = `${p} ${candidate?.whole}`,
      looked = candidate?.whole ? this.#looked.get(key) : undefined
    const b = this.blueprint(p)!,
      repo = this.repo(p),
      sha = candidate?.sha ?? (await repo.head()),
      surface = b.runtime.surface,
      build: Build = candidate ? { dir: candidate.build, ok: true, stages: [] } : await this.checks.buildAt(p, sha, b.runtime, info)
    if (!build.ok) {
      this.gate(p, 'build', sha, false, "The build or the product's own tests fail", { stages: build.stages }, info.run)
      return [
        {
          title: 'The product does not build or its tests fail',
          severity: 'high',
          detail: this.checks.buildFailure(build),
          source: 'scan',
        },
      ]
    }
    if (!candidate) this.gate(p, 'build', sha, true, wellBuilt(build), { stages: build.stages }, info.run)
    // A finding stays open until its reviewer says that it is gone. Not hearing of it again proves nothing: later reviews look only at what changed.
    const open = (source: Issue['source']): Issue[] =>
      candidate?.whole
        ? (looked?.issues ?? []).filter((x) => x.source === source)
        : this.store
            .nodes<IssueData>(p, 'issue')
            .filter((x) => x.status === 'open' && x.data.source === source)
            .map((x): Issue => ({
              title: x.title,
              severity: x.data.severity,
              detail: x.data.detail,
              ...(x.data.file ? { file: x.data.file } : {}),
              source,
            }))
    const again = { security: open('security'), 'design-review': open('design-review') }
    const design = this.store.node(p, 'design'),
      source = this.source(p)
    // The senior reader looks at every change with security in mind, so the specialist is called for whole versions, and
    // for a change only when an earlier finding of theirs stops releases. Everything mechanical runs always.
    const read = !candidate || again.security.some(blocking)
    // Work that passed review once is not paid for again: later reviews look at what changed since.
    const since = looked?.sha ?? this.store.lastPassed(p, 'gate', 'security') ?? (source?.base || null)
    const diff = since && since !== sha ? await repo.main(['diff', since, sha]).catch(() => '') : ''
    const scope =
      diff && diff.length < 120000
        ? `Review this change to a product. Everything before it was ${source && since === source.base ? 'there already' : 'reviewed'}: report only what the change introduces or exposes. The full code is in your workspace; follow the change into it where you need to.\n\n# The change\n\`\`\`diff\n${diff}\n\`\`\``
        : ''
    // Where only tests and documents changed since the pages were last looked at, they are what they were.
    const calm = async () =>
      !!looked && (looked.sha === sha || (await repo.changed(looked.sha, sha)).every((f) => harmOf(f, '') === 'words'))
    let audited = '',
      asked = new Set<string>()
    const groups = await all<Issue[]>([
      this.#mechanicalSecurity(p, sha, info).then((r) => {
        audited = r.audit
        return r.issues
      }),
      !read
        ? Promise.resolve(again.security)
        : this.workforce
            .run({
              project: p,
              role: 'security',
              info,
              cwd: candidate?.dir ?? repo.path,
              files: 'read',
              schema: C.REVIEW,
              system: systemFor('security'),
              prompt: `${scope || 'Review this product.'}\n\n${b.summary}\nRuntime: ${JSON.stringify(b.runtime)}${leftOut(b)}\n\n# Contract\n${b.contract}${recheck(again.security)}`,
              review: answered(again.security),
            })
            .then((r) => judged('security', again.security, r)),
      surface === 'web' ? this.accessibility(p, build.dir, b.runtime, sha, info) : Promise.resolve([]),
      answers(surface) ? this.operability(p, build.dir, b.runtime, sha, info) : Promise.resolve([]),
      // A change was read while it was tried. A first version is read as a whole, and later only what the owner or a fix changed.
      candidate
        ? Promise.resolve([])
        : this.read(p, info, {
            key: 'main',
            sha,
            base: this.store.lastPassed(p, 'gate', 'review') ?? (source?.base || null),
            dir: repo.path,
            asked: `${this.store.project(p)!.idea}\n\n${b.summary}\nFor: ${b.users}\nOut of scope: ${b.outOfScope.join('; ') || 'nothing stated'}`,
            promised: b.capabilities
              .flatMap((x) => x.claims)
              .map((x) => `- ${x.statement}`)
              .join('\n'),
            careful: true,
          }).then((r) => r.stops.map((x): Issue => ({ ...x, severity: x.severity === 'medium' ? 'high' : x.severity }))),
      surface === 'web' && (design || b.seam || !source) && (!candidate || candidate.whole)
        ? calm().then((x) =>
            x ? this.#asBefore(p, info, sha, again['design-review']) : this.#pages(p, info, sha, build.dir, again['design-review']),
          )
        : Promise.resolve(candidate ? again['design-review'] : []),
      this.own
        .look(p, info, 'work', { sha, dir: candidate?.dir ?? repo.path, build: build.dir, runtime: b.runtime, landed: !candidate })
        .then((r) => {
          asked = r.by
          return r.issues
        }),
    ])
    // Faults a repository arrived with are reported, not held against the change.
    const issues = groups
        .flat()
        .map((x) =>
          source && ['accessibility', 'scan'].includes(x.source) && x.severity !== 'critical' ? { ...x, severity: 'medium' as const } : x,
        ),
      security = issues.filter((x) => ['security', 'scan', 'audit'].includes(x.source) && blocking(x))
    this.gate(
      p,
      'security',
      sha,
      !security.length,
      security.length
        ? `${many(security.length, 'blocking finding')}`
        : `Secret scan clean; ${audited}; ${read ? 'code reviewed' : 'the change was read for security with the rest of it'}`,
      { issues: issues.filter((x) => !['design-review', 'accessibility', 'own'].includes(x.source)) },
      info.run,
    )
    if (candidate?.whole) this.#looked.set(key, { sha, issues })
    const record = () =>
        this.store.tx(() => {
          for (const o of this.store.nodes<IssueData>(p, 'issue'))
            if (
              o.status === 'open' &&
              o.data.source !== 'review' &&
              (o.data.source !== 'own' || asked.has(o.data.step ?? '')) &&
              !issues.some((x) => x.title === o.title)
            )
              this.store.setStatus(p, o.id, 'fixed', {}, 'verifier', info.run)
          issues.forEach((x) =>
            this.store.putNode(
              p,
              { id: `issue-${hash(x.source + x.title)}`, kind: 'issue', title: x.title, status: 'open', data: x },
              x.source,
              info.run,
            ),
          )
        }),
      held = this.held.get(sha)
    if (held) held.push(record)
    else {
      record()
      await this.settle(p, sha, () => {})
    }
    return issues
  }
  /** What was found when the pages were last looked at still stands, for a version whose pages are the same. */
  async #asBefore(p: string, info: StepInfo, sha: string, issues: Issue[]): Promise<Issue[]> {
    const bad = issues.filter(blocking)
    this.gate(
      p,
      'design',
      sha,
      !bad.length,
      bad.length ? `${many(bad.length, 'blocking difference')} in the design` : 'The pages are the same as when they were last looked at',
      { issues },
      info.run,
    )
    return issues
  }
  /** The pages as they are, by somebody who did not make them. */
  async #pages(p: string, info: StepInfo, sha: string, build: string, earlier: Issue[]): Promise<Issue[]> {
    const b = this.blueprint(p)!,
      design = this.store.node(p, 'design'),
      ws = this.dir(p, 'agents', `design-review-${sha.slice(0, 8)}`)
    clear(ws)
    await this.repo(p).export(sha, ws)
    const r = await this.workforce.run({
      project: p,
      role: 'design-review',
      info,
      cwd: ws,
      files: 'read',
      tools: [this.tools.shotTool(p, build, b.runtime, info, ws)],
      schema: C.REVIEW,
      system: systemFor('design-review'),
      prompt: `${design ? 'Compare the product with its approved prototype.' : 'No prototype was drawn: its designer made the pages in the product itself. So judge the pages as they are, by whether they are worth showing to somebody, whether one hand made all of them, and whether each works at both widths when it is full, empty and wrong. high: something is unreadable, cut off, overlaps, or cannot be used.'}${leftOut(b)}\n\n# Contract\n${b.contract}${recheck(earlier)}`,
      review: answered(earlier),
    })
    clear(ws)
    const issues = judged('design-review', earlier, r),
      bad = issues.filter(blocking)
    this.gate(
      p,
      'design',
      sha,
      !bad.length,
      bad.length
        ? `${many(bad.length, 'blocking difference')}${design ? ' from the approved design' : ' in the design'}`
        : sentences(r.summary, 400),
      { issues },
      info.run,
    )
    return issues
  }
  /** Asked for by the owner, for a change that waits: what is found stands beside the decision, and holds nothing back by itself. */
  async look(p: string, info: StepInfo): Promise<{ found: number }> {
    const sha = await this.repo(p).head(),
      build = await this.checks.buildAt(p, sha, this.blueprint(p)!.runtime, info)
    if (!build.ok) throw new Error(this.checks.buildFailure(build))
    const before = this.store.nodes<IssueData>(p, 'issue').filter((x) => x.status === 'open' && x.data.source === 'design-review'),
      issues = await this.#pages(
        p,
        info,
        sha,
        build.dir,
        before.map((x) => ({ ...x.data, title: x.title, source: 'design-review' })),
      )
    this.store.tx(() => {
      for (const x of before)
        if (!issues.some((y) => y.title === x.title)) this.store.setStatus(p, x.id, 'fixed', {}, 'design-review', info.run)
      for (const x of issues)
        this.store.putNode(
          p,
          { id: `issue-${hash(x.source + x.title)}`, kind: 'issue', title: x.title, status: 'open', data: x },
          x.source,
          info.run,
        )
    })
    return { found: issues.length }
  }
  async #mechanicalSecurity(p: string, sha: string, info: StepInfo): Promise<{ issues: Issue[]; audit: string }> {
    const base = this.source(p)?.base,
      touched = base ? await this.repo(p).changed(base, sha) : undefined
    const [secrets, audit] = (await all<any>([
      scanSecrets(this.repo(p), sha, touched),
      auditCommit(this.repo(p), sha, this.dir(p, 'cache-verified'), info.signal),
    ])) as [Awaited<ReturnType<typeof scanSecrets>>, Awaited<ReturnType<typeof auditCommit>>]
    if (audit.sbom) {
      mkdirSync(this.dir(p, 'evidence'), { recursive: true })
      writeFileSync(this.dir(p, 'evidence', `sbom-${sha.slice(0, 12)}.json`), JSON.stringify(audit.sbom))
    }
    const known = audit.vulnerabilities.length
    // What a repository arrived with is one thing to look at, not a hundred that hide the rest. The gate keeps the whole list.
    let old: typeof audit.vulnerabilities = []
    if (touched && !touched.some(isManifest)) {
      old = audit.vulnerabilities
      delete audit.error
    }
    const said =
      audit.error ??
      (audit.tool
        ? `${known || 'no'} known vulnerabilit${known === 1 ? 'y' : 'ies'} in dependencies${old.length ? ', none from this change' : ''}`
        : 'no third-party packages to audit')
    this.gate(
      p,
      'audit' as Gate['id'],
      sha,
      !audit.error && (!!old.length || !audit.vulnerabilities.some(blocking)),
      said,
      audit.vulnerabilities.length ? { vulnerabilities: audit.vulnerabilities } : {},
      info.run,
    )
    return {
      audit: said,
      issues: [
        ...secrets.map((x): Issue => ({ ...x, severity: 'critical', source: 'scan' })),
        ...(old.length ? [inherited(old)] : []),
        ...(old.length ? [] : audit.vulnerabilities).map((v): Issue => ({
          title: `${v.name}: ${v.title}`,
          severity: v.severity as Issue['severity'],
          detail: `Known vulnerability in ${v.name}. Update or replace it.`,
          source: 'audit',
        })),
        ...(audit.error
          ? [{ title: 'Dependencies could not be audited', severity: 'high' as const, detail: audit.error, source: 'audit' as const }]
          : []),
      ],
    }
  }
  async accessibility(p: string, dir: string, runtime: Runtime, sha: string, info: StepInfo): Promise<Issue[]> {
    const r = await harness(dir, { mode: 'accessibility', runtime }, this.dir(p, 'evidence'), info.signal),
      v: any[] = r.data.violations ?? [],
      pages = new Set<string>(r.data.pages ?? [])
    // That walk is a stranger's: it cannot sign in. The checks of the promises could, and looked around where they had been.
    for (const c of this.store.nodes(p, 'claim')) {
      const e = this.store.evidenceFor(p, c.id, 1)[0],
        around = e?.commit === sha ? (e.data.around as { pages: string[]; violations: any[] } | undefined) : undefined
      for (const x of around?.pages ?? []) pages.add(x)
      for (const x of around?.violations ?? []) if (!v.some((y) => y.id === x.id)) v.push(x)
    }
    const bad = v.filter((x) => ['serious', 'critical'].includes(x.impact)),
      ran = r.pass || (r.data.violations ?? []).length > 0,
      ok = ran && !bad.length
    this.gate(
      p,
      'accessibility',
      sha,
      ok,
      ok
        ? `No serious problem on ${many(pages.size, 'page')} at desktop and phone width`
        : bad.length
          ? `${bad[0].help} (${bad[0].path})`
          : r.message.split('\n')[0]!,
      { ...r.data, violations: v, pages: [...pages] },
      info.run,
      r.screenshot ? [r.screenshot] : [],
    )
    return ran
      ? v.map((x) => ({
          title: `${x.help} (${x.path})`,
          severity: ['serious', 'critical'].includes(x.impact) ? ('high' as const) : ('low' as const),
          detail: `axe rule ${x.id}\n${x.nodes.join('\n')}`,
          source: 'accessibility' as const,
        }))
      : [{ title: 'The accessibility check could not run', severity: 'high', detail: r.message, source: 'accessibility' }]
  }
  async operability(p: string, dir: string, runtime: Runtime, sha: string, info: StepInfo): Promise<Issue[]> {
    const r = await harness(dir, { mode: 'operability', runtime }, this.dir(p, 'evidence'), info.signal)
    this.gate(
      p,
      'operability',
      sha,
      r.pass,
      r.pass
        ? `Ready in ${r.data.startMs} ms, stops cleanly, restarts, health answers in ${r.data.healthP95Ms} ms`
        : r.message.split('\n')[0]!,
      r.data,
      info.run,
    )
    return r.pass
      ? []
      : [{ title: 'The product does not run reliably', severity: 'high', detail: `${r.message}\n${r.productLog}`, source: 'scan' }]
  }
  /** The six gates as they stand. Anything not evaluated on the current code is reported as such. */
  gates(p: string): Gate[] {
    const b = this.blueprint(p)
    if (!b) return []
    const { counts } = this.store.productMap(p),
      total = Object.values(counts).reduce((x, y) => x + y, 0),
      coming = this.coming(p),
      later = [...coming].filter((x) => this.store.claimState(p, x) !== 'proven' && this.store.node(p, x)?.status === 'active').length,
      surface = b.runtime.surface
    const view = (id: Gate['id'], mandatory: boolean): Gate => {
      const e = this.store.latestEvidence(p, 'gate', id)
      return {
        id,
        mandatory,
        state: !e || e.stale ? 'not-evaluated' : e.pass ? 'pass' : 'fail',
        ...(id === 'strength' && e ? { missed: e.data.missed as Gate['missed'] } : {}),
        detail: !e ? 'Not run yet' : e.stale ? 'The code has changed since this was last checked' : e.summary,
        commit: e?.commit ?? null,
      }
    }
    return [
      {
        id: 'correctness',
        mandatory: true,
        state: counts.refuted ? 'fail' : total && counts.proven === total - later ? 'pass' : 'not-evaluated',
        detail: `${counts.proven} of ${total} promises proven${later ? `, ${later} still being built` : ''}`,
        commit: null,
      },
      view('build', true),
      view('security', true),
      ...(surface === 'web'
        ? [
            view('accessibility', !this.source(p)),
            ...(this.store.node(p, 'design') ? [view('design', !this.store.nodes(p, 'release').length)] : []),
          ]
        : []),
      ...(answers(surface) ? [view('operability', !this.source(p))] : []),
      ...(this.store.latestEvidence(p, 'gate', 'review') ? [view('review', false)] : []),
      ...(this.store.latestEvidence(p, 'gate', 'strength') ? [view('strength', false)] : []),
    ]
  }
  /** Records results for `sha`. If main has moved on meanwhile, every proof expires at once. */
  settle(p: string, sha: string, record: () => void): Promise<boolean> {
    const repo = this.repo(p)
    return repo.exclusive(async () => {
      const changed = await repo.changed(sha, await repo.head())
      this.store.tx(() => {
        record()
        if (changed.length) this.store.expireProof(p, changed, 'The code changed while it was being checked')
      })
      return changed.some(isBehaviour)
    })
  }
}
