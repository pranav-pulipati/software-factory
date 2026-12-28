import { statSync } from 'node:fs'
import type { Store } from '../kernel/store.ts'
import { brief } from '../kernel/text.ts'
import type { Engine } from '../engine/engine.ts'
import type {
  ReelStep,
  Attention,
  Blueprint,
  BriefData,
  ClaimTrace,
  IssueData,
  Phase,
  ProjectCard,
  ProductMap,
  ProjectView,
  Question,
  ReleaseData,
  Role,
  TaskData,
  AgentSession,
  WorkRun,
  WorkView,
} from '../kernel/types.ts'
import { NO_CONNECTION } from '../agents/provider.ts'
import type { Factory } from '../factory/factory.ts'
import { LIMIT } from '../factory/workforce.ts'
import type { Operations } from '../ops/operations.ts'

export interface Deps {
  store: Store
  engine: Engine
  factory: Factory
  ops: Operations
}
/** Work that goes on next to delivery and does not change where the product stands. */
const BESIDE = ['round', 'talk', 'look', 'design', 'design-try', 'strength', 'reach', 'exam', 'deploy', 'refresh']
const OPEN = ['queued', 'running', 'waiting', 'parked']

export function attention({ store, engine, factory }: Deps, p: string): Attention[] {
  const out: Attention[] = [],
    runs = engine.runs(p)
  for (const r of runs) {
    if (r.status === 'waiting' && r.waitingFor?.startsWith('answers:')) {
      const n = store.nodes(p, 'question').filter((q) => q.status === 'open').length
      out.push({
        kind: 'questions',
        title: `${n} question${n === 1 ? '' : 's'} to answer`,
        detail: 'Your answers decide what gets built. Each has a recommended answer.',
        run: r.id,
        since: r.updated,
      })
    }
    if (r.status === 'waiting' && r.waitingFor?.startsWith('blueprint:')) {
      const broken = (store.node<any>(p, 'proposal')?.data.broken ?? []) as string[]
      out.push({
        kind: 'approve-blueprint',
        title: broken.length ? 'This change alters what the product already has to do' : 'The blueprint is ready for your approval',
        detail: broken.length ? broken.join(' ') : 'Read what the product will do before it is built.',
        run: r.id,
        node: 'proposal',
        since: r.updated,
      })
    }
    if (r.status === 'waiting' && r.waitingFor?.startsWith('release:'))
      out.push({
        kind: 'approve-release',
        title: store.node(p, String(r.input['change']))?.title ?? 'A change',
        detail: 'is ready, and waits for your yes',
        run: r.id,
        node: String(r.input['change']),
        since: r.updated,
      })
    if (r.status === 'parked')
      out.push({
        kind: 'parked',
        title: r.error?.startsWith(NO_CONNECTION)
          ? 'Work is paused until the connection is back'
          : r.error?.startsWith(LIMIT)
            ? 'Work is paused at your spending limit'
            : 'Work is paused until the model plan has capacity',
        detail: r.error ?? '',
        run: r.id,
        since: r.updated,
      })
  }
  const design = store.node(p, 'design')
  if (design?.status === 'draft' && factory.asks(p, 'design'))
    out.push({
      kind: 'approve-design',
      title: 'The design is ready for your approval',
      detail: 'Try the prototype, change what you like, then approve it.',
      node: 'design',
      since: design.updated,
    })
  // Only the newest run of a kind matters: an old failure that later work resolved needs nobody.
  const newest = runs.find((r) => !BESIDE.includes(r.workflow))
  if (newest?.status === 'failed' && !store.setting<string[]>('left', []).includes(newest.id))
    out.push({
      kind: 'failed',
      title: 'Work stopped and needs your guidance',
      detail: newest.error ?? '',
      run: newest.id,
      since: newest.updated,
    })
  const d = runs.find((r) => r.workflow === 'design')
  if (d?.status === 'failed')
    out.push({ kind: 'failed', title: 'The design change did not work', detail: d.error ?? '', run: d.id, since: d.updated })
  for (const i of store.nodes(p, 'incident'))
    if (i.status === 'open')
      out.push({
        kind: 'incident',
        title: i.title,
        detail: String((i.data as any).action ?? 'Recovery is under way'),
        node: i.id,
        since: i.created,
      })
  return out
}
export function phase({ store, engine, ops }: Deps, p: string): Phase {
  const runs = engine.runs(p),
    run = runs.find((r) => OPEN.includes(r.status) && !BESIDE.includes(r.workflow))
  if (run) {
    const keys = engine
        .steps(run.id)
        .filter((s) => s.status === 'running' || run.status !== 'running')
        .map((s) => s.key),
      at = (x: string) => keys.some((k) => k.startsWith(x))
    if (run.waitingFor?.startsWith('blueprint:')) return 'blueprint'
    if (run.waitingFor === 'design') return 'design'
    if (at('release') || run.workflow === 'verify') return run.workflow === 'verify' ? 'reviewing' : 'releasing'
    if (at('review')) return 'reviewing'
    if (at('task') || at('fix')) return 'building'
    if (at('design')) return 'design'
    if (at('checks')) return 'building'
    if (run.workflow === 'import') return 'discovery'
    return at('blueprint') || at('plan') || run.workflow !== 'create' ? 'blueprint' : 'discovery'
  }
  const out = ops.live(p)
  if (out) return out.data.url && !ops.url(p) ? 'stopped' : 'live'
  return runs[0]?.status === 'failed' || runs[0]?.status === 'cancelled' ? 'stopped' : 'idle'
}
/** What is happening, as a sentence, from the running steps. */
export function activity(d: Deps, p: string): string | null {
  if (d.store.project(p)!.paused) return 'Paused'
  const run = d.engine.runs(p).find((r) => r.status === 'running')
  return run ? steps(d, p, run.id) : null
}
/** What is happening in one piece of work, in words. */
function steps({ store, engine }: Deps, p: string, run: string): string {
  const say = (k: string) => {
    const [a, id, b, n] = k.split(':'),
      title = id ? store.node(p, id)?.title : undefined
    if (a === 'task')
      return b === 'build'
        ? `Building \u201c${title}\u201d${Number(n) > 1 ? `, attempt ${n}` : ''}`
        : `Checking \u201c${title}\u201d independently`
    const words: Record<string, string> = {
      import: 'Copying your repository',
      commands: 'Trying the build again after your commits',
      survey: 'Reading the code and finding out what it does',
      prove: 'Trying what the code is supposed to do',
      interview: 'Working out what to ask you',
      research: 'Researching existing products and constraints',
      brief: 'Writing the brief',
      blueprint: 'Planning what the product must do',
      checks: 'QA is writing hidden tests',
      pages: 'Designing and making the pages',
      design: 'Designing the prototype',
      'design:try': 'People who do not know the product are trying the prototype',
      'design:improve': 'The designer is putting right what gave people trouble',
      review: 'Reviewing security, accessibility and design',
      release: 'Verifying everything once more and releasing',
      verify: 'Trying every requirement',
      round: 'Looking after what you asked for',
      refresh: 'Bringing a pull request up to date',
      talk: 'Looking into your question',
      look: 'Somebody who did not make it is looking at the design',
      strength: 'Injecting bugs to see whether the tests notice',
      strengthen: 'Closing the gaps that injected bugs showed in the tests',
      deploy: 'Putting the released version on your server',
      lessons: 'Noting what to do better next time',
    }
    return words[k] ?? words[a!]
  }
  const now = engine
    .steps(run)
    .filter((s) => s.status === 'running')
    .map((s) => say(s.key))
    .filter(Boolean)
  return now.length ? [...new Set(now)].join('. ') : 'Preparing the next step'
}
const cost = (d: Deps, p: string) =>
  d.store.get(
    'SELECT coalesce(sum(cost),0) c, coalesce(sum(input_tokens),0) i, coalesce(sum(output_tokens),0) o FROM sessions WHERE project=?',
    p,
  )!

