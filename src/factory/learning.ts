import type { LessonData, StandingRule, TaskData } from '../kernel/types.ts'
import type { StepInfo } from '../engine/engine.ts'
import { brief } from '../kernel/text.ts'
import * as C from './contracts.ts'
import { systemFor } from './roles.ts'
import { hash } from './verify.ts'
import { Part } from './place.ts'

/** What stays after the work: lessons of a product, the rules of the owner for all of them, and short names for promises. */
export class Learning extends Part {
  /** Promises that were written before each had a short name get one, once. */
  nameThem() {
    for (const { id, archived, paused } of this.store.projects())
      if (
        !archived &&
        !paused &&
        this.#nameless(id).length &&
        !this.engine.runs(id).some((r) => r.workflow === 'names' || ['queued', 'running'].includes(r.status))
      )
        this.engine.start(id, 'names')
  }
  #nameless(p: string) {
    return this.store.nodes(p, 'claim').filter((x) => x.status === 'active' && !x.data['name'])
  }
  async names(p: string, info: StepInfo) {
    const all = this.#nameless(p)
    if (!all.length) return 0
    const r = await this.workforce.run({
      project: p,
      role: 'historian',
      info,
      cwd: this.dir(p, 'agents'),
      files: 'none',
      schema: C.NAMES,
      system:
        'You name promises that a product makes, so that its owner finds each one in a list at a glance. Say what it is about in the words of somebody who uses the product, sentence case, and tell similar ones apart. Never use the words test, check, claim or should.',
      prompt: all.map((x) => `- ${x.id}: ${x.title}`).join('\n'),
    })
    let n = 0
    for (const x of r.names as { id: string; name: string }[]) {
      const at = all.find((y) => y.id === x.id),
        name = x.name.trim().replace(/\.$/, '')
      if (at && name && name.length <= 60) {
        this.store.setStatus(p, at.id, at.status, { name }, 'historian', info.run)
        n++
      }
    }
    return n
  }
  async lessons(p: string, info: StepInfo) {
    const failures = this.store
      .events(p, 0, 5000)
      .filter((e) => e.run === info.run && ['task.rejected', 'referee.verdict'].includes(e.type))
    if (!failures.length) return 0
    const tasks = this.store
      .nodes<TaskData>(p, 'task')
      .filter((t) => t.data.attempts > 1)
      .map((t) => ({ task: t.title, attempts: t.data.attempts }))
    const r = await this.workforce.run({
      project: p,
      role: 'historian',
      info,
      cwd: this.dir(p, 'agents'),
      files: 'none',
      schema: C.LESSONS,
      system: systemFor('historian'),
      prompt: `Record:\n${JSON.stringify({
        tasks,
        foundByReviewers: this.store
          .nodes<TaskData>(p, 'task')
          .flatMap((t) => t.data.caught ?? [])
          .filter((x) => x.by !== 'check' && x.by !== 'build')
          .slice(-20)
          .map((x) => x.title),
        verdicts: failures.filter((e) => e.type === 'referee.verdict').map((e) => e.data),
        attempts: this.store
          .evidenceFor(p)
          .filter((e) => e.kind === 'attempt')
          .map((e) => ({ claim: e.subject, failure: e.summary })),
      }).slice(0, 20000)}`,
    })
    r.lessons.forEach((l: any) =>
      this.store.putNode(
        p,
        {
          id: `lesson-${hash(l.text)}`,
          kind: 'lesson',
          title: l.title,
          status: l.general && l.about === 'product' ? 'candidate' : 'project',
          data: { text: l.text, scope: 'project', about: l.about },
        },
        'historian',
        info.run,
      ),
    )
    return r.lessons.length
  }
  /** Only the owner can let knowledge cross from one project to all of them, or have it forgotten. */
  settleLesson(p: string, id: string, as: 'shared' | 'project' | 'dismissed', text?: string) {
    const l = this.store.node<LessonData>(p, id)
    if (l?.kind !== 'lesson') throw new Error('There is no such lesson')
    const said = text?.trim() || l.data.text
    this.store.tx(() => {
      if (as === 'shared')
        this.setRules([
          ...this.rules().filter((x) => x.id !== id),
          {
            id,
            title: text?.trim() ? brief(said) : l.title,
            data: { text: said, scope: 'global' },
            from: p,
            by: 'learned',
            at: Date.now(),
          },
        ])
      this.store.setStatus(p, id, as, { text: said, scope: as === 'shared' ? 'global' : 'project' }, 'owner')
    })
  }
  /** What the owner wants kept in all work, in all products. */
  rules(): StandingRule[] {
    return this.store.setting<StandingRule[]>('lessons', [])
  }
  setRules(rules: StandingRule[]) {
    this.store.setSetting('lessons', rules)
  }
  addRule(text: string) {
    const said = text.trim()
    this.setRules([
      ...this.rules(),
      {
        id: `rule-${hash(said + Date.now())}`,
        title: brief(said),
        data: { text: said, scope: 'global' },
        from: null,
        by: 'owner',
        at: Date.now(),
      },
    ])
  }
}
