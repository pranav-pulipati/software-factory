import { join } from 'node:path'
import type { Harm, IssueData, OwnStep, Policy, ReleaseData, Runtime, Way, WayDraft } from '../kernel/types.ts'
import { all, type StepInfo } from '../engine/engine.ts'
import { Part, blocking, leftOut, type Issue, type Place } from './place.ts'
import { harmOf } from './risk.ts'
import { OWN_STEP, WAY_WORDS } from './roles.ts'
import { hash } from './verify.ts'
import * as C from './contracts.ts'
import type { Tools } from './tools.ts'

export const HARMS: Harm[] = ['access', 'stored', 'outside', 'relied', 'behaviour', 'looks'],
  MOST = 6,
  KEPT = 50
const changed = (patch: string) => {
  let n = 0,
    inside = false
  for (const l of patch.split('\n'))
    if (l.startsWith('diff --git ')) inside = false
    else if (l.startsWith('@@')) inside = true
    else if (inside && /^[+-]/.test(l) && /\w/.test(l)) n++
  return n
}
/** Whether a step is meant for this change. Without a patch everything is new, and every step is due. */
export const due = (s: OwnStep, patch: string) =>
  !patch || (changed(patch) > s.over && (!s.when.length || s.when.some((h) => harmsIn(patch).has(h))))
/** What the changed lines of a patch can harm. It is counted from the code, so nobody has to say when a step applies. */
export function harmsIn(patch: string): Set<Harm> {
  const out = new Set<Harm>()
  let file = '',
    inside = false
  for (const l of patch.split('\n')) {
    if (l.startsWith('diff --git ')) {
      inside = false
      file = / b\/(.*)$/.exec(l)?.[1] ?? ''
    } else if (l.startsWith('@@')) inside = true
    else if (inside && /^[+-]/.test(l) && /\w/.test(l)) out.add(harmOf(file, l.slice(1)))
  }
  return out
}
/** The steps as somebody sent them, or why they cannot be meant. Nothing that is not understood is kept. */
export function readSteps(x: unknown): OwnStep[] {
  if (!Array.isArray(x) || x.length > MOST) throw new Error(`At most ${MOST} steps of your own`)
  const ids = new Set<string>()
  return x.map((s): OwnStep => {
    const name = String(s?.name ?? '')
        .replace(/\s+/g, ' ')
        .trim(),
      text = String(s?.text ?? '').trim()
    if (!name || name.length > 40) throw new Error('Every step needs a name of at most 40 characters')
    if (!text || text.length > 2000) throw new Error(`Say what "${name}" should look for, in at most 2000 characters`)
    if (s.at !== 'plan' && s.at !== 'work' && s.at !== 'release') throw new Error(`"${name}" has no place`)
    let id = typeof s.id === 'string' && /^[a-z0-9]{6,16}$/.test(s.id) ? s.id : hash(name + text + ids.size).slice(0, 10)
    while (ids.has(id)) id = hash(id).slice(0, 10)
    ids.add(id)
    return {
      id,
      name,
      text,
      at: s.at,
      when: s.at === 'plan' ? [] : HARMS.filter((h) => Array.isArray(s.when) && s.when.includes(h)),
      over: s.at !== 'plan' && Number.isInteger(s.over) && s.over > 0 ? Math.min(s.over, 100000) : 0,
      stops: s.stops === true,
    }
  })
}

