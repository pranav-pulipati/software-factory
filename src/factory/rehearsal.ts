import type { Caught, TaskData } from '../kernel/types.ts'
import type { StepInfo } from '../engine/engine.ts'
import type { Inbox, Tool } from '../agents/provider.ts'
import { CONTESTED, type Checks } from './checks.ts'
import type { Gates } from './gates.ts'
import { Part, type Issue, type Place } from './place.ts'
import { safeName } from './git.ts'

/** Something that keeps work from being accepted: as its builder reads it, and as it stays on record. */
export interface Wrong {
  text: string
  /** Nothing when the work is not what is wrong. */ caught: Caught | null
}
export const notBuilt = (text: string): Wrong => ({
  text,
  caught: { by: 'build', title: 'It did not build, or its own tests failed', detail: text.slice(0, 1200) },
})
export const notHeld = (text: string): Wrong => {
  if (text.startsWith(CONTESTED)) return { text, caught: null }
  const m = /^Claim: (.*)\nObserved: ([\s\S]*)/.exec(text)
  return m ? { text, caught: { by: 'check', title: m[1]!, detail: m[2]!.slice(0, 1200) } } : notBuilt(text)
}
const SEES: Partial<Record<Issue['source'], Caught['by']>> = {
  review: 'reader',
  security: 'security',
  'design-review': 'design',
  own: 'reader',
}
/** Three rounds in a row a correction was patched, and every patch broke another rare case. */
const STEP_BACK =
  'What you changed since the last look brought this in. Do not patch on top of it. Go back to what was asked, ask yourself which part of your work makes this possible at all, and take the smallest way that leaves everything else as it was, even if that means taking out what you added.'
export const notSound = (x: Issue): Wrong => ({
  text: `Review (${x.severity}): ${x.title}\n${x.detail}${x.file ? `\nFile: ${x.file}` : ''}${x.brought ? `\n${STEP_BACK}` : ''}`,
  caught: { by: SEES[x.source] ?? 'scan', title: x.title, detail: x.detail.slice(0, 1200), ...(x.rule ? { rule: x.rule } : {}) },
})

/**
 * Tries and reads work that stands but is still being polished, so that whoever polishes it hears early what does not
 * hold, and a wrong check is put right before it can hold anything up. Nothing here accepts or rejects anything: the
 * hand-in tries all of it again, on the commit that lands.
 */
