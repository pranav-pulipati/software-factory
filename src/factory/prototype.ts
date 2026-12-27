import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { clear } from '../sandbox/confine.ts'
import { join } from 'node:path'
import { brief } from '../kernel/text.ts'
import type { BriefData, DesignEdit, DesignTried, DesignView } from '../kernel/types.ts'
import { all, type StepInfo } from '../engine/engine.ts'
import * as C from './contracts.ts'
import { applyEdits, lintPrototype, readTokens, tokensCss } from './design.ts'
import { systemFor } from './roles.ts'
import { Part, type Place, leftOut } from './place.ts'
import type { Tools } from './tools.ts'

/** Three people who differ in what usually goes wrong for them. They try every prototype before the owner sees it. */
const PEOPLE = [
  {
    id: 'new',
    name: 'Somebody new, on a phone',
    width: 390,
    who: 'You heard of this today and open it on your phone for the first time, standing, with one hand free. You have not read anything about it. You give a thing about a minute to make sense.',
  },
  {
    id: 'daily',
    name: 'Somebody quick, at a desk with the keyboard',
    width: 1280,
    who: 'You use something like this many times a day at a desk and are quick. You work with the keyboard where you can: Tab, Enter, Escape. You make a mistake on the way and want to put it right.',
  },
  {
    id: 'careful',
    name: 'Somebody careful who enlarges everything',
    width: 1024,
    zoom: 1.5,
    who: 'You see poorly, so everything is enlarged, and you are not at home with computers. You read what is written before you press anything, and you are afraid of breaking or deleting something.',
  },
]
/** The clickable prototype, its versions, and the owner's edits to it. */
export class Prototype extends Part {
  private readonly tools: Tools
  constructor(place: Place, tools: Tools) {
    super(place)
    this.tools = tools
  }
  #designFile(p: string, v: number) {
    return this.dir(p, 'design', `v${v}.html`)
  }
  async draw(p: string, info: StepInfo, request?: string, fid?: string, from: 'owner' | 'people' = 'owner') {
    const b = this.blueprint(p)!,
      now = this.store.node<any>(p, 'design'),
      cwd = this.dir(p, 'agents', 'designer')
    clear(cwd)
    mkdirSync(cwd, { recursive: true })
    if (now) writeFileSync(join(cwd, 'prototype.html'), readFileSync(this.#designFile(p, now.data.version)))
    const file = join(cwd, 'prototype.html'),
      brief = this.store.node<BriefData>(p, 'brief')?.data
    let ask =
      now && request
        ? `${from === 'owner' ? 'Change the prototype in prototype.html as the owner asks, and nothing else.' : 'Improve the prototype in prototype.html.'} Keep data-fid values and the <style id="edits"> block, which holds changes the owner made by hand.\n\n${from === 'owner' ? `Request${fid ? ` about the element with data-fid="${fid}"` : ''}: ` : ''}${request}`
        : 'Design the product and write the prototype to prototype.html.'
    for (let round = 1; ; round++) {
      const r = await this.workforce.run({
        project: p,
        role: 'designer',
        info,
        cwd,
        files: 'write',
        schema: C.DESIGNED,
        system: systemFor('designer'),
        tools: [this.tools.fileShotTool(p, cwd, b.runtime, info)],
        prompt: `# Product\nIt is called ${this.store.project(p)!.name}. Use that name wherever the product names itself.\n${b.summary}\nFor: ${b.users}\n${brief ? `Problem: ${brief.problem}\n` : ''}\n# Capabilities\n${b.capabilities.map((x) => `- ${x.title}: ${x.summary}`).join('\n')}${leftOut(b)}\n\n# Contract (labels, roles and names are binding)\n${b.contract}\n\n# Your job\n${ask}`,
      })
      const problems = existsSync(file) ? lintPrototype(readFileSync(file, 'utf8')) : ['prototype.html was not written']
      if (!problems.length) return this.#saveDesign(p, readFileSync(file, 'utf8'), r.note, 'designer', info.run)
      if (round >= 3) throw new Error(`The prototype has problems: ${problems.join('; ')}`)
      ask = `The prototype in prototype.html has problems. Fix them:\n${problems.map((x) => `- ${x}`).join('\n')}`
    }
  }
  /** People who know neither the plan nor the code try the first version. What gave them trouble goes to the designer, who decides about it. */
  async tryOut(p: string, info: StepInfo) {
    const b = this.blueprint(p)!,
      version = this.store.node<any>(p, 'design')!.data.version as number,
      brief = this.store.node<BriefData>(p, 'brief')?.data,
      goals = b.capabilities
        .slice(0, 5)
        .map((x) => `- ${x.title}: ${x.summary}`)
        .join('\n')
    const walks = await all(
      PEOPLE.map(async (x) => {
        const cwd = this.dir(p, 'agents', `visitor-${x.id}`)
        clear(cwd)
        mkdirSync(cwd, { recursive: true })
        writeFileSync(join(cwd, 'prototype.html'), this.designHtml(p, version)!)
        try {
          const r = await this.workforce.run({
            project: p,
            role: 'visitor',
            info,
            cwd,
            files: 'none',
            tools: [this.tools.walkTool(p, cwd, b.runtime, { width: x.width, zoom: x.zoom }, info)],
            schema: C.WALKED,
            system: systemFor('visitor'),
            prompt: `# Who you are\n${x.who}\n\n# What this is, as a friend told you\n${brief?.summary ?? b.summary}\n\n# What you want to get done\n${goals}\n\nStart by looking.`,
          })
          return { id: x.id, who: x.name, goals: r.goals, troubles: r.troubles } as DesignTried['people'][number]
        } catch (e: any) {
          if (info.signal.aborted || e.name === 'Parked') throw e
          return null
        } finally {
          clear(cwd)
        }
      }),
    )
    const people = walks.filter((x) => x !== null),
      tried: DesignTried = { version, at: Date.now(), people },
      now = this.store.node<any>(p, 'design')!
    this.store.putNode(p, { ...now, data: { ...now.data, tried } }, 'visitor', info.run)
    this.store.emit(
      p,
      'design.tried',
      {
        version,
        people: people.length,
        goals: people.flatMap((x) => x.goals).length,
        reached: people.flatMap((x) => x.goals).filter((g) => g.reached).length,
      },
      'visitor',
      info.run,
    )
    return tried
  }
  /** Not a list to work off: the designer weighs it, and keeps what is right as it is. */
  async improve(p: string, info: StepInfo, t: DesignTried) {
    const said = t.people
      .map((x) =>
        [
          ...x.troubles.map(
            (y) =>
              `- ${y.weight === 'stops' ? 'Would have given up' : y.weight === 'slows' ? 'Lost time' : 'Felt wrong'}. ${y.where}: ${y.what}`,
          ),
          ...x.goals.filter((g) => !g.reached).map((g) => `- Did not get done: ${g.goal}. ${g.unsure || g.way}`),
        ]
          .map((l, i) => (i ? l : `## ${x.who}\n${l}`))
          .join('\n'),
      )
      .filter(Boolean)
      .join('\n\n')
    return this.draw(
      p,
      info,
      `People who did not know the product tried version ${t.version}. This is what happened to them. Find the cause behind it, which is often one thing behind several, and change that. You decide: where the design is right and the person is an exception, leave it, and say so in the note. Everything that worked stays as it is.\n\n${said}`,
      undefined,
      'people',
    )
  }
  #saveDesign(p: string, html: string, note: string, author: string, run: string | null = null) {
    const old = this.store.node<any>(p, 'design')?.data ?? { version: 0, versions: [] },
      version = old.versions.length + 1
    mkdirSync(this.dir(p, 'design'), { recursive: true })
    writeFileSync(this.#designFile(p, version), html)
    this.store.putNode(
      p,
      {
        id: 'design',
        kind: 'design',
        title: 'Product design',
        status: 'draft',
        data: {
          version,
          approvedVersion: old.approvedVersion ?? null,
          versions: [...old.versions, { version, note, ts: Date.now(), author }],
          ...(old.tried ? { tried: old.tried } : {}),
        },
      },
      author,
      run,
    )
    return version
  }
  designHtml(p: string, version: number) {
    const f = this.#designFile(p, version)
    return Number.isInteger(version) && existsSync(f) ? readFileSync(f, 'utf8') : null
  }
  design(
    p: string,
  ): (Omit<DesignView, 'url' | 'versions'> & { html: string; versions: Omit<DesignView['versions'][number], 'url'>[] }) | null {
    const d = this.store.node<any>(p, 'design')
    if (!d) return null
    const html = readFileSync(this.#designFile(p, d.data.version), 'utf8')
    return {
      version: d.data.version,
      html,
      tokens: readTokens(html),
      note: d.data.versions.at(-1)?.note ?? '',
      versions: d.data.versions,
      approved: d.status === 'approved',
      ...(d.data.tried ? { tried: d.data.tried } : {}),
    }
  }
  editDesign(p: string, edits: DesignEdit[], tokens?: Record<string, string>) {
    const d = this.design(p)
    if (!d) throw new Error('There is no design yet')
    const n = edits.length + Object.keys(tokens ?? {}).length
    this.#saveDesign(p, applyEdits(d.html, edits, tokens), `${n} change${n === 1 ? '' : 's'} by hand`, 'owner')
    return this.design(p)!
  }
  restoreDesign(p: string, version: number) {
    const d = this.design(p)
    if (!d?.versions.some((v) => v.version === version)) throw new Error('There is no such version')
    this.#saveDesign(p, readFileSync(this.#designFile(p, version), 'utf8'), `Restored version ${version}`, 'owner')
    return this.design(p)!
  }
  /** Lets people try the prototype again, for example after changes by hand. */
  tryDesign(p: string) {
    if (!this.store.node(p, 'design')) throw new Error('There is no design yet')
    return this.engine.start(p, 'design-try', {})
  }
  askDesign(p: string, request: string, fid?: string) {
    if (!this.store.node(p, 'design')) throw new Error('There is no design yet')
    return this.engine.start(p, 'design', { request, fid })
  }
  async commitDesign(p: string, run: string | null) {
    const d = this.design(p)!,
      repo = this.repo(p)
    await repo.exclusive(() =>
      repo.commitMain({ 'design/prototype.html': d.html, 'design/tokens.css': tokensCss(d.html) }, `Approve design version ${d.version}`),
    )
    this.store.setStatus(p, 'design', 'approved', { approvedVersion: d.version }, this.asks(p, 'design') ? 'owner' : 'factory', run)
  }
}
