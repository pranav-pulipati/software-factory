import { statSync } from 'node:fs'
import type { ChangeReport, DecisionSpec, Evidence, ReelStep, ReleaseData, Said, Shown, TaskData, Was } from '../kernel/types.ts'
import type { Deps } from './views.ts'
import { stopped as why } from './inbox.ts'
import { askedFor, differing } from '../factory/reach.ts'

/** A change as one page: what was asked, what became of it, how well it is proven, and what is worth a person's eyes. Everything in it is counted from the record. */
export async function changeReport(d: Deps, p: string, id: string): Promise<ChangeReport | null> {
  const s = d.store,
    change = s.node<{ request?: string }>(p, id)
  if (change?.kind !== 'change') return null
  const run = d.engine.runs(p).find((r) => r.workflow !== 'talk' && r.input['change'] === id) ?? null,
    // When it arrived, and not when anything about it was last written down.
    delivered =
      change.status === 'delivered'
        ? Number(
            s.all("SELECT min(ts) t FROM events WHERE project=? AND type='change.delivered' AND json_extract(data,'$.id')=?", p, id)[0]
              ?.t ?? change.updated,
          )
        : null
  const tasks = s.nodes<TaskData>(p, 'task').filter((t) => t.id.startsWith(`${id}.`)),
    commits = [...new Set(tasks.flatMap((t) => t.data.commit ?? []))],
    repo = d.factory.repo(p)
  const releases = s.nodes<ReleaseData>(p, 'release'),
    sessions = [
      ...(run ? s.sessions(p, run.id) : []),
      ...d.engine
        .runs(p)
        .filter((r) => r.workflow === 'talk' && r.input['change'] === id)
        .flatMap((r) => s.sessions(p, r.id)),
      ...s.sessions(p).filter((x) => x.step === `show:${id}`),
    ]
  let release: (typeof releases)[number] | undefined
  if (commits.length)
    for (const r of releases)
      if (await repo.holds(r.data.commit, commits[0]!)) {
        release = r
        break
      }
  const known = await d.factory.risk(p, commits),
    risk = known && { level: known.level, areas: known.areas, reading: known.reading }
  const said = run
    ? new Set(
        s
          .all("SELECT data FROM events WHERE project=? AND run=? AND type='decision.made'", p, run.id)
          .map((e) => String(JSON.parse(e.data).id)),
      )
    : new Set<string>()
  const own = [...new Set(tasks.flatMap((t) => t.data.claims ?? []))].flatMap((c) => s.node(p, c) ?? []),
    at = commits.length
      ? s
          .all(
            `SELECT DISTINCT subject FROM evidence WHERE project=? AND kind='claim' AND pass=1 AND commit_id IN (${commits.map(() => '?').join()})`,
            p,
            ...commits,
          )
          .map((r) => String(r.subject))
      : []
  const pairs: ChangeReport['pairs'] = []
  if (d.factory.blueprint(p)?.runtime.surface === 'web' && commits.length)
    for (const c of s.nodes(p, 'claim')) {
      if (c.status !== 'active') continue
      const tries = s
          .evidenceFor(p, c.id, 60)
          .filter((e): e is Evidence & { stale: boolean } => e.kind === 'claim' && e.pass && !!e.artifacts[0]),
        after = tries.findLast((e) => commits.includes(e.commit) || e.commit === release?.data.commit),
        before = after && tries.find((e) => e.ts < change.created)
      if (before && after) pairs.push({ claim: c.id, title: c.title, before: before.artifacts[0]!, after: after.artifacts[0]! })
    }
  // The same picture weighs the same. The more they differ in weight, the more there is likely to see.
  const weigh = (f: string) => {
      try {
        return statSync(d.factory.dir(p, 'evidence', f)).size
      } catch {
        return 0
      }
    },
    apart = (x: { before: string; after: string }) => {
      const a = weigh(x.before),
        b = weigh(x.after)
      return a && b ? Math.abs(a - b) / Math.max(a, b) : 0
    }
  const seen = pairs
    .map((x) => ({ x, by: apart(x) }))
    .filter((x) => x.by > 0.002)
    .sort((a, b) => b.by - a.by)
    .slice(0, 10)
    .map((x) => x.x)
  const firsts: ChangeReport['firsts'] = []
  for (const [claim, w] of Object.entries((change.data as { was?: Was }).was?.claims ?? {})) {
    const n = s.node(p, claim),
      e = s.evidenceFor(p, claim, 12).find((x) => x.kind === 'claim' && x.pass) ?? null,
      reel = Array.isArray(e?.data['reel']) ? (e.data['reel'] as ReelStep[]) : []
    if (!n || !reel.length) continue
    // Both went the same way up to the step where the old version could not go on.
    const same = reel[w.at]?.what === w.says ? w.at : reel.findIndex((x) => x.kind === 'hold' && x.what === w.says),
      upto = reel.slice(0, (same >= 0 ? same : w.at) + 1),
      last = upto.at(-1)
    const two = differing(w.asked ?? [], askedFor(reel, upto.length - 1))
    firsts.push({
      claim,
      title: n.title,
      already: w.pass,
      was: {
        step: two?.[0] ?? w.step,
        frame: w.frame,
        says: w.says,
        ...(w.saw ? { saw: w.saw } : {}),
        ...(w.wanted ? { wanted: w.wanted } : {}),
      },
      now: {
        ...(last?.saw ? { saw: last.saw } : {}),
        step: two?.[1] ?? upto.findLast((x) => (x.kind === 'ask' || x.kind === 'run') && !x.crowd) ?? null,
        frame: upto.findLast((x) => x.frame)?.frame ?? null,
        says: last?.what ?? '',
      },
    })
  }
  const gaps: ChangeReport['gaps'] = []
  for (const f of known?.reading.filter((x) => x.untried && x.level !== 'low').slice(0, 5) ?? []) {
    const text = await repo.read(known!.followed ?? 'main', f.file).then(
      (x) => x.split('\n'),
      () => null,
    )
    if (!text) continue
    const lines: ChangeReport['gaps'][number]['lines'] = []
    for (const [a, b] of f.untried.split(',').map((x) => x.split('-').map(Number)))
      for (let i = Math.max(1, a! - 1); i <= (b ?? a!) && lines.length < 16; i++)
        if (!lines.some((l) => l.n === i)) lines.push({ n: i, text: (text[i - 1] ?? '').slice(0, 240), dark: i >= a! })
    gaps.push({ file: f.file, lines })
  }
  const agents = new Map<string, ChangeReport['agents'][number]>()
  for (const x of sessions) {
    const k = `${x.role} ${x.model}`,
      a = agents.get(k) ?? agents.set(k, { role: x.role, model: x.model, sessions: 0, costUsd: 0 }).get(k)!
    a.sessions++
    a.costUsd += x.costUsd
  }
  return {
    id,
    title: change.title,
    request: String(change.data.request ?? change.title),
    status: change.status,
    asked: change.created,
    delivered,
    run: run?.id ?? null,
    version: release?.data.version ?? null,
    release: release?.id ?? null,
    commits,
    seconds: run && delivered ? Math.round((delivered - run.created) / 1000) : null,
    costUsd: sessions.reduce((n, x) => n + x.costUsd, 0),
    risk,
    followed: known?.followed ?? null,
    following: d.engine.runs(p).some((r) => ['reach', 'strength'].includes(r.workflow) && ['queued', 'running'].includes(r.status)),
    promises: own
      .filter((c) => c.kind === 'claim' && c.status === 'active')
      .map((c) => ({
        id: c.id,
        title: c.title,
        name: typeof c.data['name'] === 'string' ? c.data['name'] : null,
        state: s.claimState(p, c.id),
        fresh: c.created >= change.created,
      })),
    stopped:
      run && ['failed', 'cancelled'].includes(run.status) && !['delivered', 'declined', 'held'].includes(change.status)
        ? run.status === 'cancelled'
          ? { run: run.id, why: 'You stopped it.', points: [], tried: 0 }
          : { run: run.id, ...why(String(run.error ?? '')) }
        : null,
    unreleased: !!delivered && !release && !!commits.length && releases.length > 0 && !s.project(p)?.settings.source,
    undone: [
      ...new Set(
        s
          .all("SELECT data FROM events WHERE project=? AND type='claim.undone' AND ts<=? ORDER BY seq", p, delivered ?? Date.now())
          .flatMap((e) => JSON.parse(String(e.data)).claims as string[]),
      ),
    ].flatMap((id) => {
      const n = s.node(p, id)
      return n?.status === 'active' && s.claimState(p, id) === 'refuted' ? [{ id, title: n.title }] : []
    }),
    kept: at.filter((c) => !own.some((o) => o.id === c)).length,
    pairs: [
      ...firsts
        .filter((x) => !x.already && x.was.frame && x.now.frame)
        .map((x) => ({ claim: x.claim, title: x.title, before: x.was.frame!, after: x.now.frame! })),
      ...seen,
    ]
      .filter((x, n, all) => all.findIndex((y) => y.claim === x.claim) === n)
      .slice(0, 10),
    was: (change.data as { was?: Was }).was?.version ?? null,
    firsts,
    gaps,
    talk: (change.data as { talk?: Said[] }).talk ?? [],
    answering: d.engine
      .runs(p)
      .some((r) => r.workflow === 'talk' && r.input['change'] === id && ['queued', 'running', 'parked'].includes(r.status)),
    shown: (change.data as { shown?: Shown }).shown ?? null,
    decisions: s
      .nodes<DecisionSpec>(p, 'decision')
      .filter((x) => said.has(x.id))
      .map((x) => x.data),
    caught: tasks.flatMap((t) => t.data.caught ?? []),
    agents: [...agents.values()].sort((a, b) => b.costUsd - a.costUsd),
  }
}
