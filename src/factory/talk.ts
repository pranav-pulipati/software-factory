import type { Said, TaskData } from '../kernel/types.ts'
import type { StepInfo } from '../engine/engine.ts'
import { ANSWERED } from './contracts.ts'
import { leftOut, Part } from './place.ts'
import { ANSWERS } from './roles.ts'

/**
 * What the owner asks about a change before deciding about it. Somebody who did not build it looks into the code and the
 * record, and says what is so. It changes nothing: a wish that comes out of it is asked for by the owner, with one press.
 */
export class Talk extends Part {
  /** Puts the question on record and has it answered. One at a time, so that a question can lean on the last answer. */
  ask(p: string, change: string, text: string): string {
    const c = this.store.node<{ talk?: Said[] }>(p, change),
      said = text.trim().slice(0, 2000)
    if (c?.kind !== 'change') throw new Error('There is no such change')
    if (!said) throw new Error('Write what you want to know')
    const last = c.data.talk?.at(-1)
    if (
      last?.by === 'owner' &&
      this.engine
        .runs(p)
        .some((r) => r.workflow === 'talk' && r.input['change'] === change && ['queued', 'running', 'parked'].includes(r.status))
    )
      throw new Error('Your last question is still being looked into')
    this.#add(p, change, { by: 'owner', text: said, at: Date.now() }, 'owner')
    return this.engine.start(p, 'talk', { change })
  }
  #add(p: string, change: string, x: Said, actor: string, run?: string) {
    const c = this.store.node<{ talk?: Said[] }>(p, change)!
    this.store.setStatus(p, change, c.status, { talk: [...(c.data.talk ?? []), x].slice(-40) }, actor, run)
  }
  async answer(p: string, info: StepInfo, change: string): Promise<void> {
    const c = this.store.node<{ request?: string; talk?: Said[] }>(p, change)!,
      b = this.blueprint(p)!,
      repo = this.repo(p),
      tasks = this.store.nodes<TaskData>(p, 'task').filter((t) => t.id.startsWith(`${change}.`)),
      talk = c.data.talk ?? []
    if (talk.at(-1)?.by !== 'owner') return
    const diffs = await Promise.all(
        tasks.flatMap((t) => (t.data.commit ? [repo.main(['show', '--format=%s', '-U4', t.data.commit]).catch(() => '')] : [])),
      ),
      diff = diffs.join('\n')
    const claims = tasks
      .flatMap((t) => t.data.claims)
      .map((x) => {
        const e = this.store.evidenceFor(p, x, 1)[0]
        return `- ${this.store.node(p, x)?.title ?? x} (${this.store.claimState(p, x)}${e ? `; last tried: ${e.summary}` : '; never tried'})`
      })
    const r = await this.workforce.run({
      project: p,
      role: 'reviewer',
      info,
      cwd: repo.path,
      files: 'read',
      schema: ANSWERED,
      system: ANSWERS,
      prompt: [
        `# The product\n${b.name}: ${b.summary}${leftOut(b)}`,
        `# The change the owner asks about\n${c.data.request ?? c.title}\n\nIt is ${c.status === 'held' ? 'in the code, and waits for the owner before it is released' : c.status}.`,
        `# What it has to do, and how trying it went\n${claims.join('\n') || 'Nothing new was required.'}`,
        diff
          ? `# Its code\n\`\`\`diff\n${diff.slice(0, 60000)}\n\`\`\`${diff.length > 60000 ? '\nThe rest is in your workspace.' : ''}`
          : '',
        `# What was said\n${talk
          .slice(-12)
          .map((x) => `${x.by === 'owner' ? 'Owner' : 'You'}: ${x.text}`)
          .join('\n\n')}\n\nAnswer the last question.`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    })
    const wish = String(r.wish).trim()
    this.#add(
      p,
      change,
      { by: 'reviewer', text: String(r.answer).trim().slice(0, 2400), at: Date.now(), ...(wish ? { wish: wish.slice(0, 1200) } : {}) },
      'reviewer',
      info.run,
    )
  }
}