export class Rehearsal extends Part {
  private readonly checks: Checks
  private readonly gates: Gates
  constructor(place: Place, checks: Checks, gates: Gates) {
    super(place)
    this.checks = checks
    this.gates = gates
  }
  /** Readings of unfinished work that go on now: the reading at the hand-in goes on from them. */
  early = new Map<string, Promise<unknown>>()
  /** What an early reading found after the work was handed in already. */
  #late = new Map<string, Awaited<ReturnType<Gates['read']>>>()
  #trying = new Map<string, { over: Promise<unknown>; stop: () => void }>()
  /** The work is handed in, so all of it is tried again. Whoever is correcting a check finishes that first. */
  async enough(p: string, id: string) {
    const at = this.#trying.get(`${p} ${id}`)
    at?.stop()
    await at?.over
  }
  forget(p: string, id: string) {
    this.early.delete(`${p} ${id}`)
    this.#late.delete(`${p} ${id}`)
    this.#trying.delete(`${p} ${id}`)
  }
  #begun = new Map<
    string,
    { over: Promise<unknown>; /** Set while its maker waits with a finished hand-in. */ waits: ((text: string) => void) | null }
  >()
  async begin(p: string, info: StepInfo, id: string, inbox: Inbox, checks: Promise<unknown>) {
    const key = `${p} ${id}`,
      name = safeName(id),
      repo = this.repo(p),
      s = this.store
    if (this.#begun.has(key)) return
    const at = { over: Promise.resolve() as Promise<unknown>, waits: null as ((text: string) => void) | null }
    this.#begun.set(key, at)
    let sha: string
    try {
      await repo.commit(name, 'As it stood when its maker first looked at it')
      sha = await repo.head(`task/${name}`)
    } catch {
      return
    }
    const t = s.node<TaskData>(p, id)!.data
    const say = (wrong: Wrong[], who: string) => {
      if (!wrong.length || info.signal.aborted) return
      const now = s.node<TaskData>(p, id)!
      s.setStatus(
        p,
        id,
        now.status,
        { caught: [...(now.data.caught ?? []), ...wrong.flatMap((w) => w.caught ?? [])].slice(-40) },
        'verifier',
        info.run,
      )
      const text = `${who} your work as it stood when you first looked at it. You may have changed some of this since. Put right what is still so, and hand in then:\n\n${wrong.map((w) => w.text).join('\n\n')}`
      if (at.waits) at.waits(text)
      else inbox.tell(text)
    }
    const trying = (async () => {
      const build = await this.checks.buildAt(p, sha, this.blueprint(p)!.runtime, info)
      if (!build.ok) return // its maker is in the middle of something
      await checks
      say((await this.checks.runClaims(p, info, sha, build.dir, t.claims, 'attempt')).failures.map(notHeld), 'Every promise was tried on')
    })()
    const reading = this.gates
      .read(p, info, {
        key: t.id,
        sha,
        base: null,
        dir: repo.dir(name),
        asked: t.instructions,
        promised: t.claims.map((x) => `- ${s.node(p, x)?.title ?? x}`).join('\n'),
        careful: true,
        whole: true,
      })
      .then((r) => say(r.stops.map(notSound), 'An experienced colleague read'))
    at.over = Promise.allSettled([trying, reading]) // what goes wrong here is found again at the hand-in, where it counts
  }
  /**
   * Answers a hand-in with the first thing that was found since, and empty when all of it is over and nothing was. Whoever
   * waits can put that right at once: the rest arrives while they do, and waiting for the slowest would cost minutes.
   */
  async rest(p: string, id: string): Promise<string> {
    const at = this.#begun.get(`${p} ${id}`)
    if (!at) return ''
    const first = new Promise<string>((ok) => {
      at.waits = (text) => {
        at.waits = null
        ok(text)
      }
    })
    try {
      return await Promise.race([first, at.over.then(() => '')])
    } finally {
      at.waits = null
    }
  }
  /**
   * The look that counts, once the early one is over. What the early one found after the work was handed in goes back at
   * once: its maker has not heard of it, so it still stands, and a second look would only say so again. What they hand in
   * then is read like everything else.
   */
  async afterwards(key: string, read: () => ReturnType<Gates['read']>): ReturnType<Gates['read']> {
    await Promise.allSettled([this.early.get(key)])
    const late = this.#late.get(key)
    this.#late.delete(key)
    if (late) return late
    const look = read()
    // An early look is for work that was never handed in. Beside this one it would read everything a second time and say the same.
    if (!this.early.has(key))
      this.early.set(
        key,
        look.catch(() => {}),
      )
    return look
  }
  /**
   * A change is read from the moment its maker's own build and tests first pass, while they still try it out. When it is
   * handed in, only what changed since is left to read, and most findings are dealt with by then. Nothing is accepted here.
   */
  whileTrying(p: string, info: StepInfo, t: TaskData, inbox: Inbox, change: Tool, checks: Promise<unknown>): Tool {
    const key = `${p} ${t.id}`,
      name = safeName(t.id),
      repo = this.repo(p),
      s = this.store
    return {
      ...change,
      run: async (a, signal) => {
        const r = await change.run(a, signal)
        if (this.early.has(key) || !/\nexit 0\n/.test(r.text)) return r
        let sha: string, base: string
        try {
          await repo.commit(name, 'As it stood when its tests first passed')
          sha = await repo.head(`task/${name}`)
          base = await repo.head()
        } catch {
          return r
        }
        if (sha === base) return r
        // Nothing of this goes on record: the reading that counts is of the commit that lands.
        this.gates.held.set(sha, [])
        const now = () => s.node<TaskData>(p, t.id)!
        const tell = (wrong: Wrong[], who: string) => {
          // Where it is handed in already, the same findings come back with the answer.
          if (!wrong.length || info.signal.aborted || now().status !== 'building') return false
          s.setStatus(
            p,
            t.id,
            'building',
            { caught: [...(now().data.caught ?? []), ...wrong.flatMap((w) => w.caught ?? [])].slice(-40) },
            'verifier',
            info.run,
          )
          inbox.tell(
            `${who} your work as it stood when its tests first passed. You may have changed some of this since. Put right what is still so, before you hand in:\n\n${wrong.map((w) => w.text).join('\n\n')}${this.gates.cases.told(p, t.id)}`,
          )
          return true
        }
        // The new checks meet the product here for the first time, so one that is itself wrong is put right before it can hold anything up.
        const stop = new AbortController(),
          trying = (async () => {
            const build = await this.checks.buildAt(p, sha, this.blueprint(p)!.runtime, {
              ...info,
              signal: AbortSignal.any([info.signal, stop.signal]),
            })
            if (!build.ok) return
            await Promise.race([checks, new Promise((ok) => stop.signal.addEventListener('abort', ok))])
            if (stop.signal.aborted) return
            tell(
              (await this.checks.runClaims(p, info, sha, build.dir, now().data.claims, 'attempt', true, stop.signal)).failures.map(notHeld),
              'The new promises were tried on',
            )
          })().catch(() => {})
        this.#trying.set(key, { stop: () => stop.abort(new Error('The work was handed in')), over: trying })
        this.early.set(
          key,
          this.gates
            .read(p, info, {
              key: t.id,
              sha,
              base,
              dir: repo.dir(name),
              asked: t.instructions,
              promised: now()
                .data.claims.map((x) => `- ${s.node(p, x)?.title ?? x}`)
                .join('\n'),
              careful: t.sensitive === true,
              early: true,
            })
            .then((x) => {
              if (!tell(x.stops.map(notSound), 'An experienced colleague read') && x.stops.length) this.#late.set(key, x)
            })
            .catch(() => {})
            .finally(() => this.gates.held.delete(sha)),
        )
        return r
      },
    }
  }
}
