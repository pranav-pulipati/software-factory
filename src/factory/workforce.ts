import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { totalmem } from 'node:os'
import { join } from 'node:path'
import type { Store } from '../kernel/store.ts'
import type { Limits, CapacityView, Role, Station } from '../kernel/types.ts'
import { Parked, type StepInfo } from '../engine/engine.ts'
import { AgentError, CapacityError, Inbox, type Provider, type Tool } from '../agents/provider.ts'
import { Extensions } from '../agents/extensions.ts'
import type { Schema } from '../agents/schema.ts'
import { validate } from '../agents/schema.ts'
import { choose, type Choice, type Trial } from './allocation.ts'
import { fit, harder, LADDERS, type Facts, type Fit, type Outcome } from './fitting.ts'

/** How long a role usually has, in minutes. Which model it is and how hard it thinks is fitted to each task (fitting.ts). */
export const MINUTES: Record<Role, number> = {
  interviewer: 5,
  researcher: 12,
  architect: 12,
  designer: 30,
  qa: 20,
  builder: 40,
  engineer: 60,
  helper: 15,
  visitor: 8,
  referee: 8,
  reviewer: 10,
  security: 15,
  'design-review': 12,
  historian: 4,
}
const EFFORTS = ['low', 'medium', 'high'] as const
const CAPACITY_CEILING = 0.97

export interface Assignment {
  project: string
  role: Role
  info: StepInfo
  system: string
  prompt: string
  cwd: string
  files: 'none' | 'read' | 'write'
  web?: boolean
  tools?: Tool[]
  schema?: Schema
  /** A certain model, for an exam. */
  spec?: string
  /** How long it may take in all, where the usual time of its role is not enough. */
  minutes?: number
  /** What is known about this very task, from which the model and its effort follow. */
  facts?: Facts
  /** What to say to this agent when it was cut off by a limit, a pause or a restart and goes on. Without it, somebody new starts. */
  going?: string
  /** What was said is kept, for whoever goes on with it. */
  keep?: boolean
  /** Goes on in the conversation of somebody who finished before, in the same run, and says this instead of the prompt. If it is gone, somebody new starts with the prompt. */
  after?: { role: Role; cwd: string; say: string }
  /** Where the factory itself writes to the agent while it works. */
  inbox?: Inbox
  /** Receives the agent once it has answered, still there and able to be asked again. Whoever takes it has to dismiss it. */
  stay?(again: Again): void
  /** Semantic checks a schema cannot express. Problems go back to the agent once. */
  review?(output: any): string[]
}

/** An agent that answered and stayed. `ask` counts as work of its own, in the given role. */
export interface Again {
  ask(role: Role, text: string, info: StepInfo): Promise<{ text: string; output: any }>
  end(): void
}

/** Who does which part of the way from an idea to a product. */
export const STEPS: Record<Station['id'], Role[]> = {
  understand: ['interviewer', 'researcher'],
  promise: ['architect'],
  design: ['designer', 'visitor'],
  build: ['builder', 'engineer', 'helper'],
  try: ['qa', 'referee'],
  review: ['reviewer', 'security', 'design-review'],
  release: [],
  watch: ['historian'],
}
/** Every wording the owner ever gave a step, the newest last. An empty one takes the words away again. */
export type Ways = Partial<Record<Station['id'], { text: string; at: number }[]>>
const added = (ways: Ways, role: Role) => {
  const id = (Object.keys(STEPS) as Station['id'][]).find((x) => STEPS[x].includes(role)),
    text = id && ways[id]?.at(-1)?.text
  return text
    ? `\n\n# How the owner wants this step to be done\n${text}\n\nThis adds to your instructions. It never loosens what is promised, how it is tried, or what form your answer has.`
    : ''
}

/** How a message begins that tells of a limit the owner set. */
export const LIMIT = 'Your limit'

