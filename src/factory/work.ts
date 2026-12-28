import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { readInside, writeInside } from '../sandbox/confine.ts'
import { installKey, lendPackages, MANY } from './packages.ts'
import { type Blueprint, type BriefData, type Caught, type Evidence, type Runtime, type TaskData } from '../kernel/types.ts'
import { all, Fatal, Suspend, type Ctx, type StepInfo } from '../engine/engine.ts'
import { type Tool, Inbox } from '../agents/provider.ts'
import { obj, str } from '../agents/schema.ts'
import * as C from './contracts.ts'
import { safeName } from './git.ts'
import { productDocs } from './handover.ts'
import { PAGES, systemFor } from './roles.ts'
import { scanSecrets } from './verify.ts'
import { headStart } from './pack.ts'
import { SENSITIVE, Senior } from './senior.ts'
import { words } from './fitting.ts'
import { Intent } from './intent.ts'
import { BREAK_IT, breaksOwn } from './proving.ts'
import { isLean, isSparing, LEAN, LEAN_HOW, SPARING } from './lean.ts'
import { forBuilding } from './recall.ts'
import { Part, type Place, type Issue, blocking, leftOut, wellBuilt } from './place.ts'
import type { Origin } from './origin.ts'
import { CONTESTED, type Checks } from './checks.ts'
import type { Tools } from './tools.ts'
import type { Gates } from './gates.ts'
import { notBuilt, notHeld, notSound, type Rehearsal, type Wrong } from './rehearsal.ts'

const ATTEMPTS = 4
export const STARTS =
  'The product must start with exactly the commands of its runtime from a fresh checkout, listen on 127.0.0.1:$PORT, exit on SIGTERM, and write only under $DATA_DIR.'
interface TaskOutcome {
  ok: boolean
  commit: string
  feedback: string
}