/** What was found, and by which steps: only a step that looked can say that something is gone. */
export interface Looked {
  issues: Issue[]
  by: Set<string>
}
const NOTHING: Looked = { issues: [], by: new Set() }
/** Steps the owner put into the way everything goes: a look of their own, beside the reading or last before a release. They only ever add to what is checked. */
export class Own extends Part {
  private readonly tools: Tools
  /** What a step let pass, so that it is not paid to read the same work again. Work it stopped may come back unchanged: whoever made it may be right. */
  readonly #passed = new Map<string, { of: string; issues: Issue[] }>()
  constructor(place: Place, tools: Tools) {
    super(place)
    this.tools = tools
  }
  ways(): Way[] {
    return this.store.setting<Way[]>('way', [])
  }
  steps(): OwnStep[] {
    return (this.ways().at(-1)?.steps ?? []).map((s) => ({ ...s, over: s.over ?? 0 }))
  }
  /** Work that is under way takes the new steps from its next look on. */
  set(x: unknown) {
    const steps = readSteps(x),
      had = this.ways()
    if (JSON.stringify(steps) !== JSON.stringify(this.steps()))
      this.store.setSetting('way', [...had, { at: Date.now(), steps }].slice(-KEPT))
  }
  /** Has every step at this place look at a version, side by side. Whoever only takes notes holds nothing back. */
  async look(
    p: string,
    info: StepInfo,
    at: OwnStep['at'],
    v: { sha: string; dir: string; build: string; runtime: Runtime; landed: boolean },
  ): Promise<Looked> {
    const here = this.steps().filter((s) => s.at === at)
    if (!here.length) return NOTHING
    const b = this.blueprint(p)!,
      live = this.store.nodes<ReleaseData>(p, 'release').findLast((r) => r.status === 'live')?.data.commit,
      from = v.landed ? (live ?? null) : 'main'
    // A first version touches everything there is.
    const patch =
      from && (v.landed || live)
        ? await this.repo(p)
            .main(['diff', '--no-renames', `${from}...${v.sha}`])
            .catch(() => '')
        : ''
    if (from && live && !patch) return NOTHING
    const now = here.filter((s) => due(s, patch)),
      open = this.store.nodes<IssueData>(p, 'issue').filter((x) => x.status === 'open' && x.data.source === 'own')
    const found = await all<Issue[]>(
      now.map(async (s) => {
        const mine = open.filter((x) => x.data.step === s.id),
          key = `${p} ${s.id}`,
          of = hash(JSON.stringify([s.text, s.stops, patch || v.sha])),
          before = this.#passed.get(key)
        if (before?.of === of) return before.issues
        const r = await this.workforce.run({
          project: p,
          role: 'reviewer',
          info,
          cwd: v.dir,
          files: 'read',
          tools: b.runtime.surface === 'web' ? [this.tools.shotTool(p, v.build, v.runtime, info, v.dir)] : [],
          schema: C.OWN_LOOK,
          system: OWN_STEP,
          prompt: `# Your step: ${s.name}\n${s.text}\n\n# The product\n${b.name}: ${b.summary}${leftOut(b)}\n\n${patch && patch.length < 120000 ? `# The change\nReport only what it brings or makes worse.\n\`\`\`diff\n${patch}\n\`\`\`` : 'Look at the whole product.'}${mine.length ? `\n\n# What this step found before\nList again whatever is still there.\n${mine.map((x) => `- ${x.title}: ${x.data.detail}`).join('\n')}` : ''}`,
        })
        const issues = (r.issues as Issue[]).map((x): Issue => ({
          title: x.title,
          detail: x.detail,
          ...(x.file ? { file: x.file } : {}),
          source: 'own',
          step: s.id,
          severity: s.stops ? x.severity : blocking(x) ? 'medium' : x.severity,
        }))
        this.store.emit(
          p,
          'step.looked',
          {
            step: s.id,
            name: s.name,
            found: issues.length,
            stopped: issues.filter(blocking).length,
            summary: String(r.summary).slice(0, 300),
          },
          'reviewer',
          info.run,
        )
        if (!issues.some(blocking)) this.#passed.set(key, { of, issues })
        return issues
      }),
    )
    return { issues: found.flat(), by: new Set(now.map((s) => s.id)) }
  }
  /** Has the owner's steps read a plan before anything is built from it. What they say goes back to whoever wrote it; the rest is only written down. */
  async readPlan(p: string, info: StepInfo, plan: string): Promise<string[]> {
    const found = await all<string[]>(
      this.steps()
        .filter((s) => s.at === 'plan')
        .map(async (s) => {
          const r = await this.workforce.run({
            project: p,
            role: 'reviewer',
            info,
            cwd: this.dir(p, 'agents', `plan-${s.id}`),
            files: 'none',
            schema: C.OWN_LOOK,
            system: OWN_STEP,
            prompt: `# Your step: ${s.name}\n${s.text}\n\nNothing is built yet. Look at the plan alone, and report what in it goes against your step.\n\n${plan}`,
          })
          const issues = r.issues as Issue[],
            back = s.stops ? issues.filter(blocking) : []
          this.store.emit(
            p,
            'step.looked',
            { step: s.id, name: s.name, found: issues.length, stopped: back.length, summary: String(r.summary).slice(0, 300) },
            'reviewer',
            info.run,
          )
          for (const x of issues)
            if (!back.includes(x))
              this.store.putNode(
                p,
                {
                  id: `issue-${hash('own' + x.title)}`,
                  kind: 'issue',
                  title: x.title,
                  status: 'open',
                  data: { ...x, source: 'own', step: s.id, severity: blocking(x) ? 'medium' : x.severity },
                },
                'own',
                info.run,
              )
          return back.map((x) => `${s.name}: ${x.title}. ${x.detail}`)
        }),
    )
    return found.flat()
  }
  /** Turns a wish in the owner's words into a way they can look at. It changes nothing by itself. */
  async draft(text: string, steps: OwnStep[], policy: Policy, signal: AbortSignal): Promise<WayDraft> {
    const r = await this.workforce.run({
      project: '',
      role: 'interviewer',
      info: { attempt: 1, signal, key: 'way', run: 'way' },
      cwd: join(this.home, 'way'),
      files: 'none',
      schema: C.WAY,
      system: WAY_WORDS,
      prompt: `# The way as it is now\n${JSON.stringify({ steps, ask: { questions: policy.questions, plan: policy.plan, design: policy.design }, release: Object.fromEntries(HARMS.map((h) => [h, policy.release[h] ?? 'always'])) }, null, 1)}\n\n# What the owner wants\n${text}`,
      review: (o) => {
        try {
          readSteps(o.steps)
          return []
        } catch (e: any) {
          return [String(e.message)]
        }
      },
    })
    const release: Policy['release'] = {}
    for (const x of r.release) release[x.touches as Harm] = x.goes
    return {
      steps: readSteps(r.steps),
      policy: { questions: r.ask.questions, plan: r.ask.plan, design: r.ask.design, release: { ...policy.release, ...release } },
      said: r.said,
    }
  }
}