/** Runs agents: picks the model, limits concurrency, records usage and activity, respects capacity. */
export class Workforce {
  #store: Store
  #providers: Map<string, Provider>
  #home: string
  #running = 0
  #queue: (() => void)[] = []
  /** How many work at once. One takes a few hundred megabytes, and what it tries takes as much again. */
  limit = Math.max(4, Math.min(12, Math.floor(totalmem() / 1.5e9)))
  /** Agents at work, by session. */
  readonly inboxes = new Map<string, Inbox>()
  readonly extensions: Extensions
  /** The agent whose tool is being served. Whoever starts meanwhile, works for it. */
  #serving = new AsyncLocalStorage<string>()
  constructor(store: Store, providers: Provider[], home: string) {
    this.extensions = new Extensions(home)
    this.#store = store
    this.#home = home
    this.#providers = new Map(providers.map((p) => [p.name, p]))
  }
  get models() {
    return [...new Set(Object.values(LADDERS).flatMap((r) => r.steps.map((x) => x.split('@')[0]!)))]
  }
  capacity(): CapacityView | null {
    const c = this.#store.setting<CapacityView | null>('capacity', null)
    return c && c.resetsAt > Date.now() ? c : null
  }
  limits(): Limits {
    return { day: null, work: null, ...this.#store.setting<Partial<Limits>>('limits', {}) }
  }
  /**
   * The owner's limits hold before somebody begins, and never for whoever is called by an agent at work: a builder whose
   * reviewer is refused would hand in what nobody looked at. So what is under way is finished with all its tests.
   */
  #within(run: string) {
    const l = this.limits(),
      used = (where: string, x: string | number) =>
        Number(this.#store.get(`SELECT coalesce(sum(cost),0) c FROM sessions WHERE ${where}`, x)!.c)
    if (this.#serving.getStore()) return
    if (l.work !== null && used('run=?', run) >= l.work)
      throw new Parked(`${LIMIT} for one piece of work, $${l.work.toFixed(2)}, is reached`, Date.now() + 365 * 86400_000)
    const now = new Date(),
      today = new Date(now.getFullYear(), now.getMonth(), now.getDate()),
      tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    if (l.day !== null && used('started>=?', today.getTime()) >= l.day)
      throw new Parked(`${LIMIT} for a day, $${l.day.toFixed(2)}, is reached`, tomorrow.getTime())
  }
  /** Somebody else is signed in now: what was known about the plan no longer holds, and what agents that began before still report is about the old one. */
  forgetCapacity() {
    this.#plan++
    this.#store.setSetting('capacity', null)
  }
  #plan = 0
  logPath(project: string, session: string) {
    return join(this.#home, 'projects', project, 'sessions', `${session}.jsonl`)
  }
  log(project: string, session: string): { ts: number; text: string }[] {
    const p = this.logPath(project, session)
    return existsSync(p)
      ? readFileSync(p, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : []
  }
  /** What exams have shown, over all products. */
  trials(): Trial[] {
    return this.#store.setting<Trial[]>('trials', []).map((t) => (t.spec.includes('@') ? t : { ...t, spec: `${t.spec}@medium` }))
  }
  /** What came of real work, over all products. */
  outcomes(): Outcome[] {
    return this.#store.setting<Outcome[]>('outcomes', [])
  }
  /** One sitting has luck in it, so several count together. */
  learn(more: Trial[]) {
    this.#store.setSetting('trials', [...this.trials(), ...more].slice(-6000))
  }
  chosen(role: Role): Choice {
    return choose(this.trials(), role, LADDERS[role].steps[LADDERS[role].from[1]]!, (s) => this.#providers.has(s.slice(0, s.indexOf(':'))))
  }
  /** Who does this very task, and why. The owner's word goes first, then what an exam found, then what its facts and earlier outcomes say. */
  fits(project: string, role: Role, facts: Facts = {}): Fit | { spec: string; why: string } {
    const own =
      this.#store.project(project)?.settings.models?.[role] ?? this.#store.setting<Partial<Record<Role, string>>>('models', {})[role]
    if (own) return { spec: own, why: 'You chose it' }
    const c = this.chosen(role),
      first = c.basis === 'measured' ? c.spec : undefined
    // An exam can find somebody best who is on no ladder. They do the work until it is sent back.
    return first && !LADDERS[role].steps.includes(first) && !facts.refused
      ? { spec: first, why: c.why }
      : fit(role, facts, this.outcomes(), first)
  }
  route(project: string, role: Role, facts?: Facts, exam?: string) {
    const f = exam ? { spec: exam, why: 'It sits an exam' } : this.fits(project, role, facts),
      spec = f.spec.includes('@') ? f.spec : `${f.spec}@medium`
    const at = spec.indexOf(':'),
      [model, effort] = spec.slice(at + 1).split('@')
    const provider = this.#providers.get(spec.slice(0, at))
    if (!provider) throw new Error(`No provider named "${spec.slice(0, at)}" is configured (role ${role})`)
    return { provider, model: model!, effort: EFFORTS.find((x) => x === effort) ?? ('medium' as const), spec, fit: f }
  }

  /** The owner writes to an agent that is working. */
  tell(project: string, session: string, text: string) {
    const inbox = this.inboxes.get(session),
      s = this.#store.sessions(project).find((x) => x.id === session)
    if (!inbox || !s) throw new Error('That agent has finished. Ask for a change instead')
    inbox.send(text)
    appendFileSync(this.logPath(project, session), JSON.stringify({ ts: Date.now(), text: `You: ${text}` }) + '\n')
    this.#store.emit(project, 'agent.told', { session, role: s.role, text: text.slice(0, 500) }, 'owner', s.run)
    return s
  }

  async run(a: Assignment): Promise<any> {
    const out = await this.#once(a, a.prompt)
    const problems = a.review?.(out) ?? []
    if (!problems.length) return out
    this.#store.emit(a.project, 'agent.rejected', { role: a.role, problems: problems.slice(0, 20) }, 'factory', a.info.run)
    const again = await this.#once(
      { ...a, facts: { ...a.facts, refused: (a.facts?.refused ?? 0) + 1 } },
      `${a.prompt}\n\n# Your previous answer was rejected\n${problems.map((p) => `- ${p}`).join('\n')}\n\nPrevious answer:\n${JSON.stringify(out)}\n\nReturn a complete corrected answer.`,
    )
    const left = a.review!(again)
    if (left.length) throw new AgentError(`The ${a.role} could not produce a valid result: ${left.slice(0, 6).join('; ')}`)
    return again
  }

  async #once(a: Assignment, prompt: string): Promise<any> {
    const cap = this.capacity(),
      { provider, model, effort, spec, fit: fitted } = this.route(a.project, a.role, a.facts, a.spec)
    if (provider.name === 'claude' && cap && cap.fiveHour >= CAPACITY_CEILING)
      throw new Parked('The model plan is nearly used up', cap.resetsAt)
    this.#within(a.info.run)
    // A missing folder would otherwise look as if the program were missing. Whoever reads no files only needs a place to stand.
    if (a.files === 'none') mkdirSync(a.cwd, { recursive: true })
    else if (!existsSync(a.cwd)) throw new Error(`The workspace of the ${a.role} is missing: ${a.cwd}`)
    await this.#acquire(a.info.signal, a.role === 'builder' || a.role === 'engineer')
    const talks = provider.capabilities.resumes && (a.going || a.keep || a.after),
      off = talks && a.going ? this.#store.cutOff(a.info.run, a.info.key, a.role, spec) : null,
      left = talks && a.after && !off ? this.#store.leftBy(a.info.run, a.after.role, spec) : null
    const conversation = !talks
      ? undefined
      : {
          id: off?.id ?? left?.id ?? randomUUID(),
          ...(off ? { going: a.going!, paid: off.paid } : left ? { going: a.after!.say, paid: left.paid, from: a.after!.cwd } : {}),
          ...(a.keep ? { keep: true } : {}),
        }
    const s = this.#store.startSession({
      project: a.project,
      run: a.info.run,
      step: a.info.key,
      role: a.role,
      model: spec,
      parent: this.#serving.getStore(),
      conversation: conversation?.id,
      why: fitted.why,
    })
    const log = this.logPath(a.project, s)
    mkdirSync(join(log, '..'), { recursive: true })
    const speaks = (session: string, role: Role, run: string) => (text: string) => {
      appendFileSync(this.logPath(a.project, session), JSON.stringify({ ts: Date.now(), text }) + '\n')
      this.#store.emit(a.project, 'agent.activity', { session, role, text: text.slice(0, 200) }, role, run)
    }
    let say = speaks(s, a.role, a.info.run)
    const inbox = a.inbox ?? new Inbox()
    this.inboxes.set(s, inbox)
    // What becomes known while it works can ask for more thought, in the same session. Never for less, and never against the owner's word.
    let facts = a.facts ?? {},
      now = spec
    inbox.verdict = undefined
    if ('weight' in fitted)
      inbox.learn = (more) => {
        const next =
            more === 'refused'
              ? harder(a.role, now)
              : ((facts = { ...facts, ...more }), this.fits(a.project, a.role, { ...facts, refused: 0 }).spec),
          steps = LADDERS[a.role].steps
        if (
          !next ||
          next.split('@')[0] !== now.split('@')[0] ||
          steps.indexOf(next) <= steps.indexOf(now) ||
          !inbox.level(next.split('@')[1]!)
        )
          return
        this.#store.emit(
          a.project,
          'agent.raised',
          {
            session: s,
            role: a.role,
            from: now,
            to: next,
            why: more === 'refused' ? 'Its work was sent back' : this.fits(a.project, a.role, facts).why,
          },
          'factory',
          a.info.run,
        )
        now = next
      }
    let stopped = { inputTokens: 0, outputTokens: 0, costUsd: 0 }
    const none = stopped,
      plan = this.#plan
    try {
      const own = await this.extensions.lend(a.project, a.role, (text) => say(text), a.info.signal)
      const r = await provider.run({
        model,
        effort,
        system: a.system + added(this.#store.setting<Ways>('ways', {}), a.role) + own.note,
        prompt,
        cwd: a.cwd,
        files: a.files,
        web: a.web ?? false,
        tools: [...(a.tools ?? []), ...own.tools].map((t): Tool => ({
          ...t,
          run: (x, signal) => this.#serving.run(s, () => t.run(x, signal)),
        })),
        schema: a.schema,
        check: a.review,
        timeoutMs: (a.minutes ?? MINUTES[a.role]) * 60000,
        signal: a.info.signal,
        inbox,
        stay: !!a.stay,
        conversation,
        onActivity: (text) => say(text),
        onStopped: (u) => {
          stopped = u
        },
        onCapacity: (c) => {
          if (plan === this.#plan) this.#store.setSetting('capacity', c)
        },
      })
      const bad = a.schema ? validate(a.schema, r.output) : []
      if (bad.length) throw new AgentError(`The ${a.role} returned malformed output: ${bad.slice(0, 5).join('; ')}`, r)
      this.#store.endSession(s, { ok: true, later: !!a.keep, ...r, summary: String(r.output?.summary ?? r.output?.note ?? r.text ?? '') })
      if ('weight' in fitted && !a.facts?.refused && inbox.verdict !== undefined)
        this.#store.setSetting(
          'outcomes',
          [
            ...this.outcomes(),
            { role: a.role, weight: fitted.weight, spec, held: inbox.verdict, costUsd: r.costUsd, at: Date.now() },
          ].slice(-3000),
        )
      const stays = r.stays
      if (stays && !(a.review?.(r.output) ?? []).length)
        a.stay!({
          end: () => stays.end(),
          ask: async (role, text, info) => {
            await this.#acquire(info.signal, true)
            const n = this.#store.startSession({
              project: a.project,
              run: info.run,
              step: info.key,
              role,
              model: spec,
              parent: this.#serving.getStore(),
            })
            say = speaks(n, role, info.run)
            try {
              const x = await stays.ask(text, MINUTES[role] * 60000, info.signal)
              this.#store.endSession(n, { ok: true, ...x, summary: String(x.output?.summary ?? x.text) })
              return { text: x.text, output: x.output }
            } catch (e: any) {
              this.#store.endSession(n, { ok: false, ...(e instanceof AgentError ? e.usage : none), summary: String(e?.message ?? e) })
              throw e
            } finally {
              this.#release()
            }
          },
        })
      else stays?.end()
      return r.output ?? r.text
    } catch (e: any) {
      this.#store.endSession(s, {
        ok: false,
        later: a.info.signal.aborted || e instanceof CapacityError,
        ...(e instanceof AgentError || e instanceof CapacityError ? e.usage : stopped),
        summary: String(e?.message ?? e),
      })
      if (e instanceof CapacityError) throw new Parked(e.message, plan === this.#plan ? e.until : Date.now())
      throw e
    } finally {
      this.inboxes.delete(s)
      inbox.learn = () => {}
      this.#release()
    }
  }
  /** An agent that waits for others gives its place to them, or a full house would wait for itself. */
  async aside<T>(work: () => Promise<T>): Promise<T> {
    this.#release()
    try {
      return await work()
    } finally {
      this.#running++
    }
  }
  /** Building takes longest, so a builder never waits behind the others. */
  #acquire(signal: AbortSignal, first: boolean) {
    if (this.#running < this.limit) {
      this.#running++
      return Promise.resolve()
    }
    return new Promise<void>((ok, no) => {
      const go = () => {
        signal.removeEventListener('abort', stop)
        this.#running++
        ok()
      }
      const stop = () => {
        this.#queue = this.#queue.filter((x) => x !== go)
        no(signal.reason)
      }
      signal.addEventListener('abort', stop, { once: true })
      first ? this.#queue.unshift(go) : this.#queue.push(go)
    })
  }
  #release() {
    this.#running--
    this.#queue.shift()?.()
  }
}