/** One piece of work, from its builder's first step to its place in main. Only independent verification accepts it. */
export class Work extends Part {
  private readonly origin: Origin
  private readonly checks: Checks
  private readonly tools: Tools
  private readonly gates: Gates
  private readonly rehearsal: Rehearsal
  readonly intent: Intent
  constructor(place: Place, origin: Origin, checks: Checks, tools: Tools, gates: Gates, rehearsal: Rehearsal) {
    super(place)
    this.origin = origin
    this.checks = checks
    this.tools = tools
    this.gates = gates
    this.rehearsal = rehearsal
    this.intent = new Intent(place.store)
  }
  guidance(c: Ctx) {
    const g = this.engine.get(c.run.id)?.input.guidance
    return g ? `\n\n# Guidance from the owner\n${g}` : ''
  }
  /** Settled for a change as soon as its promises are written down, which is long before their checks are. */
  written = new Map<string, PromiseWithResolvers<void>>()
  /** Puts the design, as it is on main, into a workspace that was opened before there was one. The builder's copy never counts. */
  async bring(p: string, id: string) {
    const repo = this.repo(p),
      name = safeName(id)
    if (!existsSync(repo.dir(name)) || !(await this.#designNow(p))) return
    for (const f of ['design/prototype.html', 'design/tokens.css']) writeInside(repo.dir(name), f, await repo.read('main', f))
  }
  /** The pages of a first version, made by a design engineer in a folder of their own. What a product looks like depends on the idea, so they need not wait for the plan. */
  async pages(
    p: string,
    info: StepInfo,
    planned: Promise<Blueprint | null>,
    guidance: string,
  ): Promise<{ summary: string; decisions: string[] }> {
    const ws = this.dir(p, 'agents', 'pages'),
      project = this.store.project(p)!,
      brief = this.store.node<BriefData>(p, 'brief')?.data,
      before: Runtime = { surface: 'web', install: '', build: '', test: '', start: '', health: '' }
    const plan = (b: Blueprint | null) => {
      if (!b?.seam) return 'The product has no pages after all. Finish now; nothing of this is needed.'
      writeInside(ws, b.seam.file, b.seam.between)
      return `# What is built\n${b.summary}\nFor: ${b.users}\nStack: ${b.stack}${leftOut(b)}\n\n# Contract\n${b.contract}\n\n# The interface between you and the engineer\nIt is in ${b.seam.file} already. Do not change it; if it cannot work, say so in the summary.\n\`\`\`\n${b.seam.between}\n\`\`\`\n\n# Your paths\n${b.seam.pages.map((x) => `- ${x}`).join('\n')}\n\nPackages, package.json and the settings of the compiler belong to the engineer.`
    }
    const now = await Promise.race([planned, Promise.resolve(undefined)])
    mkdirSync(ws, { recursive: true })
    if (!existsSync(join(ws, 'package.json'))) writeInside(ws, 'package.json', '{ "type": "module" }\n')
    const wait: Tool = {
      name: 'wait_for_plan',
      description:
        'The plan of the product: its contract, the interface you meet the engineer at, and your paths. Call it when the look and the most important page stand.',
      input: obj({}),
      run: async () => ({ text: plan(await this.workforce.aside(() => planned)) }),
    }
    return this.workforce.run({
      project: p,
      role: 'designer',
      info,
      facts: { whole: true },
      minutes: 60,
      cwd: ws,
      files: 'read',
      schema: C.PAGES,
      system: PAGES,
      tools: [
        this.tools.changeTool(p, ws, info),
        this.tools.runTool(p, ws, info),
        this.tools.shotTool(p, ws, before, info),
        this.tools.delegateTool(p, ws, info, `The pages of ${project.name}. In the owner's words: ${project.idea}`, true),
        ...(now === undefined ? [wait] : []),
      ],
      going: `You were cut off by a usage limit or a restart, and can go on now. Your folder is as it was left. Look only at what you are unsure of, and finish your pages.${guidance}`,
      prompt: `# Product\nIt is called ${project.name}. Use that name wherever the product names itself.\nIn the owner's words: ${project.idea}${brief ? `\n\n# Brief\n${JSON.stringify({ ...brief, pages: undefined }, null, 1)}` : ''}\n\n${now === undefined ? 'The plan is being written while you begin.' : plan(now)}${this.outside(p)}${guidance}`,
    })
  }
  #opened = new Map<string, PromiseWithResolvers<void>>()
  #open(key: string) {
    let x = this.#opened.get(key)
    if (!x) this.#opened.set(key, (x = Promise.withResolvers<void>()))
    return x
  }
  /** Half of what lies under the pages, by a second engineer of the same ability, in the builder's workspace. Two who each think about one half are done long before one who thinks about both. */
  async second(
    p: string,
    info: StepInfo,
    t: TaskData,
    guidance: string,
  ): Promise<{ summary: string; decisions: string[]; open: string[] }> {
    const b = this.blueprint(p)!,
      half = b.seam!.second!,
      ws = this.repo(p).dir(safeName(t.id))
    await this.#open(`${p} ${t.id}`).promise
    return this.workforce.run({
      project: p,
      role: 'engineer',
      info,
      facts: { whole: true },
      cwd: ws,
      files: 'read',
      schema: C.HELPED,
      system: systemFor('engineer'),
      tools: [
        this.tools.changeTool(p, ws, info),
        this.tools.runTool(p, ws, info),
        this.tools.delegateTool(p, ws, info, t.instructions, true),
      ],
      going: `You were cut off by a usage limit or a restart, and can go on now. The workspace is as you and your colleague left it. Look only at what you are unsure of, and finish your half.${guidance}`,
      prompt: `# Your half: ${half.title}\n${half.paths.map((x) => `- ${x}`).join('\n')}\n\nYou share the workspace; use relative paths. It has no git history. Both interface files are there already, ${half.file} and ${b.seam!.file}: do not change them; if one cannot work, say so in the summary.\n\n# The interface between the two of you: ${half.file}\n\`\`\`\n${half.between}\n\`\`\`\n\n# The interface to the pages: ${b.seam!.file}\n\`\`\`\n${b.seam!.between}\n\`\`\`\n\n# Contract\n${b.contract}\n\n# The product\n${t.instructions}\nOut of scope: ${b.outOfScope.join('; ') || 'nothing stated'}\n\n# Runtime\n${JSON.stringify(b.runtime, null, 1)}\n${STARTS}${this.outside(p)}${guidance}`,
    })
  }
  #secondTool(half: Promise<{ summary: string; decisions: string[]; open: string[] }>): Tool {
    return {
      name: 'wait_for_colleague',
      description:
        'Waits until the second engineer has finished the other half, which is in your workspace. Call it when your own half stands.',
      input: obj({}),
      run: async () => {
        const r = await this.workforce.aside(() => half),
          list = (x: string[]) => x.map((y) => `- ${y}`).join('\n')
        return {
          text: `The other half stands. What your colleague says:\n\n${r.summary}${r.decisions.length ? `\n\nDecided:\n${list(r.decisions)}` : ''}${r.open.length ? `\n\nOpen:\n${list(r.open)}` : ''}\n\nBring both halves together, run all tests, and see to what falls between the two. You answer for the whole now.`,
        }
      },
    }
  }
  /** Takes the finished pages over into the product: files below the designer's paths and nothing else. Once, since the engineer may have to touch them later. */
  #takePages(p: string, t: TaskData) {
    if (this.store.node<TaskData>(p, t.id)?.data.paged) return
    const from = this.dir(p, 'agents', 'pages'),
      to = this.repo(p).dir(safeName(t.id)),
      mine = this.mine(p)
    for (const f of readdirSync(from, { recursive: true, withFileTypes: true })) {
      const rel = relative(from, join(f.parentPath, f.name))
      if (f.isFile() && mine(rel)) writeInside(to, rel, readInside(from, rel))
    }
    this.store.setStatus(p, t.id, 'building', { paged: true }, 'designer')
  }
  /** Whether a file belongs to whoever makes the pages. */
  mine(p: string) {
    const at = this.blueprint(p)!.seam!.pages.map((x) => x.replace(/^\.?\/|\*+.*$/g, ''))
    return (f: string) => at.some((x) => f === x || f.startsWith(x.endsWith('/') ? x : `${x}/`))
  }
  /** While the pages are being finished, what lies under them is read already, so that what is found is put right at once. */
  #pagesTool(
    p: string,
    info: StepInfo,
    t: TaskData,
    inbox: Inbox,
    pages: Promise<{ summary: string; decisions: string[] }>,
    half?: Promise<unknown>,
  ): Tool {
    let reading: Promise<string> | null = null,
      told = false
    const unfinished = this.mine(p)
    return {
      name: 'wait_for_pages',
      description:
        'Call it when everything under the pages stands and its tests pass, not before. An experienced colleague reads your part meanwhile. You get what they found, or the finished pages, whichever comes first.',
      input: obj({}),
      run: async () => {
        if (half) await this.workforce.aside(() => half)
        reading ??= (async () => {
          const repo = this.repo(p),
            name = safeName(t.id)
          await repo.commit(name, 'What lies under the pages')
          const sha = await repo.head(`task/${name}`)
          const r = await this.gates.read(p, info, {
            key: t.id,
            sha,
            base: null,
            dir: repo.dir(name),
            asked: t.instructions,
            promised: t.claims.map((x) => `- ${this.store.node(p, x)?.title ?? x}`).join('\n'),
            careful: true,
            whole: true,
            ...(this.store.node<TaskData>(p, t.id)?.data.paged ? {} : { unfinished }),
          })
          return r.stops.map((x) => `## ${x.title}\n${x.file ? `${x.file}\n` : ''}${x.detail}`).join('\n\n')
        })()
        this.rehearsal.early.set(`${p} ${t.id}`, reading)
        reading.catch(() => {})
        const ready = pages.then(() => 'pages' as const),
          found = reading.then(
            (x) => (x && !told ? ('found' as const) : ready),
            (e) => {
              if (info.signal.aborted) throw e
              return ready
            },
          )
        if ((await this.workforce.aside(() => Promise.race([ready, found]))) === 'found') {
          told = true
          return {
            text: `The pages are not finished yet. Your part was read meanwhile. Put this right, then call this again:\n\n${await reading}`,
          }
        }
        const r = await pages
        this.#takePages(p, t)
        if (!told) {
          told = true
          void reading.then(
            (x) => {
              if (x) inbox.tell(`Your part was read by an experienced colleague. Put this right before you hand in:\n\n${x}`)
            },
            () => {},
          )
        }
        return {
          text: `The pages are finished and in your workspace. What their designer says:\n\n${r.summary}${r.decisions.length ? `\n\n${r.decisions.map((x) => `- ${x}`).join('\n')}` : ''}\n\nConnect them, use the whole product once as its user would, and hand in. The look is the designer's: where something has to change in it, keep to their system.`,
        }
      },
    }
  }
  #designNow(p: string) {
    return this.repo(p)
      .head('main:design/prototype.html')
      .catch(() => '')
  }
  /** @param design Where the pages are to be built from a design that is still being made. */
  async task(
    c: Ctx,
    t: TaskData,
    checks: Promise<unknown>,
    inbox?: Inbox,
    design?: Promise<unknown>,
    pages?: Promise<{ summary: string; decisions: string[] }>,
    half?: ReturnType<Work['second']>,
  ) {
    const p = c.run.project,
      max = ATTEMPTS * (1 + Number(c.run.input.retries ?? 0))
    let feedback = ''
    for (let n = 1; n <= max; n++) {
      const built = await c.step(`task:${t.id}:build:${n}`, async (i) => {
        // It was accepted, and the process ended before the session did.
        const now = this.store.node<TaskData>(p, t.id)
        if (now?.status === 'done') return { summary: '', accepted: true }
        this.store.setStatus(p, t.id, 'building', { attempts: (now?.data.attempts ?? 0) + 1 }, 'builder', i.run)
        return this.#builder(p, i, t, feedback, n - 1, this.guidance(c), checks, inbox, design, pages, half)
      })
      if (built.accepted) {
        await this.repo(p).close(safeName(t.id))
        return
      }
      await checks
      const r: TaskOutcome = await c.step(`task:${t.id}:verify:${n}`, (i) => this.#verifyTask(p, i, t.id, built.summary))
      if (r.ok) return
      feedback = r.feedback
    }
    await c.step(`task:${t.id}:rejected`, () => this.store.setStatus(p, t.id, 'rejected', { lastFailure: feedback }))
    throw new Fatal(`"${t.title}" was rejected ${max} times. Last reason:\n${feedback.slice(0, 1500)}`)
  }
  async #builder(
    p: string,
    info: StepInfo,
    t: TaskData,
    feedback: string,
    refused: number,
    guidance: string,
    checks: Promise<unknown>,
    inbox = new Inbox(),
    design?: Promise<unknown>,
    pages?: Promise<{ summary: string; decisions: string[] }>,
    half?: ReturnType<Work['second']>,
  ) {
    const b = this.blueprint(p)!,
      repo = this.repo(p),
      name = safeName(t.id),
      interrupted = await repo.salvage(name),
      ws = await repo.open(name)
    // Packages that are already here need no installing, as long as git leaves them out of the work.
    const key = existsSync(join(ws, 'node_modules')) ? null : installKey(ws, b.runtime.install),
      lent =
        !!key &&
        (await repo.ignores(name, 'node_modules/')) &&
        (!key.startsWith(MANY) || (await repo.ignores(name, 'any/node_modules/'))) &&
        (await lendPackages(this.dir(p, 'packages'), key, ws, false))
    const learned = forBuilding(this.store, p)
    const claims = [...new Set([...t.claims, ...this.#due(p, t).now])].map((x) => `- ${this.store.node(p, x)?.title ?? x}`).join('\n')
    const room = `Every tool starts in your workspace and sees the same files at once. Use relative paths. It has no git history.${lent ? ' The packages are already installed.' : ''}${t.direct && !this.source(p) ? ' The factory itself writes docs/PRODUCT.md, docs/ARCHITECTURE.md and docs/RUNBOOK.md from the promises: do not edit them. README.md is yours.' : ''}`
    if (pages && !existsSync(join(ws, b.seam!.file))) writeInside(ws, b.seam!.file, b.seam!.between)
    const second = half && b.seam!.second
    if (second) {
      if (!existsSync(join(ws, second.file))) writeInside(ws, second.file, second.between)
      this.#open(`${p} ${t.id}`).resolve()
    }
    const how = `# How to work
This product is yours, from here to its release. The contract is binding, and hidden checks are being written from it beside you; where it leaves something open, the owner's own words decide.${
      pages
        ? `

You build everything that lies under the pages: data, rules, server and their tests. A design engineer makes the pages at the same time, in a folder of their own; you meet at the interface, which is in your workspace already as ${b.seam!.file}: do not change it. Do not write pages, not even as placeholders beyond what your tests need: ${b.seam!.pages.join(', ')} will be put into your workspace, replacing what is there. When your part stands and its tests pass, call \`wait_for_pages\`.`
        : ''
    }${design ? ' The design is being made beside you as well. Start with what lies under the pages: data, rules, server and their tests. Then call `wait_for_design`, and build the pages from what it brings.' : ''}

${second ? `A second engineer, as able as you, builds this half in your workspace at the same time: ${second.title} (${second.paths.join(', ')}). You meet at ${second.file}, which is there already with ${b.seam!.file}; neither of you changes them. Leave those paths alone until your colleague is done. Everything else under the pages is your half. Begin with package.json and the settings of the compiler, since both of you need them, and start writing at once: what is hard to change is settled in the plan, so decide the rest as you write it. When your half stands, call \`wait_for_colleague\`, bring both together, and see all tests pass. Parts of your half that follow a pattern you have set can go to helpers with \`delegate\`, several in one step.` : `First write what everything else rests on: how data is kept, the rules that must never be wrong, who may do what, and how one route is made from end to end. That is yours alone. Then most of what is left follows from it: more routes made the same way, exports, upkeep, the tests. Give it away with \`delegate\` in one step, in two to four parts that touch different files, each with the pattern to follow and every rule of the contract that applies to it. Read what comes back as you would a colleague's work; you answer for it.`}

Keep it as small as the contract allows: no layer, option or helper that has one use. Tests cover the rules that must never be wrong and what the hidden checks cannot see, not every route again. No answer of yours is longer than about 50,000 characters: longer ones take so long that everything you know has to be read again. Hand in when it stands as a whole and you have used it once as its user would. Reviewers of the code, its security and its design look at it beside the checks, and what they find comes back to you.`
    const hand = this.handIn(p, info, t.id, checks, inbox),
      start = t.direct && !t.whole && !feedback && !interrupted ? await headStart(repo, await repo.head(), t.instructions) : ''
    const work = this.workforce.run({
      project: p,
      role: 'builder',
      info,
      ...(t.whole ? { minutes: 150 } : {}),
      cwd: ws,
      files: 'read',
      schema: C.BUILT,
      facts: {
        whole: t.whole === true,
        careful: t.sensitive === true || SENSITIVE.test(t.instructions),
        ...(t.claims.length ? { promises: t.claims.length } : {}),
        words: words(t.instructions),
        refused,
      },
      system: isLean(t) ? LEAN : systemFor('builder'),
      inbox,
      tools: [
        t.direct && !t.whole
          ? this.rehearsal.whileTrying(p, info, t, inbox, this.tools.changeTool(p, ws, info), checks)
          : this.tools.changeTool(p, ws, info),
        this.tools.runTool(p, ws, info),
        ...(b.runtime.surface === 'web' ? [this.tools.shotTool(p, ws, b.runtime, info)] : []),
        this.tools.delegateTool(p, ws, info, t.instructions, t.whole === true),
        ...(design ? [this.#designTool(p, t.id, design)] : []),
        ...(half ? [this.#secondTool(half)] : []),
        ...(Intent.isOpen(t) ? [this.intent.tool(p, t.id)] : []),
        ...(pages ? [this.#pagesTool(p, info, t, inbox, pages, half)] : []),
        ...this.checks.objectTool(p),
        ...(this.source(p) && t.direct && !t.whole ? [this.gates.cases.tool(p, t.id, info)] : []),
        hand.tool,
      ],
      going:
        [
          `You were cut off by a usage limit or a restart, and can go on now. Your workspace is as you left it, everything you were running has stopped, and a hand-in that was under way did not count. Go on where you stopped: look only at what you are unsure of, finish, and hand in.`,
          claims && `# What must be true when you are done, as it stands now\n${claims}`,
          feedback && `# What independent verification observed of the earlier attempt\n${feedback}`,
        ]
          .filter(Boolean)
          .join('\n\n') + guidance,
      // Whoever made the plan knows why it is so. Somebody new would have to think all of it through again.
      ...(t.whole && !feedback && !interrupted
        ? {
            after: {
              role: 'architect' as const,
              cwd: this.dir(p, 'agents', 'architect'),
              say:
                [
                  `Your blueprint is accepted as it stands. You are its engineer now and build it, with new tools and in a workspace of your own. What you decided stays decided: do not go over it again, and turn to the code. Where the contract turns out to be wrong, say so at the end.`,
                  how,
                  `# The owner's own words\n${t.instructions}`,
                  STARTS,
                  room,
                  learned,
                ]
                  .filter(Boolean)
                  .join('\n\n') +
                this.outside(p) +
                guidance,
            },
          }
        : {}),
      prompt:
        [
          `# Task: ${t.title}\n${t.instructions}`,
          room,
          claims && `# What must be true when you are done\n${claims}`,
          `# Product\n${this.store.project(p)!.name}: ${b.summary}\nFor: ${b.users}\nStack: ${b.stack}\nOut of scope: ${b.outOfScope.join('; ') || 'nothing stated'}`,
          t.whole
            ? `# Contract\n${b.contract}${pages ? `\n\n# The interface between you and the design engineer\n\`\`\`\n${b.seam!.between}\n\`\`\`` : ''}${second ? `\n\n# The interface between you and the second engineer\n\`\`\`\n${second.between}\n\`\`\`` : ''}\n\n${how}`
            : isLean(t)
              ? [LEAN_HOW, isSparing() && SPARING, breaksOwn(t) && BREAK_IT].filter(Boolean).join('\n\n')
              : t.direct
                ? `# How to work\nStart now, from the owner's words and the code. The contract so far is in docs/ARCHITECTURE.md; look things up there rather than reading it all. ${Intent.isOpen(t) ? 'The owner said little, so you say what it means: read what you need, think it through, and call `settle` before you write code. The promises are made from that and reach you as a message' : 'What this change promises is being written down beside you and reaches you as a message within a minute or two'}. Do not wait for it. Where the owner spelled the behaviour out, do exactly that. Where they only said what they want to be able to do, the rest is yours to think of before you write: follow what is new through its whole life with the people who will live with it, from how it begins to how it is put right and how it ends, and go through the rules the product has already for those that were made without it in mind. People give things as they have them in front of them; what the product can work out from that, it does itself, and nobody has to. What they would come back for within weeks belongs to the change; what would merely be nice does not. Say at the end, in everyday words, what you decided for them and what is still not possible. Make the smallest change that is complete in this sense and fits the code, with a few tests of the behaviour that matters: everything the product does today must keep working, and an existing database keeps its data.`
                : `# Contract\n${b.contract}`,
          `# Runtime\n${JSON.stringify(b.runtime, null, 1)}\n${STARTS}`,
          `# Paths you may change\n${t.owns.join('\n')}`,
          learned,
          start,
          interrupted &&
            '# An earlier session was interrupted\nIts unfinished work is in the workspace. Look at what is there and what is missing, check it before relying on it, and continue from it.',
          feedback &&
            `# Your earlier attempt was rejected\nThe work so far is in the workspace. What independent verification observed:\n${feedback}\nFind the cause before changing anything.`,
        ]
          .filter(Boolean)
          .join('\n\n') +
        this.outside(p) +
        guidance,
    })
    work.finally(() => this.intent.over(p, t.id)).catch(() => {})
    // Accepted work is released at once. What the builder still has to say is recorded when it comes.
    const out = await Promise.race([work, hand.done])
    if (!out) {
      work.catch(() => {})
      return { summary: '', accepted: true }
    }
    if (!hand.accepted) await repo.commit(name, `${t.title}\n\n${out.summary}\n\nTask: ${t.id}`, `Ptah builder <builder@ptah.local>`)
    return { summary: out.summary as string, accepted: hand.accepted }
  }
  #designTool(p: string, id: string, design: Promise<unknown>): Tool {
    return {
      name: 'wait_for_design',
      description: 'Waits until the design is there. Call it when everything under the pages stands, not before.',
      input: obj({}),
      run: async () => {
        await this.workforce.aside(() => design)
        await this.bring(p, id)
        return {
          text: 'The design is in your workspace: design/prototype.html is what the product has to look like, and design/tokens.css has its colours, sizes and fonts. If it is improved later, a message tells you what changed.',
        }
      },
    }
  }
  /** Lets a builder have its work judged without ending its session, so that what it knows is still there when something has to be fixed. */
  handIn(p: string, info: StepInfo, id: string, checks: Promise<unknown>, inbox: Inbox) {
    const { promise: done, resolve } = Promise.withResolvers<null>()
    const hand = {
      accepted: false,
      tool: null as unknown as Tool,
      done,
    }
    let times = 0,
      judging: ReturnType<Tool['run']> | null = null
    hand.tool = {
      name: 'hand_in',
      description:
        'Hand in your finished work. It is built from a clean checkout and every promise is tried independently, which can take some minutes. You get back whether it was accepted, or what did not hold.',
      input: obj({ summary: str('what was built and how it was tried, for the commit') }),
      run: (a, signal) =>
        (judging ??= judge(a, signal).finally(() => {
          judging = null
        })),
    }
    // Whoever hands in twice gets one answer, not two judgements beside each other.
    const judge: Tool['run'] = async ({ summary }) => {
      if (hand.accepted) return { text: 'Your work was accepted already. Finish now.' }
      this.intent.over(p, id)
      if (++times > ATTEMPTS) return { text: 'That was the last time. Finish now, and say under concerns what you could not solve.' }
      const early = await this.workforce.aside(() => this.rehearsal.rest(p, id))
      if (early) {
        times--
        return { text: `Not tried again yet, because this was found meanwhile. ${early}` }
      }
      const r = await this.workforce.aside(async () => {
        try {
          // Everything but the new checks can be tried as soon as the promises are written down.
          const seen = await this.#designNow(p)
          await Promise.race([checks, this.written.get(`${p} ${id}`)?.promise ?? checks])
          if (seen !== (await this.#designNow(p))) {
            await this.bring(p, id)
            times--
            return 'design'
          }
          await this.repo(p).commit(safeName(id), `${summary}\n\nTask: ${id}`, 'Ptah builder <builder@ptah.local>')
          return await this.#verifyTask(p, info, id, summary, inbox, checks)
        } catch (e) {
          if (!(e instanceof Suspend)) throw e
          this.store.setStatus(p, id, 'building', {}, 'verifier', info.run)
          return null
        }
      })
      if (r === 'design')
        return {
          text: 'Not tried yet: the design was finished or improved while you worked. The current one is in design/. Bring the pages in line with it, look at them, and hand in again.',
        }
      if (!r) return { text: 'The owner has to approve the promises first. Finish now; your work is kept and checked afterwards.' }
      // Where the check was at fault, nothing is said about the work.
      const wrongly = !r.ok && r.feedback.includes(CONTESTED)
      if (!wrongly) {
        inbox.verdict ??= r.ok
        if (!r.ok) inbox.learn('refused')
      }
      if (r.ok) {
        hand.accepted = true
        resolve(null)
        return {
          text: 'Accepted: every promise holds on a clean build, and the work is on the main branch. Finish now, without further changes.',
        }
      }
      this.store.setStatus(p, id, 'building', { attempts: times + 1 }, 'builder', info.run)
      return {
        text: `Not accepted yet. What independent verification observed:\n\n${r.feedback}\n\nFind the cause, fix it, and hand in again.${this.gates.cases.told(p, id)}${this.source(p) ? ' Never bend right work to a finding that the repository itself contradicts: use `object`.' : ''}${this.#finishing.has(`${p} ${id}`) ? ' The rest is still being tried. If more does not hold, a message tells you while you work.' : ''}`,
      }
    }
    return hand
  }
  /**
   * The claims a task answers for now. A check that opens a page cannot pass before the pages exist, so work
   * underneath them leaves such claims to the last unfinished task that builds on it, which takes them over.
   */
  #due(p: string, t: TaskData): { now: string[]; later: string[] } {
    const tasks = this.store.nodes<TaskData>(p, 'task'),
      at = new Map(tasks.map((x) => [x.id, x]))
    const under = (id: string, seen = new Set<string>()): Set<string> => {
      for (const d of at.get(id)?.data.dependsOn ?? [])
        if (!seen.has(d)) {
          seen.add(d)
          under(d, seen)
        }
      return seen
    }
    const above = (id: string) => tasks.filter((x) => x.id !== t.id && x.status !== 'done' && under(x.id).has(id))
    const opensPage = (claim: string) => /\bpage\s*\(/.test(this.checks.checkFor(p, { id: claim })?.data.source ?? '')
    const left = (x: TaskData) => {
      const next = above(x.id)
      return next.length && (x.pages === false || next.some((n) => n.data.claims.some((c) => x.claims.includes(c))))
        ? x.claims.filter(opensPage)
        : []
    }
    const later = left(t),
      taken = [...under(t.id)].flatMap((id) => {
        const x = at.get(id)?.data
        return !x || above(id).length ? [] : x.claims.filter((c) => opensPage(c) && this.store.claimState(p, c) === 'unproven')
      })
    const active = (c: string) => this.store.node(p, c)?.status === 'active'
    return { now: [...new Set([...t.claims, ...taken])].filter((c) => active(c) && !later.includes(c)), later: later.filter(active) }
  }
  /** What is still being tried of work that was already sent back. When it is handed in again that is stopped: all of it is tried again, on what is there now. */
  #finishing = new Map<string, { over: Promise<void>; stop: () => void }>()
  /**
   * Judges a candidate and, only if everything holds, moves main to it. Whoever can still be told hears of the first thing
   * that does not hold as soon as it is known, and of the rest while already putting it right.
   */
  async #verifyTask(
    p: string,
    info: StepInfo,
    id: string,
    summary: string,
    inbox?: Inbox,
    checks: Promise<unknown> = Promise.resolve(),
  ): Promise<TaskOutcome> {
    const rest = this.#finishing.get(`${p} ${id}`)
    rest?.stop()
    await rest?.over
    await this.rehearsal.enough(p, id)
    const repo = this.repo(p),
      name = safeName(id),
      s = this.store
    s.setStatus(p, id, 'verifying', {}, 'verifier', info.run)
    const note = (all: (Caught | null)[]) => {
      const caught = all.filter((x) => x !== null)
      return caught.length ? { caught: [...(s.node<TaskData>(p, id)!.data.caught ?? []), ...caught].slice(-40) } : {}
    }
    const reject = (commit: string, feedback: string, caught: (Caught | null)[] = []): TaskOutcome => {
      s.setStatus(p, id, 'rejected', { lastFailure: feedback, ...note(caught) }, 'verifier', info.run)
      return { ok: false, commit, feedback }
    }
    let ready = false
    checks.then(
      () => {
        ready = true
      },
      () => {},
    )
    const terms = () =>
      JSON.stringify([this.blueprint(p)!.contract, s.node<TaskData>(p, id)!.data.claims.map((x) => [x, s.node(p, x)?.title])])
    for (;;) {
      const t = s.node<TaskData>(p, id)!.data,
        b = this.blueprint(p)!,
        agreed = terms(),
        old = new AbortController()
      await this.origin.adoptOwnerChanges(p)
      if (t.whole) {
        await this.bring(p, id)
        await repo.commit(name, 'Take the design over')
      }
      const conflicts = await repo.absorb(name),
        base = await repo.head()
      // The documents belong to the same commit, so that what was verified is exactly what is released.
      if (!conflicts.length && !this.source(p)) {
        for (const [f, text] of Object.entries(productDocs(s, p, b))) writeInside(repo.dir(name), f, text)
        await repo.commit(name, 'Update the product documentation')
      }
      const sha = await repo.squash(
        name,
        base,
        `${this.place.called(p, t)}\n\n${summary}\n\nTask: ${t.id}\nClaims: ${t.claims.join(', ') || 'none'}`,
        'Ptah builder <builder@ptah.local>',
      )
      const before = new Set((await repo.special(base)).map((x) => `${x.entry} ${x.path}`)),
        special = (await repo.special(sha)).filter((x) => !before.has(`${x.entry} ${x.path}`)).map((x) => x.path)
      if (special.length)
        return reject(sha, `Symbolic links and nested repositories are not allowed: ${special.join(', ')}. Use ordinary files.`)
      if (conflicts.length)
        return reject(
          sha,
          `Other work reached main first and conflicts in: ${conflicts.join(', ')}. The conflict markers are in these files. Resolve them so that both changes work.`,
        )
      const changed = await repo.changed(base, sha)
      if (!changed.length && t.claims.some((x) => s.claimState(p, x) === 'unproven'))
        return reject(sha, 'The workspace contains no changes.')
      const others = s
        .nodes<TaskData>(p, 'task')
        .filter((x) => x.id !== t.id && !x.data.direct && ['planned', 'building', 'verifying'].includes(x.status))
      const covers = (owns: string[], f: string) =>
        owns.some((o) => {
          const q = o.replace(/^\.?\/|\*+.*$/g, '').replace(/\/$/, '')
          return !q || f === q || f.startsWith(q + '/')
        })
      const outside = changed.filter((f) => !covers(t.owns, f) && others.some((o) => covers(o.data.owns, f)))
      if (outside.length)
        return reject(sha, `These files belong to other tasks that are still open: ${outside.join(', ')}. Undo those changes.`)
      const secrets = await scanSecrets(repo, sha, changed)
      if (secrets.length) return reject(sha, secrets.map((x) => `${x.title} (${x.detail})`).join('\n'))

      // Its own claims, and everything that held before.
      const own = () => this.#due(p, t).now
      const held = s
        .nodes(p, 'claim')
        .filter((x) => x.status === 'active' && ['proven', 'stale'].includes(s.claimState(p, x.id)))
        .map((x) => x.id)
      const was = this.source(p) ? { sha: base, own: t.claims } : undefined
      // A change is reviewed while it is tried. What the review records counts only if this commit becomes main.
      const records: (() => void)[] = []
      if (t.direct) this.gates.held.set(sha, records)
      // The product's own tests, the checks and the review run beside each other, and the builder hears of everything at once.
      const beside: {
          trying?: Promise<{ passed: Omit<Evidence, 'id' | 'ts'>[]; failures: string[] }>
          reviewing?: Promise<Issue[]>
          reading?: ReturnType<Senior['read']>
        } = {},
        begun = Promise.withResolvers<void>(),
        both = (): Promise<unknown>[] => [beside.trying, beside.reviewing, beside.reading].filter((x) => x !== undefined)
      const building = this.checks.buildAt(
        p,
        sha,
        b.runtime,
        { ...info, signal: AbortSignal.any([info.signal, old.signal]) },
        (dir) => {
          // Checks that are still being written are tried when they are there. Nothing else waits for them.
          beside.trying = ready
            ? this.checks.runClaims(p, info, sha, dir, [...new Set([...own(), ...held])], 'attempt', true, old.signal, was)
            : (async () => {
                const before = held.filter((x) => !t.claims.includes(x))
                const [older, newer] = await all([
                  this.checks.runClaims(p, info, sha, dir, before, 'attempt', true, old.signal, was),
                  checks.then(async () =>
                    terms() !== agreed
                      ? { passed: [], failures: [], failed: [] }
                      : this.checks.runClaims(
                          p,
                          info,
                          sha,
                          dir,
                          [...new Set([...own(), ...held])].filter((x) => !before.includes(x)),
                          'attempt',
                          true,
                          old.signal,
                          was,
                        ),
                  ),
                ])
                return { passed: [...older!.passed, ...newer!.passed], failures: [...older!.failures, ...newer!.failures] }
              })()
          if (t.direct)
            beside.reviewing = this.gates.review(p, info, { sha, dir: repo.dir(name), build: dir, ...(t.whole ? { whole: t.id } : {}) })
          if (t.direct)
            beside.reading = this.rehearsal.afterwards(`${p} ${id}`, () =>
              this.gates.read(p, info, {
                key: t.id,
                sha,
                base,
                dir: repo.dir(name),
                asked: t.instructions,
                promised: t.claims.map((x) => `- ${s.node(p, x)?.title ?? x}`).join('\n'),
                careful: t.sensitive === true || t.whole === true,
                whole: t.whole === true,
              }),
            )
          for (const x of both()) x.catch(() => {})
          begun.resolve()
        },
        base,
      )
      building.finally(begun.resolve).catch(() => {})
      const whole = (async () => {
        try {
          await building
          await all<unknown>(both())
        } finally {
          await Promise.allSettled(both())
          this.gates.held.delete(sha)
        }
      })()
      whole.catch(() => {})
      await begun.promise
      const parts: Promise<Wrong[]>[] = [
        building.then((x) => (x.ok ? [] : [notBuilt(this.checks.buildFailure(x))])),
        ...(beside.trying ? [beside.trying.then((x) => x.failures.map(notHeld))] : []),
        ...(beside.reviewing ? [beside.reviewing.then((x) => x.filter(blocking).map(notSound))] : []),
        ...(beside.reading ? [beside.reading.then((x) => x.stops.map(notSound))] : []),
      ]
      let done = false
      const settled = Promise.allSettled(parts).then((x) => {
        done = true
        return x.flatMap((y) => (y.status === 'fulfilled' ? y.value : []))
      })
      const first =
        inbox &&
        (await new Promise<Wrong[]>((ok) => {
          for (const x of parts)
            x.then(
              (w) => {
                if (w.length) ok(w)
              },
              () => {},
            )
          settled.then(() => ok([]))
        }))
      if (first?.length && !done) {
        const key = `${p} ${id}`
        this.#finishing.set(key, {
          stop: () => old.abort(new Error('Newer work was handed in')),
          over: settled.then((x) => {
            this.#finishing.delete(key)
            const more = x.filter((w) => !first.includes(w))
            if (!more.length || info.signal.aborted || old.signal.aborted) return
            s.setStatus(p, id, 'building', note(more.map((w) => w.caught)), 'verifier', info.run)
            inbox!.tell(
              `More about the work you handed in, now that the rest was tried:\n\n${more.map((w) => w.text).join('\n\n')}\n\nPut this right too, before you hand in again.`,
            )
          }),
        })
        return reject(
          sha,
          first.map((w) => w.text).join('\n\n'),
          first.map((w) => w.caught),
        )
      }
      await whole
      if (terms() !== agreed) continue // the promises were corrected meanwhile, and the documents in the commit with them
      const build = await building,
        passed = (await beside.trying)?.passed ?? [],
        wrong = await settled
      if (wrong.length)
        return reject(
          sha,
          wrong.map((w) => w.text).join('\n\n'),
          wrong.map((w) => w.caught),
        )

      const merged = await repo.exclusive(async () => {
        if ((await repo.head()) !== base || !(await repo.advance(sha))) return false
        s.tx(() => {
          s.expireProof(p, changed, `Task ${t.id}`)
          for (const f of changed) s.link(p, t.id, 'touches', `file:${f}`)
          this.checks.prove(p, passed, info.run)
          this.gates.gate(p, 'build', sha, true, wellBuilt(build), { stages: build.stages }, info.run)
          for (const x of records) x()
          s.setStatus(p, t.id, 'done', { commit: sha, summary, lastFailure: '' }, 'verifier', info.run)
        })
        return true
      })
      if (!merged) continue // main moved while we were verifying: verify again on top of it
      this.gates.forget(p, t.id)
      this.rehearsal.forget(p, t.id)
      if (!inbox) await repo.close(name)
      return { ok: true, commit: sha, feedback: '' }
    }
  }
}
