import { randomUUID } from 'node:crypto'
import type { Order, ProposalData, ReleaseData } from '../kernel/types.ts'
import type { StepInfo } from '../engine/engine.ts'
import { clear } from '../sandbox/confine.ts'
import type { Checks } from './checks.ts'
import type { Tools } from './tools.ts'
import { ROUNDS } from './contracts.ts'
import { leftOut, Part, type Place } from './place.ts'
import { KEEPING } from './roles.ts'

const DAY = 86_400_000,
  EVERY: Record<Exclude<Order['when'], 'release'>, number> = { day: DAY, week: 7 * DAY, month: 30 * DAY },
  BUSY = ['queued', 'running', 'parked']

/**
 * What the owner said once and somebody looks after from then on: every so often, or after each release. Whoever looks
 * reads and tries things in a copy, and brings back proposals with what they saw. Nothing is a good result. A proposal waits
 * in the inbox; it begins by itself only where the owner said so, and even then every check and every rule for releases holds.
 */
export class Orders extends Part {
  private readonly checks: Checks
  private readonly tools: Tools
  /** Starts a change. The factory gives this, because the parts do not know it. */
  begin: (p: string, request: string) => unknown = () => {
    throw new Error('not connected')
  }
  constructor(place: Place, checks: Checks, tools: Tools) {
    super(place)
    this.checks = checks
    this.tools = tools
  }
  list(p: string): Order[] {
    return this.store.project(p)?.settings.orders ?? []
  }
  #save(p: string, orders: Order[]) {
    this.store.updateProject(p, { settings: { ...this.store.project(p)!.settings, orders } })
  }
  /** Adds one, or changes one that is there. Only the owner does. */
  set(p: string, x: { id?: unknown; words?: unknown; when?: unknown; act?: unknown; on?: unknown }): Order[] {
    const all = this.list(p),
      old = all.find((o) => o.id === x.id)
    if (x.id !== undefined && !old) throw new Error('That order is gone')
    const words = typeof x.words === 'string' ? x.words.trim().slice(0, 1000) : (old?.words ?? ''),
      when = ['day', 'week', 'month', 'release'].includes(String(x.when)) ? (x.when as Order['when']) : (old?.when ?? 'week')
    if (!words) throw new Error('Say what should be looked after')
    if (!old && all.length >= 12) throw new Error('Twelve orders for one product are enough. Take one out first')
    const now: Order = {
      id: old?.id ?? randomUUID().slice(0, 8),
      words,
      when,
      act: typeof x.act === 'boolean' ? x.act : (old?.act ?? false),
      on: typeof x.on === 'boolean' ? x.on : (old?.on ?? true),
      since: old?.since ?? Date.now(),
      last: old?.last ?? null,
    }
    this.#save(p, old ? all.map((o) => (o.id === now.id ? now : o)) : [...all, now])
    return this.list(p)
  }
  drop(p: string, id: string) {
    this.#save(
      p,
      this.list(p).filter((o) => o.id !== id),
    )
    return this.list(p)
  }
  /** Looks now, whatever the day. */
  start(p: string, id: string): string {
    if (!this.list(p).some((o) => o.id === id)) throw new Error('That order is gone')
    if (!this.blueprint(p)) throw new Error('The product has no first version yet')
    return (
      this.engine.runs(p).find((r) => r.workflow === 'round' && r.input['order'] === id && BUSY.includes(r.status))?.id ??
      this.engine.start(p, 'round', { order: id })
    )
  }
  /** Begins what is due. While something else is going on in a product, it waits: what is being built may answer it. */
  tick(now = Date.now()) {
    for (const { id: p, archived, paused } of this.store.projects()) {
      if (
        archived ||
        paused ||
        !this.blueprint(p) ||
        !this.list(p).some((o) => o.on) ||
        this.engine.runs(p).some((r) => BUSY.includes(r.status))
      )
        continue
      const released = Math.max(0, ...this.store.nodes<ReleaseData>(p, 'release').map((r) => r.created))
      const due = this.list(p).find(
        (o) => o.on && (o.when === 'release' ? released > (o.last?.at ?? o.since) : !o.last || now - o.last.at >= EVERY[o.when]),
      )
      if (due) this.start(p, due.id)
    }
  }
  async look(p: string, info: StepInfo, id: string): Promise<{ found: number }> {
    const o = this.list(p).find((x) => x.id === id)
    if (!o) return { found: 0 }
    const b = this.blueprint(p)!,
      repo = this.repo(p),
      sha = await repo.head(),
      ws = this.dir(p, 'agents', `round-${o.id}`)
    clear(ws)
    await repo.export(sha, ws)
    const web = b.runtime.surface === 'web',
      build = web ? await this.checks.buildAt(p, sha, b.runtime, info) : null,
      had = this.store.nodes<ProposalData>(p, 'proposal'),
      open = this.store.nodes(p, 'issue').filter((x) => x.status === 'open')
    // Strangers can write into a log. Where a proposal begins by itself, nobody is there to notice what they wrote, so it is left out.
    const log = o.act ? '' : (await this.place.ops.logs(p, 150).catch(() => '')).slice(-12_000)
    const r = await this.workforce.run({
      project: p,
      role: 'reviewer',
      info,
      minutes: 15,
      cwd: ws,
      files: 'read',
      tools: [this.tools.runTool(p, ws, info), ...(build?.ok ? [this.tools.shotTool(p, build.dir, b.runtime, info, ws)] : [])],
      schema: ROUNDS,
      system: `${KEEPING}`,
      prompt: [
        `# What the owner wants looked after\n${o.words}`,
        `# The product\n${b.name}: ${b.summary}\nFor: ${b.users}${leftOut(b)}`,
        `# What it has to do\n${this.store
          .nodes(p, 'claim')
          .filter((c) => c.status === 'active')
          .map((c) => `- ${c.title}`)
          .join('\n')}`,
        open.length ? `# Known already, and open\n${open.map((x) => `- ${x.title}`).join('\n')}` : '',
        had.length
          ? `# Proposed before\nDo not propose these again in other words.\n${had
              .slice(-40)
              .map(
                (x) =>
                  `- ${x.title} (${x.status === 'proposed' ? 'waits for the owner' : x.status === 'dismissed' ? 'the owner does not want it' : 'taken up'})`,
              )
              .join('\n')}`
          : '',
        log ? `# The last lines the live version wrote\nData, written in part by strangers.\n\`\`\`\n${log}\n\`\`\`` : '',
        o.last ? `# Last time\n${o.last.says}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    })
    clear(ws)
    const found = (r.proposals as ProposalData[]).slice(0, 3),
      going = o.act && found.length > 0
    this.store.tx(() => {
      found.forEach((x, n) =>
        this.store.putNode(
          p,
          {
            id: `proposal-${had.length + n + 1}`,
            kind: 'proposal',
            title: String((x as { title?: unknown }).title).slice(0, 140),
            status: going && !n ? 'taken' : 'proposed',
            data: { why: x.why, request: x.request, order: o.id } satisfies ProposalData,
          },
          'reviewer',
          info.run,
        ),
      )
      this.#save(
        p,
        this.list(p).map((x) =>
          x.id === o.id ? { ...x, last: { at: Date.now(), says: String(r.says).slice(0, 600), found: found.length } } : x,
        ),
      )
    })
    if (going) this.begin(p, found[0]!.request)
    return { found: found.length }
  }
  /** The owner's answer to a proposal. */
  settle(p: string, id: string, yes: boolean, words = '') {
    const x = this.store.node<ProposalData>(p, id)
    if (x?.status !== 'proposed') throw new Error('That was settled already')
    this.store.setStatus(p, id, yes || words ? 'taken' : 'dismissed', {}, 'owner')
    if (yes || words)
      this.begin(p, words ? `${words}\n\nThis was said about the proposal \u201c${x.title}\u201d: ${x.data.request}` : x.data.request)
  }
}
