import { clear } from '../sandbox/confine.ts'
import type { Blueprint, Runtime, TaskData } from '../kernel/types.ts'
import { all, type StepInfo } from '../engine/engine.ts'
import type { Tool } from '../agents/provider.ts'
import { list, obj, str } from '../agents/schema.ts'
import * as C from './contracts.ts'
import { safeName } from './git.ts'
import { HARNESS_GUIDE, PROMISES } from './roles.ts'
import { fold } from './shared.ts'
import { forChecking } from './recall.ts'
import { harness } from './verify.ts'
import type { Again } from './workforce.ts'
import { Part, Place } from './place.ts'
import type { Checks } from './checks.ts'
import type { Showing } from './shown.ts'
import type { Work } from './work.ts'

/** What a product promises: how a plan is written down, and how a change says what will be true and gets its hidden checks. */
export class Planning extends Part {
  #checks: Checks
  #showing: Showing
  #work: Work
  constructor(place: Place, checks: Checks, showing: Showing, work: Work) {
    super(place)
    this.#checks = checks
    this.#showing = showing
    this.#work = work
  }
  interview(p: string) {
    return `# Idea\n${this.store.project(p)!.idea}\n\n# Interview\n${this.store
      .nodes<any>(p, 'question')
      .map((q) => `Q: ${q.data.question}\nA: ${q.data.answer} (${q.data.by === 'owner' ? 'owner' : 'recommended default, accepted'})`)
      .join('\n\n')}`
  }
  save(p: string, b: Blueprint, change: string, run: string) {
    const s = this.store
    s.tx(() => {
      const old = new Set(this.blueprint(p)?.contract.split('\n')),
        node = change ? s.node<{ wrote?: string[] }>(p, change) : undefined
      // Kept with the change, so that it can take its own words out of the contract again.
      if (node)
        s.setStatus(p, change, node.status, {
          wrote: [...(node.data.wrote ?? []), ...b.contract.split('\n').filter((l) => l.trim() && !old.has(l))],
        })
      s.putNode(p, { id: 'blueprint', kind: 'decision', title: b.name, status: 'current', data: b }, 'architect', run)
      // The name on the product's own screens is its name, unless the owner gave it another.
      const named = s.events(p, 0, 1e9).findLast((e) => e.type === 'project.updated' && typeof e.data['name'] === 'string')
      if (named?.actor === 'interviewer' && b.name.trim() && b.name !== s.project(p)!.name)
        s.updateProject(p, { name: b.name.trim() }, 'architect')
      const keep = new Set<string>()
      for (const cap of b.capabilities) {
        keep.add(cap.id)
        s.putNode(
          p,
          { id: cap.id, kind: 'capability', title: cap.title, status: 'active', data: { summary: cap.summary } },
          'architect',
          run,
        )
        s.unlink(p, cap.id, 'has-claim')
        for (const cl of cap.claims) {
          keep.add(cl.id)
          // Proof belongs to a statement. Reworded, it has to be earned again.
          const old = s.node(p, cl.id)
          if (old && old.title !== cl.statement) s.expireClaim(p, cl.id, 'The claim was reworded')
          s.putNode(
            p,
            {
              id: cl.id,
              kind: 'claim',
              title: cl.statement,
              status: 'active',
              data: { importance: cl.importance, name: cl.name ?? (old?.title === cl.statement ? old.data['name'] : undefined) },
            },
            'architect',
            run,
          )
          s.link(p, cap.id, 'has-claim', cl.id)
        }
      }
      for (const k of ['capability', 'claim'] as const)
        for (const n of s.nodes(p, k)) if (!keep.has(n.id) && n.status === 'active') s.setStatus(p, n.id, 'retired', {}, 'architect', run)
      const id = (t: string) => (change ? `${change}.${t}` : t),
        whole = !change && b.tasks.length === 1
      for (const t of b.tasks) {
        const at = change ? s.node<TaskData>(p, id(t.id)) : undefined // already begun
        s.putNode(
          p,
          {
            id: id(t.id),
            kind: 'task',
            title: t.title,
            status: at?.status ?? 'planned',
            data: {
              ...t,
              id: id(t.id),
              dependsOn: t.dependsOn.map(id),
              attempts: at?.data.attempts ?? 0,
              ...(at?.data.direct
                ? {
                    direct: true,
                    instructions: at.data.instructions,
                    ...(at.data.settled === undefined ? {} : { settled: at.data.settled }),
                    ...(at.data.caught ? { caught: at.data.caught } : {}),
                  }
                : {}),
              ...(whole
                ? {
                    direct: true,
                    whole,
                    instructions: `${this.interview(p)}${t.instructions ? `\n\n# Notes of the architect\n${t.instructions}` : ''}`,
                  }
                : {}),
            },
          },
          'architect',
          run,
        )
        for (const x of t.claims) s.link(p, id(t.id), 'implements', x)
        for (const d of t.dependsOn) s.link(p, id(t.id), 'depends-on', id(d))
        if (change) s.link(p, change, 'caused', id(t.id))
      }
      const n = s.nodes(p, 'decision').length
      b.decisions.forEach((d, i) =>
        s.putNode(p, { id: `decision-${n + i}`, kind: 'decision', title: d.title, status: 'made', data: d }, 'architect', run),
      )
    })
  }
  /**
   * A change that is taken back takes its promises with it: what it added is withdrawn, what it reworded says again what it
   * said before, and what it wrote into the contract goes. A promise that a later change put into other words stays with that one.
   */
  takeBack(p: string, change: string, runs: Set<string>) {
    const s = this.store,
      b = this.blueprint(p)!,
      said = new Map<string, { title: string; mine: boolean }[]>()
    for (const e of s.events(p, 0, 1e9))
      if (e.type === 'claim.active' || e.type === 'decision.made') {
        const all = said.get(String(e.data['id'])) ?? []
        all.push({ title: String(e.data['title']), mine: !!e.run && runs.has(e.run) })
        said.set(String(e.data['id']), all)
      }
    const added = new Set((s.node<{ wrote?: string[] }>(p, change)?.data.wrote ?? []).filter(Boolean))
    const capabilities = b.capabilities
      .map((cap) => ({
        ...cap,
        claims: cap.claims.flatMap((cl) => {
          const all = said.get(cl.id) ?? [],
            first = all.findIndex((x) => x.mine)
          if (first < 0 || !all.some((x) => x.mine && x.title === cl.statement)) return [cl]
          return first ? [{ ...cl, statement: all[first - 1]!.title }] : []
        }),
      }))
      .filter((cap) => cap.claims.length)
    s.tx(() => {
      this.save(
        p,
        {
          ...b,
          capabilities,
          contract: b.contract
            .split('\n')
            .filter((l) => !added.has(l))
            .join('\n'),
          tasks: [],
          decisions: [],
        },
        '',
        '',
      )
      for (const d of s.nodes(p, 'decision'))
        if (d.status === 'made' && said.get(d.id)?.some((x) => x.mine)) s.setStatus(p, d.id, 'taken-back', {}, 'owner')
    })
  }
  /** One session writes the promises of a change and a check for each. It never sees the change being built, and answers for its checks afterwards. */
  async promise(p: string, info: StepInfo, request: string, change: string, more: string, tell: (said: string) => void) {
    const before = this.blueprint(p)!,
      auto = !this.asks(p, 'plan'),
      cwd = this.dir(p, 'agents', `promises-${safeName(change)}`),
      released = this.#checks.before(p, null),
      title = this.store.node(p, `${change}.work`)!.title
    clear(cwd)
    await this.repo(p).export(await this.repo(p).head(), cwd)
    const settled = await this.#work.intent.settled(p, this.store.node<TaskData>(p, `${change}.work`)!.data, info.signal)
    // Sources as they were sent, and the setup several of them take something from.
    const good = new Map<string, string>(),
      sent = new Map<string, string>()
    let setup: string | null = null
    let plan: Blueprint | null = null,
      asked: any = null,
      said = '',
      broken: string[] = [],
      dispute: { dir: string; runtime: Runtime; claims: string[]; mended: Map<string, string>; product: Map<string, string> } | null = null
    const promise: Tool = {
      name: 'promise',
      description: 'Write down what the change promises. Call it once, first; call it again only to correct it.',
      input: C.PROMISES,
      run: async (x) => {
        // Other changes may have been written down since this one began.
        const now0 = this.blueprint(p)!,
          known = new Set(now0.contract.split('\n')),
          old = new Map(now0.capabilities.flatMap((y) => y.claims).map((y) => [y.id, y.statement]))
        const taken = new Set(
          this.store
            .nodes<TaskData>(p, 'task')
            .filter((t) => t.data.direct && t.status !== 'done' && t.id !== `${change}.work`)
            .flatMap((t) => t.data.claims),
        )
        const r = C.applyChange(now0, C.asChange(x, now0, title)),
          problems = [
            ...r.problems,
            ...C.lintBlueprint(r.plan, now0.capabilities),
            ...r.plan.tasks[0]!.claims.filter((y) => taken.has(y)).map(
              (y) => `${y} belongs to another change that is being built. Use another id, and leave that promise as it is.`,
            ),
          ]
        if (problems.length) return { text: `Not accepted:\n${problems.map((y) => `- ${y}`).join('\n')}` }
        plan = r.plan
        asked = x
        this.#showing.name(p, change, x.called)
        if (x.sensitive) plan.tasks[0]!.sensitive = true
        good.clear()
        sent.clear()
        const now = new Map(plan.capabilities.flatMap((y) => y.claims).map((y) => [y.id, y.statement]))
        broken = auto ? [] : [...old].filter(([id, s]) => now.get(id) !== s).map(([, s]) => s)
        said = `The promises of this change are written down now. They are binding, and independent QA is writing its checks from them. Bring your work in line where it differs.\n\n# What must be true when you are done\n${plan.tasks[0]!.claims.map((y) => `- ${now.get(y)}`).join('\n') || '- Nothing new. What held before still has to.'}\n\n# New or changed in the contract\n${
          plan.contract
            .split('\n')
            .filter((l) => !known.has(l))
            .join('\n')
            .trim() || 'Nothing.'
        }`
        // A change that only adds to the product needs no approval; one that alters a promise already made does.
        if (!broken.length) {
          this.save(p, plan, change, info.run)
          tell(said)
        }
        return {
          text: `Written down. Now write the check of each of these, all in one call of write_checks: ${plan.tasks[0]!.claims.join(', ') || 'none, so finish now'}`,
        }
      },
    }
    const write: Tool = {
      name: 'write_checks',
      description:
        'Write checks and try each at once: against a product that does nothing, and against the current version. Give all of them in one call, and afterwards only those that need correcting.',
      input: obj(
        {
          setup: str(
            "what several checks begin with, as one module they import from './setup.mjs'; only when at least two need it. Sent alone, it replaces the last one in every check that uses it",
          ),
          checks: list(obj({ claim: str('claim id'), source: str('the whole module') })),
        },
        ['setup'],
      ),
      run: async (a) => {
        if (!plan) throw new Error('call promise first')
        for (const x of a.checks) sent.set(x.claim, x.source)
        if (a.setup) {
          setup = a.setup
          const given = new Set(a.checks.map((x: { claim: string }) => x.claim))
          for (const [claim, source] of sent)
            if (
              !given.has(claim) &&
              /['"]\.\/setup\.mjs['"]/.test(source) &&
              (dispute ? dispute.claims : plan.tasks[0]!.claims).includes(claim)
            )
              a.checks.push({ claim, source })
        }
        const checks = a.checks.map((x: { claim: string; source: string }) => ({
          claim: x.claim,
          source: fold(x.source, (f) => (f === 'setup.mjs' ? setup : null)),
        }))
        if (!checks.length) return { text: 'Nothing was sent that a check uses. A setup counts for checks that import from it.' }
        if (dispute) {
          const d = dispute
          return {
            text: (
              await all<string>(
                checks.map(async (x: { claim: string; source: string }) => {
                  if (!d.claims.includes(x.claim)) return `## ${x.claim}\nThat check did not fail. Leave it as it is.`
                  const problem = await this.#checks.vacuous(p, cwd, d.runtime, x.source, info)
                  if (problem) return `## ${x.claim}\nNot acceptable: ${problem}`
                  // A correction may not lose what the check was for: telling the new version from the old one.
                  const old =
                    released &&
                    (
                      await harness(
                        released.dir,
                        { mode: 'check', runtime: released.runtime, previous: released, source: good.get(x.claim)! },
                        cwd,
                        info.signal,
                      )
                    ).pass === false &&
                    (
                      await harness(
                        released.dir,
                        { mode: 'check', runtime: released.runtime, previous: released, source: x.source },
                        cwd,
                        info.signal,
                      )
                    ).pass
                  if (old)
                    return `## ${x.claim}\nNot acceptable: it now passes against the version without the change, so it no longer proves the claim.`
                  const r = await harness(
                    d.dir,
                    { mode: 'check', runtime: d.runtime, previous: released, source: x.source },
                    cwd,
                    info.signal,
                  )
                  d.mended.set(x.claim, x.source)
                  return `## ${x.claim}\n${r.pass ? 'Taken. It holds against the new version.' : `Taken. Against the new version it stops with:\n${r.message}${r.stack ? `\n${r.stack}` : ''}`}`
                }),
              )
            ).join('\n\n'),
          }
        }
        const wanted = plan.tasks[0]!.claims,
          out = await all<string>(
            checks.map(async (x: { claim: string; source: string }) => {
              if (!wanted.includes(x.claim)) return `## ${x.claim}\nThere is no such new claim.`
              const problem = await this.#checks.vacuous(p, cwd, plan!.runtime, x.source, info)
              if (problem) {
                good.delete(x.claim)
                return `## ${x.claim}\nNot acceptable: ${problem}`
              }
              good.set(x.claim, x.source)
              return `## ${x.claim}\n${released ? await this.#checks.againstReleased(released, x.source, cwd, info) : 'It loads, and fails against a product that does nothing.'}`
            }),
          )
        const missing = wanted.filter((x) => !good.has(x))
        return {
          text: `${out.join('\n\n')}\n\n${missing.length ? `Still to do: ${missing.join(', ')}` : 'Every claim has a check. Correct those that stop too early; otherwise finish.'}`,
        }
      },
    }
    const blame: Tool = {
      name: 'product_at_fault',
      description:
        'Only when you were told that a check of yours failed against the new version: say that the check is right and the product is not.',
      input: obj({
        claim: str('claim id'),
        observation: str(
          'for the builder: what someone using the product would see go wrong, and what the contract says instead. Never mention the check.',
        ),
      }),
      run: async (x) => {
        if (!dispute?.claims.includes(x.claim)) throw new Error('that check did not fail')
        dispute.product.set(x.claim, x.observation)
        return { text: 'Noted.' }
      },
    }
    const stay = (again: Again) => {
      const seen = new Set<string>()
      this.#checks.author.set(info.run, {
        knows: (id) => good.has(id) && !seen.has(id),
        end: () => {
          again.end()
          clear(cwd)
        },
        answer: async (failed, dir, runtime, at) => {
          for (const x of failed) seen.add(x.id)
          const d = (dispute = { dir, runtime, claims: failed.map((x) => x.id), mended: new Map(), product: new Map() })
          try {
            await again.ask(
              'referee',
              `The builder has handed in the new version. These checks of yours failed against it:\n\n${failed.map((x) => `## ${x.id}\nIt stopped with:\n${x.message}\nProduct log:\n${x.log || '(empty)'}`).join('\n\n')}\n\nDecide each from the request and the contract alone. If they require what the check wants, call product_at_fault. If the check wants something they do not state, or it uses the harness, quoting or the product wrongly, correct it with write_checks, without weakening what it proves. Do not excuse the product: when they require it and it is not there, the product is at fault. Then finish.`,
              at,
            )
            for (const [id, source] of d.mended) if (!d.product.has(id)) good.set(id, source)
            return d
          } finally {
            dispute = null
          }
        },
      })
    }
    const known = forChecking(this.store, p, request)
    await this.workforce.run({
      project: p,
      role: 'qa',
      info,
      cwd,
      files: 'read',
      stay,
      tools: [promise, write, blame],
      schema: C.CHECKS,
      system: `${PROMISES}\n\n${HARNESS_GUIDE}`,
      facts: { refused: info.attempt - 1 },
      review: () =>
        !plan
          ? ['call the promise tool first']
          : plan.tasks[0]!.claims.filter((x) => !good.has(x)).map((x) => `there is no sound check for ${x} yet`),
      prompt: `# The product\n${before.name}: ${before.summary}\nRuntime: ${JSON.stringify(before.runtime)}\nOut of scope so far: ${before.outOfScope.join('; ') || 'nothing stated'}\n\n# What it promises already\n${before.capabilities.map((x) => `${x.id} (${x.title})\n${x.claims.map((y) => `- ${y.id}: ${y.statement}`).join('\n')}`).join('\n')}\n\n# Contract\n${before.contract}\n\n# The change the owner asks for\n${request}${settled && `\n\n# What the engineer settled, because the request says so little\n${settled}`}${this.outside(p)}${more}${known && `\n\n${known}`}`,
    })
    if (!this.#checks.author.has(info.run)) clear(cwd)
    return { plan: plan!, asked, broken, said, checks: Object.fromEntries(good) }
  }
}
