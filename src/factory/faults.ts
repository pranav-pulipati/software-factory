import { mkdirSync } from 'node:fs'
import { clear } from '../sandbox/confine.ts'
import { join } from 'node:path'
import { all, Fatal, type StepInfo } from '../engine/engine.ts'
import * as C from './contracts.ts'
import { safeName } from './git.ts'
import { systemFor } from './roles.ts'
import { copyTree, harness } from './verify.ts'
import { plant, plantable, type Fault } from './strength.ts'
import { examineChecks, type ExamQuestion } from './exam.ts'
import { Part, type Place, slug, many } from './place.ts'
import type { Checks } from './checks.ts'
import type { Gates } from './gates.ts'
import type { Reach } from './reach.ts'
import { linesOf } from './spans.ts'

/** Tests the checks: plants small faults, strengthens checks that miss them, and examines models with what was learned. */
export class Faults extends Part {
  private readonly checks: Checks
  private readonly gates: Gates
  private readonly reach: Reach
  constructor(place: Place, checks: Checks, gates: Gates, reach: Reach) {
    super(place)
    this.checks = checks
    this.gates = gates
    this.reach = reach
  }
  /** How many planted faults a strength test uses; 0 turns the automatic one off. */
  planted = 16
  /**
   * Measures the hidden checks: plants one fault at a time in a copy of the verified build and sees
   * whether any check notices. What slips through is either a weak check or behaviour no claim covers.
   */
  testChecks(p: string) {
    return (
      this.engine.runs(p).find((r) => r.workflow === 'strength' && ['queued', 'running', 'waiting', 'parked'].includes(r.status))?.id ??
      this.engine.start(p, 'strength')
    )
  }
  /** Whether a check fails on a faulty copy because of the fault, and not because the check could not run at all. */
  async #notices(faulty: string, healthy: string, job: Parameters<typeof harness>[1], shots: string, signal: AbortSignal) {
    for (let n = 0; n < 2; n++) {
      const r = await harness(faulty, job, shots, signal)
      if (r.pass) return false
      if (r.failed !== 'crash') return true
    }
    if ((await harness(healthy, job, shots, signal)).pass) return true
    throw new Error('The checks could not be run, so their strength is unknown')
  }
  async strength(p: string, info: StepInfo) {
    const repo = this.repo(p),
      b = this.blueprint(p)!,
      sha = await repo.head(),
      build = await this.checks.buildAt(p, sha, b.runtime, info)
    if (!build.ok) throw new Fatal('The product has to build before its checks can be tested')
    const claims = this.store
      .nodes(p, 'claim')
      .filter((x) => x.status === 'active' && this.store.claimState(p, x.id) === 'proven')
      .map((x) => x.id)
    if (!claims.length) throw new Fatal('No requirement is met yet')
    const faults = plantable(build.dir, await repo.files(sha), this.planted || 16),
      found: (Fault & { noticed: string | null })[] = [],
      root = this.dir(p, 'agents', `strength-${safeName(info.run)}`)
    clear(root)
    mkdirSync(root, { recursive: true })
    // Each check is timed on the healthy product first. One that fails or is slow there must not count as noticing anything.
    const limit = new Map<string, number>(),
      times = [...claims]
    const shots = join(root, 'shots'),
      sources = new Map(claims.map((id) => [id, this.checks.checkFor(p, { id })!.data.source])),
      previous = this.checks.before(p, sha),
      job = (id: string, timeoutMs: number) => ({
        mode: 'check' as const,
        runtime: b.runtime,
        previous,
        source: sources.get(id)!,
        timeoutMs,
      })
    const time = async () => {
      for (let id = times.shift(); id; id = times.shift()) {
        const at = Date.now()
        if ((await harness(build.dir, job(id, 60000), shots, info.signal)).pass)
          limit.set(id, Math.min(60000, 4000 + 4 * (Date.now() - at)))
      }
    }
    await all([time(), time(), time()])
    const quickest = [...limit].sort((x, y) => x[1] - y[1])
    // A check that never runs a line cannot notice a fault in it. Where that is known, only those that do run it are tried.
    await this.reach.measure(p, info)
    const reached = this.reach.at(p, sha)?.claims ?? {},
      runs = new Map(Object.entries(reached).map(([id, r]) => [id, new Map(Object.entries(r).map(([file, x]) => [file, linesOf(x)]))])),
      followed = new Set(Object.values(reached).flatMap((r) => Object.keys(r)))
    const able = (f: Fault) =>
      followed.has(f.file) ? quickest.filter(([id]) => !runs.get(id) || runs.get(id)!.get(f.file)?.has(f.line)) : quickest
    const queue = faults.map((f, i) => ({ f, i })),
      late = Date.now() + 15 * 60000
    const worker = async () => {
      for (let x = queue.shift(); x && Date.now() < late; x = queue.shift()) {
        const dir = join(root, String(x.i))
        await copyTree(build.dir, dir)
        try {
          plant(dir, x.f)
          const again = b.runtime.build.trim() ? await this.checks.rebuild(p, dir, b.runtime, info) : null
          let noticed = again?.code ? 'the build' : null
          for (const [id, ms] of able(x.f)) {
            if (noticed) break
            if (await this.#notices(dir, build.dir, job(id, ms), shots, info.signal)) noticed = id
          }
          found.push({ ...x.f, noticed })
        } finally {
          clear(dir)
        }
      }
    }
    try {
      await all([worker(), worker(), worker()])
    } finally {
      clear(root)
    }
    const n = found.filter((x) => x.noticed).length,
      missed = found.filter((x) => !x.noticed)
    await this.gates.settle(p, sha, () =>
      this.gates.gate(
        p,
        'strength',
        sha,
        !found.length || n / found.length >= 0.8,
        found.length ? `${n} of ${found.length} planted faults were noticed` : 'There was no code to plant faults in',
        {
          planted: found.length,
          noticed: n,
          missed,
          caught: found.length - missed.length,
          tried: found.map((x) => ({ file: x.file, line: x.line, noticed: !!x.noticed })),
        },
        info.run,
      ),
    )
    return {
      sha,
      planted: found.length,
      noticed: n,
      missed: missed.map(({ noticed: _, ...f }): Fault => f),
      caught: found.flatMap(({ noticed, ...f }) => (noticed && noticed !== 'the build' ? [{ fault: f as Fault, by: noticed }] : [])),
    }
  }
  /** Lets models write checks for promises of this product whose checks are known to notice faults, and remembers how each did. */
  examine(p: string, specs: string[]) {
    for (const x of specs) this.workforce.route(p, 'qa', {}, x)
    if (!this.#questions(p).questions.length)
      throw new Error('No check of this product has noticed a planted fault yet. Test its checks first') // What is examined is a model at a certain effort.
    return this.engine.start(p, 'exam', { specs: specs.map((x) => (x.includes('@') ? x : `${x}@medium`)) })
  }
  #questions(p: string): { sha: string; questions: ExamQuestion[] } {
    const r = this.engine
      .runs(p)
      .filter((r) => r.workflow === 'strength')
      .map((r) => this.engine.outcome(r.id, 'strength'))
      .find((x) => x)
    const by = new Map<string, Fault[]>()
    for (const x of r?.caught ?? []) if (this.store.node(p, x.by)?.status === 'active') by.set(x.by, [...(by.get(x.by) ?? []), x.fault])
    return { sha: r?.sha ?? '', questions: [...by].map(([id, faults]) => ({ id, statement: this.store.node(p, id)!.title, faults })) }
  }
  async exam(p: string, info: StepInfo, spec: string) {
    const { sha, questions } = this.#questions(p),
      plan = this.blueprint(p)!,
      build = await this.checks.buildAt(p, sha, plan.runtime, info)
    if (!build.ok) throw new Fatal('The product has to build before models can be examined with it')
    const root = this.dir(p, 'agents', `exam-${safeName(info.run)}-${safeName(spec)}`),
      shots = join(root, 'shots'),
      at = Date.now()
    clear(root)
    mkdirSync(root, { recursive: true })
    let copies = 0
    const job = (source: string) => ({
      mode: 'check' as const,
      runtime: plan.runtime,
      previous: this.checks.before(p, sha),
      source,
      timeoutMs: 60000,
    })
    try {
      const trials = await examineChecks({
        project: p,
        info,
        spec,
        dir: join(root, 'desk'),
        plan,
        idea: this.store.project(p)!.idea,
        questions,
        workforce: this.workforce,
        vacuous: (source) => this.checks.vacuous(p, root, plan.runtime, source, info),
        holds: async (source) => {
          for (let n = 0; n < 2; n++) if ((await harness(build.dir, job(source), shots, info.signal)).pass) return true
          return false
        },
        notices: async (source, f) => {
          const dir = join(root, String(copies++))
          await copyTree(build.dir, dir)
          try {
            plant(dir, f)
            if (plan.runtime.build.trim() && (await this.checks.rebuild(p, dir, plan.runtime, info)).code) return true
            return await this.#notices(dir, build.dir, job(source), shots, info.signal)
          } finally {
            clear(dir)
          }
        },
        cost: () => ({
          costUsd: this.store
            .sessions(p, info.run)
            .filter((s) => s.step === info.key)
            .reduce((n, s) => n + s.costUsd, 0),
          seconds: (Date.now() - at) / 1000,
        }),
      })
      this.workforce.learn(trials)
      return {
        spec,
        asked: trials.length,
        passed: trials.filter((t) => t.pass).length,
        answers: trials.map((t) => `${t.item}: ${t.pass ? 'right' : 'wrong'}. ${t.detail}`),
      }
    } finally {
      clear(root)
    }
  }
  /**
   * Turns misses into better checks. The referee, who sees the code, says which faults a user could
   * notice and puts them in the words of the specification. QA, who does not, strengthens the check. A
   * new check replaces the old one only if it passes on the healthy product, fails on the fault, and
   * still fails on every fault the old one noticed.
   */
  async strengthen(
    p: string,
    info: StepInfo,
    r: { sha: string; planted: number; noticed: number; missed: Fault[]; caught?: { fault: Fault; by: string }[] },
  ) {
    const repo = this.repo(p),
      b = this.blueprint(p)!
    if ((await repo.head()) !== r.sha) return { better: 0 }
    const build = await this.checks.buildAt(p, r.sha, b.runtime, info)
    if (!build.ok) return { better: 0 }
    const claims = b.capabilities.flatMap((x) => x.claims),
      v = await this.workforce.run({
        project: p,
        role: 'referee',
        info,
        cwd: repo.path,
        files: 'read',
        schema: C.MISSES,
        system: systemFor('referee'),
        prompt: `To test the hidden checks, small faults were planted in the product one at a time. No check noticed the ones below. For each, say whether someone using the product could see a difference in a case the specification covers. Many cannot: an internal buffer size, a cache, a default that is never reached. Do not stretch: a check must never demand what the specification does not state. But do not excuse either: a difference that users would notice and the specification says nothing about is noticeable, and it is reported as left open.${this.source(p) ? '\n\nThis product existed before its specification, which was written from the code and may have left out public behaviour. Behaviour that its own documentation or types describe counts as covered.' : ''}

# Contract
${b.contract}

# Claims
${b.capabilities.map((c) => `## ${c.id}: ${c.title}\n${c.claims.map((x) => `- ${x.id}: ${x.statement}`).join('\n')}`).join('\n\n')}

# Faults
${r.missed.map((m, n) => `## ${n + 1}. ${m.file}, line ${m.line}\n- ${m.before.trim()}\n+ ${m.after.trim()}`).join('\n\n')}

The healthy code is in your workspace.`,
        review: (o) => [
          ...r.missed.flatMap((_, n) => (o.faults.some((x: any) => x.number === n + 1) ? [] : [`nothing about fault ${n + 1}`])),
          ...o.faults.filter((x: any) => x.claim && !claims.some((y) => y.id === x.claim)).map((x: any) => `there is no claim ${x.claim}`),
          ...o.faults
            .filter((x: any) => x.visible && !x.claim && (!x.promise.trim() || !b.capabilities.some((c) => c.id === x.capability)))
            .map((x: any) => `fault ${x.number} is visible and has no claim, so it needs a promise and the id of an existing capability`),
        ],
      })
    const added = this.#promise(
      p,
      info.run,
      v.faults.filter((x: any) => x.visible && !x.claim),
    )
    const judged = r.missed
        .map((m, n) => ({
          ...m,
          ...(v.faults.find((x: any) => x.number === n + 1) as {
            number: number
            noticeable: boolean
            visible: boolean
            claim: string
            reason: string
            behaviour: string
          }),
        }))
        .map((m) => ({ ...m, claim: m.claim || (added.get(m.number) ?? '') })),
      weak = judged.filter((m) => m.visible && m.claim),
      ids = [...new Set(weak.map((m) => m.claim))]
    const root = this.dir(p, 'agents', `strengthen-${safeName(info.run)}`),
      caught = new Set<Fault>()
    clear(root)
    mkdirSync(root, { recursive: true })
    const shots = join(root, 'shots'),
      job = (source: string) => ({
        mode: 'check' as const,
        runtime: b.runtime,
        previous: this.checks.before(p, r.sha),
        source,
        timeoutMs: 60000,
      })
    let copies = 0
    const notices = async (f: Fault, source: string) => {
      const dir = join(root, String(copies++))
      await copyTree(build.dir, dir)
      try {
        plant(dir, f)
        if (b.runtime.build.trim() && (await this.checks.rebuild(p, dir, b.runtime, info)).code) return true
        return await this.#notices(dir, build.dir, job(source), shots, info.signal)
      } finally {
        clear(dir)
      }
    }
    const accept = async (id: string, source: string) => {
      for (let n = 0; n < 2; n++) {
        const ok = await harness(build.dir, job(source), shots, info.signal)
        if (!ok.pass) return `it fails on a product that is known to be right: ${ok.message.slice(0, 600)}`
      }
      const mine = weak.filter((m) => m.claim === id),
        left: string[] = []
      for (const m of mine)
        if (await notices(m, source)) caught.add(m)
        else {
          caught.delete(m)
          left.push(m.behaviour)
        }
      for (const x of r.caught ?? [])
        if (x.by === id && !(await notices(x.fault, source)))
          return 'it no longer notices something the previous version of this check did notice. Keep every step and every assertion of the previous version, and add to it'
      return left.length ? `it still passes on a product where this is broken: ${left.join('; ')}` : null
    }
    let saved: string[] = []
    try {
      if (ids.length)
        saved = await this.checks.writeChecks(
          p,
          info,
          ids,
          Object.fromEntries(
            ids.map((id) => [
              id,
              [...added.values()].includes(id)
                ? `this claim is new and has no check yet. The check has to notice when this is broken: ${weak
                    .filter((m) => m.claim === id)
                    .map((m) => m.behaviour)
                    .join('; ')}`
                : `it does not notice when this is broken: ${weak
                    .filter((m) => m.claim === id)
                    .map((m) => m.behaviour)
                    .join('; ')}. Keep everything it already proves, and add this.`,
            ]),
          ),
          accept,
        )
    } finally {
      clear(root)
    }
    // A promise that no sound check could be written for is taken back: nothing would prove it.
    this.#takeBack(
      p,
      [...added.values()].filter((id) => !saved.includes(id)),
      info.run,
    )
    // Only a check that was kept counts.
    const kept = weak.filter((m) => caught.has(m) && saved.includes(m.claim)),
      loose = judged.filter((m) => !m.visible && m.noticeable),
      plain = judged.length - loose.length - judged.filter((m) => m.visible).length,
      left = judged.filter((m) => m.visible && !kept.includes(m)),
      real = r.planted - plain - loose.length,
      now = r.noticed + kept.length
    const again = kept.length
      ? await this.checks.runClaims(p, info, r.sha, build.dir, [...new Set(kept.map((m) => m.claim))], 'claim', false)
      : null
    await this.gates.settle(p, r.sha, () => {
      this.checks.prove(p, again?.passed ?? [], info.run)
      this.gates.gate(
        p,
        'strength',
        r.sha,
        !real || now / real >= 0.8,
        `${now} of ${real} planted faults that break something specified are caught${kept.length ? `, ${kept.length} of them after the checks were strengthened` : ''}${[...added.values()].some((id) => saved.includes(id)) ? ` and ${many([...added.values()].filter((id) => saved.includes(id)).length, 'claim')} added` : ''}${loose.length ? `. ${loose.length} more a user could notice, but the specification leaves them open` : ''}${plain ? `. ${plain} more changed nothing visible, in the referee's judgement` : ''}`,
        {
          planted: r.planted,
          noticed: r.noticed,
          strengthened: kept.length,
          invisible: judged.filter((m) => !m.visible && !m.noticeable).map((m) => ({ file: m.file, line: m.line, reason: m.reason })),
          missed: [...left, ...loose].map((m) => ({
            file: m.file,
            line: m.line,
            before: m.before,
            after: m.after,
            what: !m.visible
              ? `${m.what}; the specification leaves this open: ${m.reason}`
              : m.claim && ![...added.values()].includes(m.claim)
                ? `${m.what}; its check could not be strengthened`
                : `${m.what}; no claim covers it: ${m.behaviour}`,
          })),
        },
        info.run,
      )
    })
    return { better: kept.length }
  }
  /** Behaviour the specification promises and no claim covers becomes a claim. Adding one breaks no promise, so it needs no approval. Returns the claim for each fault. */
  #promise(p: string, run: string, faults: { number: number; promise: string; capability: string }[]): Map<number, string> {
    const out = new Map<number, string>(),
      s = this.store
    // While the product is being planned or changed, its claims are not touched from here.
    if (
      !faults.length ||
      this.engine
        .runs(p)
        .some((r) => ['create', 'change', 'import'].includes(r.workflow) && ['queued', 'running', 'waiting', 'parked'].includes(r.status))
    )
      return out
    const b = structuredClone(this.blueprint(p)!),
      room = 60 - b.capabilities.flatMap((c) => c.claims).length
    for (const f of faults.slice(0, Math.max(0, room))) {
      const cap = b.capabilities.find((c) => c.id === f.capability)
      if (!cap) continue
      const same = cap.claims.find((x) => x.statement === f.promise)
      if (same) {
        out.set(f.number, same.id)
        continue
      }
      let id = `${cap.id}.${slug(f.promise).split('-').slice(0, 5).join('-')}`
      for (let n = 2; s.node(p, id); n++) id = `${id.replace(/-\d+$/, '')}-${n}`
      cap.claims.push({ id, statement: f.promise, importance: 'should' })
      out.set(f.number, id)
    }
    s.tx(() => {
      const made = new Set(out.values())
      if (made.size) s.putNode(p, { id: 'blueprint', kind: 'decision', title: b.name, status: 'current', data: b }, 'referee', run)
      for (const c of b.capabilities)
        for (const x of c.claims)
          if (made.has(x.id) && !s.node(p, x.id)) {
            s.putNode(
              p,
              { id: x.id, kind: 'claim', title: x.statement, status: 'active', data: { importance: x.importance, name: x.name } },
              'referee',
              run,
            )
            s.link(p, c.id, 'has-claim', x.id)
          }
    })
    return out
  }
  #takeBack(p: string, ids: string[], run: string) {
    if (!ids.length) return
    const b = structuredClone(this.blueprint(p)!)
    for (const c of b.capabilities) c.claims = c.claims.filter((x) => !ids.includes(x.id))
    this.store.tx(() => {
      this.store.putNode(p, { id: 'blueprint', kind: 'decision', title: b.name, status: 'current', data: b }, 'referee', run)
      for (const id of ids) this.store.setStatus(p, id, 'retired', {}, 'referee', run)
    })
  }
}