/** The fullest picture among the newest screenshots. Checks end on many screens, and an empty one says little. */
const shots = new Map<string, { key: string; shot: string | null }>()
function shot(d: Deps, p: string): string | null {
  const surface = d.factory.blueprint(p)?.runtime.surface
  if (surface !== 'web') return null
  const rows = d.store.all(
      "SELECT id, artifacts FROM evidence WHERE project=? AND kind='claim' AND pass=1 AND artifacts<>'[]' ORDER BY ts DESC LIMIT 40",
      p,
    ),
    key = String(rows[0]?.id ?? '')
  const have = shots.get(p)
  if (have?.key === key) return have.shot
  let best: string | null = null,
    size = 0
  for (const r of rows)
    for (const a of JSON.parse(r.artifacts) as string[]) {
      const n = statSync(d.factory.dir(p, 'evidence', a), { throwIfNoEntry: false })?.size ?? 0
      if (n > size) {
        size = n
        best = a
      }
    }
  shots.set(p, { key, shot: best })
  return best
}
const samples = new Map<string, { key: string; sample: ProjectCard['sample'] }>()
/** The most telling exchange among the newest recordings: it worked, and the answer is more than a word and less than a flood. */
function sample(d: Deps, p: string): ProjectCard['sample'] {
  const surface = d.factory.blueprint(p)?.runtime.surface
  if (!surface || surface === 'web') return null
  const rows = d.store.all("SELECT id, data FROM evidence WHERE project=? AND kind='claim' AND pass=1 ORDER BY ts DESC LIMIT 40", p),
    key = String(rows[0]?.id ?? '')
  const have = samples.get(p)
  if (have?.key === key) return have.sample
  let best: ProjectCard['sample'] = null,
    score = 0
  for (const r of rows)
    for (const x of (JSON.parse(r.data).reel ?? []) as ReelStep[]) {
      if ((x.kind !== 'run' && x.kind !== 'ask') || !x.what || !x.output || (x.kind === 'run' ? x.code : x.code! >= 300)) continue
      // Looking at a file is not using the product, and neither is one of the checker's own scripts.
      if (
        x.kind === 'run' &&
        (/^\s*(cat|ls|head|tail|grep|find|npm|git|test)\b/.test(x.what) || /\/tmp\/qa|<<|--input-type|\bnode -e\b/.test(x.what))
      )
        continue
      // A README's badges are markup, not something the product says.
      if (/!\[[^\]]*\]\(/.test(x.output)) continue
      const lines = x.output.trim().split('\n'),
        n =
          Math.min(lines.length, 9) * 40 +
          Math.min(x.output.length, 500) -
          (x.what.length > 90 ? 200 : 0) -
          (lines.some((l) => l.length > 110) ? 150 : 0)
      if (n > score) {
        score = n
        best = { ask: x.what.slice(0, 160), answer: lines.slice(0, 14).join('\n').slice(0, 900) }
      }
    }
  samples.set(p, { key, sample: best })
  return best
}
const best = new Map<string, { key: string; tries: string[] }>()
/** Up to six proven promises worth watching: much is seen or said, and it is over before it bores. */
function tries(d: Deps, p: string): string[] {
  const web = d.factory.blueprint(p)?.runtime.surface === 'web'
  const rows = d.store.all("SELECT id, subject, pass, data FROM evidence WHERE project=? AND kind='claim' ORDER BY ts DESC LIMIT 60", p),
    key = String(rows[0]?.id ?? '')
  const have = best.get(p)
  if (have?.key === key) return have.tries
  const seen = new Set<string>(),
    scored: { id: string; n: number }[] = []
  for (const r of rows) {
    const id = String(r.subject)
    if (seen.has(id)) continue
    seen.add(id)
    if (!r.pass) continue
    const reel = (JSON.parse(r.data).reel ?? []) as ReelStep[]
    if (reel.length < 4) continue
    const told = web
      ? new Set(reel.flatMap((x) => x.frame ?? [])).size
      : reel.some((x) => /!\[[^\]]*\]\(/.test(x.output ?? ''))
        ? 0
        : reel.filter((x) => (x.kind === 'run' || x.kind === 'ask') && (x.output?.length ?? 0) > 30 && (x.what?.length ?? 0) < 90).length
    // A promise about keys and passwords is real, but it is not what the product is for.
    const dull = /\b(key|keys|token|secret|password|sign)/i.test(
      `${reel
        .slice(0, 6)
        .map((x) => x.what ?? '')
        .join(' ')}`,
    )
      ? 14
      : 0
    if (told > (web ? 1 : 0))
      scored.push({
        id,
        n:
          Math.min(told, 12) * 3 +
          (reel.some((x) => x.crowd?.some((y) => y.got === 'none' || y.got === 'no')) ? 24 : 0) -
          dull -
          Math.max(0, reel.length - 24),
      })
  }
  const out = scored
    .sort((a, b) => b.n - a.n)
    .slice(0, 6)
    .map((x) => x.id)
  best.set(p, { key, tries: out })
  return out
}
/** The promises that come with changes whose release waits for the owner. Their code is in the product already, but no version people use has them. */
export function waitingPromises(d: Deps, p: string): Map<string, { change: string; title: string }> {
  const s = d.store,
    held = s.nodes(p, 'change').filter((c) => c.status === 'held'),
    live = s.nodes(p, 'release').reduce((n, r) => Math.max(n, r.status === 'live' ? r.created : 0), 0)
  if (!held.length || !live) return new Map()
  return new Map(
    s.nodes<TaskData>(p, 'task').flatMap((t) => {
      const c = held.find((x) => t.id.startsWith(`${x.id}.`))
      return c
        ? (t.data.claims ?? [])
            .filter((x) => (s.node(p, x)?.created ?? 0) > live)
            .map((x) => [x, { change: c.id, title: brief(c.title) }] as const)
        : []
    }),
  )
}
/** Promises of the live version that a change ends which still waits for the owner. Until it is released they hold for whoever uses the product. */
export function endingPromises(d: Deps, p: string): Map<string, { change: string; title: string }> {
  const s = d.store,
    held = s.nodes(p, 'change').filter((c) => c.status === 'held'),
    live = s.nodes<ReleaseData>(p, 'release').findLast((r) => r.status === 'live')
  if (!held.length || !live) return new Map()
  return new Map(
    s
      .nodes(p, 'claim')
      .filter((x) => x.status === 'retired' && x.updated > live.created)
      .flatMap((x) => {
        const c = held.findLast((y) => y.created <= x.updated),
          e =
            c &&
            s.get(
              "SELECT pass FROM evidence WHERE project=? AND kind='claim' AND subject=? AND commit_id=? ORDER BY ts DESC, rowid DESC LIMIT 1",
              p,
              x.id,
              live.data.commit,
            )
        return e?.pass === 1 ? [[x.id, { change: c!.id, title: brief(c!.title) }] as const] : []
      }),
  )
}
/** The product's promises, with those that only wait counted apart, so that no version is credited with what it does not have, or denied what it still keeps. */
function mapOf(d: Deps, p: string): ProductMap {
  const map = d.store.productMap(p),
    waits = waitingPromises(d, p),
    ends = endingPromises(d, p),
    counts = { ...map.counts }
  if (!waits.size && !ends.size) return map
  const capabilities = map.capabilities.map((c) => ({
    ...c,
    claims: c.claims.map((x): (typeof c.claims)[number] => {
      const w = waits.get(x.id)
      if (!w) return x
      counts[x.state]--
      return { ...x, waits: w }
    }),
  }))
  // What ends has left its place in the plan already. It stands beside what comes instead.
  for (const [id, w] of ends) {
    const to = capabilities.find((c) => c.claims.some((x) => x.waits?.change === w.change)) ?? capabilities.at(-1)
    if (to) {
      counts.proven++
      to.claims.push({ ...d.store.node(p, id)!, state: 'proven', evidence: d.store.latestEvidence(p, 'claim', id), ends: w })
    }
  }
  return { counts, capabilities }
}
export function countsOf(d: Deps, p: string): ProductMap['counts'] {
  const counts = d.store.counts(p)
  for (const id of waitingPromises(d, p).keys()) if (d.store.node(p, id)?.status === 'active') counts[d.store.claimState(p, id)]--
  counts.proven += endingPromises(d, p).size
  return counts
}
export function card(d: Deps, p: string): ProjectCard {
  return {
    project: d.store.project(p)!,
    counts: countsOf(d, p),
    phase: phase(d, p),
    activity: activity(d, p),
    attention: attention(d, p),
    liveUrl: d.ops.url(p),
    stopped:
      !d.ops.url(p) &&
      !d.ops.command(p) &&
      !d.store.project(p)?.settings.source &&
      d.store.nodes(p, 'release').some((r) => r.status === 'live' || r.status === 'stopped'),
    costUsd: cost(d, p).c,
    shot: shot(d, p),
    design: !!d.store.node(p, 'design'),
    changed: d.store.nodes(p, 'change').length > 0,
    sample: sample(d, p),
    tries: tries(d, p),
    promises: (d.factory.blueprint(p)?.capabilities ?? [])
      .flatMap((c) => [...c.claims].sort((x, y) => x.statement.length - y.statement.length).slice(0, 1))
      .slice(0, 4)
      .map((c) => c.statement),
  }
}
/** As many agents as one glance takes in. Work that is over is drawn as its course in time, where many more fit. */
const SHOWN = 6,
  PAST = 40
