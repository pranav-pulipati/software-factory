import type { Blueprint, Runtime } from '../kernel/types.ts'
import type { StepInfo } from '../engine/engine.ts'
import { Inbox, type Tool } from '../agents/provider.ts'
import * as C from './contracts.ts'
import type { Own } from './own.ts'
import { forBuilding } from './recall.ts'
import { Part, type Place } from './place.ts'
import { OWNER } from './roles.ts'
import type { Tools } from './tools.ts'
import type { Rehearsal } from './rehearsal.ts'
import { STARTS, type Work } from './work.ts'

/** The one piece of work of a first version that has one owner. */
export const ALL = 'work'
/**
 * A first version made by one engineer from the owner's words to the release. What it promises is settled in its first
 * step, because those who write the hidden checks begin from that and never hear of anything else it does. Nobody hands
 * a plan or a drawing to somebody who then has to understand it.
 */
export class Owner extends Part {
  private readonly tools: Tools
  private readonly own: Own
  private readonly rehearsal: Rehearsal
  private readonly work: Work
  constructor(place: Place, tools: Tools, own: Own, rehearsal: Rehearsal, work: Work) {
    super(place)
    this.tools = tools
    this.own = own
    this.rehearsal = rehearsal
    this.work = work
  }
  /** @param settled Puts the plan on record, after which its checks can be written. */
  async make(
    p: string,
    info: StepInfo,
    words: string,
    settled: (b: Blueprint) => void,
    checks: Promise<unknown>,
    guidance: string,
  ): Promise<{ accepted: boolean; summary: string }> {
    if (this.store.node(p, ALL)?.status === 'done') return { accepted: true, summary: '' } // the process ended before the session did
    const repo = this.repo(p),
      interrupted = await repo.salvage(ALL),
      ws = await repo.open(ALL),
      inbox = new Inbox(),
      hand = this.work.handIn(p, info, ALL, checks, inbox),
      project = this.store.project(p)!
    // Until the plan is settled, pictures can only be taken of files.
    const runtime: Runtime = { surface: 'web', install: '', build: '', test: '', start: '', health: '', ...this.blueprint(p)?.runtime }
    let looked = false
    const settle: Tool = {
      name: 'settle',
      description:
        'Your first step: put on record what the product promises and how it is used from outside. Independent people write hidden checks from it at once, so it cannot be changed afterwards. You get back what is wrong with it, if anything.',
      input: C.LEAN,
      run: async (x) => {
        if (this.blueprint(p)) return { text: 'It is settled already. Build what it says.' }
        const b = C.spellIds(C.whole(x)),
          wrong = C.lintBlueprint(b)
        if (wrong.length) return { text: `Not on record yet. Put this right and call it again:\n${wrong.map((y) => `- ${y}`).join('\n')}` }
        const against = looked ? [] : await this.workforce.aside(() => this.own.readPlan(p, info, `# The plan\n${JSON.stringify(b)}`))
        if (against.length) {
          looked = true
          return {
            text: `Not on record yet. Steps of the owner found this in it. Weigh each, and call it again:\n${against.map((y) => `- ${y}`).join('\n')}`,
          }
        }
        Object.assign(runtime, b.runtime)
        settled(b)
        this.store.setStatus(p, ALL, 'building', { attempts: 1 }, 'builder', info.run)
        return { text: 'On record. The hidden checks are being written from it now. Build it.' }
      },
    }
    const handIn: Tool = {
      ...hand.tool,
      run: async (a, signal) =>
        this.blueprint(p)
          ? hand.tool.run(a, signal)
          : { text: 'Nothing is settled yet, so there is nothing to try it against. Call `settle` first.' },
    }
    // From the first look at the running product its maker polishes it. Everybody else begins then, not after it.
    const shot = this.tools.shotTool(p, ws, runtime, info),
      look: Tool = {
        ...shot,
        run: async (a, signal) => {
          const seen = await shot.run(a, signal)
          if (this.blueprint(p) && a.pictures.some((x: { target: string }) => !x.target.startsWith('file:')))
            await this.rehearsal.begin(p, info, ALL, inbox, checks)
          return seen
        },
      }
    const b = this.blueprint(p)
    const session = this.workforce.run({
      project: p,
      role: 'builder',
      info,
      facts: { whole: true },
      minutes: 150,
      cwd: ws,
      files: 'read',
      schema: C.BUILT,
      system: OWNER,
      inbox,
      tools: [
        settle,
        this.tools.changeTool(p, ws, info),
        this.tools.runTool(p, ws, info),
        look,
        this.tools.delegateTool(p, ws, info, words, true),
        handIn,
      ],
      going: `You were cut off by a usage limit or a restart, and can go on now. Your workspace is as you left it, everything you were running has stopped, and a hand-in that was under way did not count. Look only at what you are unsure of, finish, and hand in.${guidance}`,
      prompt:
        [
          `# The product\nIt is called ${project.name}. Use that name wherever the product names itself.\n\n${words}`,
          b && `# What is settled already\n${JSON.stringify({ ...b, tasks: undefined, risks: undefined }, null, 1)}`,
          interrupted &&
            '# An earlier session was interrupted\nIts unfinished work is in the workspace. Look at what is there, check it before relying on it, and go on from it.',
          `# Toolchain in the sandbox\n${await this.toolchain()}`,
          `# Workspace\nEvery tool starts in it and sees the same files at once. Use relative paths. It has no git history. The factory itself writes docs/PRODUCT.md, docs/ARCHITECTURE.md and docs/RUNBOOK.md: do not edit them. README.md is yours.\n${STARTS}`,
          forBuilding(this.store, p),
        ]
          .filter(Boolean)
          .join('\n\n') +
        this.outside(p) +
        guidance,
    })
    // Accepted work is released at once. What its owner still has to say is recorded when it comes.
    const out = await Promise.race([session, hand.done])
    if (!out) {
      session.catch(() => {})
      return { accepted: true, summary: '' }
    }
    if (!this.blueprint(p)) throw new Error('It ended without settling what the product promises')
    if (!hand.accepted)
      await repo.commit(ALL, `The first version\n\n${out.summary}\n\nTask: ${ALL}`, 'Factory builder <builder@factory.local>')
    return { accepted: hand.accepted, summary: out.summary as string }
  }
}