/** Every agent at work, under the work it does and the product it does it for. */
export function workView(d: Deps): WorkView {
  const s = d.store
  return {
    products: s
      .projects()
      .filter((p) => !p.archived)
      .flatMap(({ id: p }) => {
        const all = d.engine.runs(p),
          open = all.filter((r) => OPEN.includes(r.status)),
          had = all.filter((r) => s.get('SELECT 1 FROM sessions WHERE project=? AND run=? LIMIT 1', p, r.id)),
          last = open.length ? undefined : (had.find((r) => ['create', 'change', 'import'].includes(r.workflow)) ?? had[0])
        const runs = (open.length ? open : last ? [last] : []).map((run): WorkRun => {
          const agents = s.sessions(p, run.id),
            of = new Map(agents.map((a) => [a.id, a])),
            keep = new Set<string>()
          // Whoever works is shown with everyone it works for; then the latest of those who are done.
          const show = (a: AgentSession | undefined): void => {
            if (a && !keep.has(a.id)) {
              keep.add(a.id)
              show(a.parent ? of.get(a.parent) : undefined)
            }
          }
          for (const a of agents) if (a.status === 'running') show(a)
          for (const a of agents) if (keep.size < (open.length ? SHOWN : PAST)) show(a)
          const did = (a: AgentSession) =>
            a.status !== 'running'
              ? []
              : s
                  .all(
                    "SELECT data FROM events WHERE project=? AND run=? AND type='agent.activity' AND json_extract(data,'$.session')=? ORDER BY seq DESC LIMIT 6",
                    p,
                    run.id,
                    a.id,
                  )
                  .map((e) => String(JSON.parse(e.data).text))
                  .reverse()
          const task = (a: AgentSession) => {
            const id = /^task:([^:]+):/.exec(a.step ?? '')?.[1]
            return id ? (s.node(p, id)?.title ?? null) : null
          }
          const usual = (a: AgentSession) => {
            if (a.status !== 'running') return null
            const took = s
              .all(
                "SELECT ended-started AS ms FROM sessions WHERE project=? AND role=? AND status='done' ORDER BY ended-started",
                p,
                a.role,
              )
              .map((r) => Number(r.ms))
            return took.length < 3 ? null : took[took.length >> 1]!
          }
          // A first version is about everything, a change about what is new in it.
          const about =
              open.length && ['create', 'change'].includes(run.workflow)
                ? s
                    .nodes<TaskData>(p, 'task')
                    .filter((t) => run.workflow === 'create' || t.id.startsWith(`${String(run.input['change'])}.`))
                    .flatMap((t) => t.data.claims ?? [])
                : [],
            mine = [...new Set(about)].filter((c) => s.node(p, c)?.status === 'active')
          return {
            met: mine.length ? { n: mine.filter((c) => s.claimState(p, c) === 'proven').length, of: mine.length } : null,
            run,
            now: run.status === 'running' ? steps(d, p, run.id) : null,
            agents: agents
              .filter((a) => keep.has(a.id))
              .reverse()
              .map((a) => ({ ...a, task: task(a), did: did(a), usual: usual(a) })),
            more: agents.length - keep.size,
          }
        })
        return runs.length ? [{ id: p, resting: !open.length, runs }] : []
      }),
  }
}
export function projectView(d: Deps, p: string): ProjectView {
  const s = d.store,
    c = cost(d, p),
    proposal = s.node<{ plan: Blueprint }>(p, 'proposal')
  return {
    project: s.project(p)!,
    phase: phase(d, p),
    activity: activity(d, p),
    map: mapOf(d, p),
    gates: d.factory.gates(p),
    attention: attention(d, p),
    brief: s.node<BriefData>(p, 'brief')?.data ?? null,
    questions: s.nodes<Question>(p, 'question').map((q) => q.data),
    blueprint: d.factory.blueprint(p),
    proposal: proposal?.status === 'proposed' ? proposal.data.plan : null,
    findings: s.nodes(p, 'finding') as any,
    tasks: s.nodes<TaskData>(p, 'task'),
    decisions: d.factory.decisions(p),
    issues: s.nodes<IssueData>(p, 'issue'),
    incidents: s.nodes(p, 'incident'),
    releases: s.nodes<ReleaseData>(p, 'release').reverse(),
    lessons: s.nodes(p, 'lesson') as any,
    changes: s.nodes(p, 'change'),
    runs: d.engine.runs(p),
    sessions: s.sessions(p),
    command: d.ops.command(p),
    liveUrl: d.ops.url(p),
    usage: {
      costUsd: c.c,
      inputTokens: c.i,
      outputTokens: c.o,
      byRole: s.all('SELECT role, sum(cost) costUsd, count(*) sessions FROM sessions WHERE project=? GROUP BY role ORDER BY 2 DESC', p) as {
        role: Role
        costUsd: number
        sessions: number
      }[],
    },
    secrets: d.ops.secretNames(p),
    hasDesign: !!s.node(p, 'design'),
    repoPath: d.factory.repo(p).path,
  }
}
export function claimTrace(d: Deps, p: string, id: string): ClaimTrace | null {
  const s = d.store,
    claim = s.node(p, id)
  if (claim?.kind !== 'claim') return null
  const tasks = s
      .into(p, id, 'implements')
      .map((t) => s.node<TaskData>(p, t)!)
      .filter(Boolean),
    evidence = s.evidenceFor(p, id, 50),
    commits = new Set(evidence.filter((e) => e.pass && e.kind === 'claim').map((e) => e.commit))
  return {
    claim,
    state: s.claimState(p, id),
    capability: s.node(p, s.into(p, id, 'has-claim')[0] ?? '')?.title ?? '',
    tasks,
    files: [...new Set(tasks.flatMap((t) => s.out(p, t.id, 'touches')).map((f) => f.slice(5)))].sort(),
    checkSource: s.node<any>(p, `check:${id}`)?.data.source ?? null,
    // Recordings are long; the newest is the one a person asks for.
    evidence: evidence.map((e, i) => (i ? { ...e, data: { ...e.data, reel: undefined } } : e)),
    releases: s
      .nodes<ReleaseData>(p, 'release')
      .filter((r) => commits.has(r.data.commit))
      .map((r) => r.title),
  }
}
