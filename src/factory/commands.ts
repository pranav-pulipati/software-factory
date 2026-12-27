import { mkdirSync } from 'node:fs'
import { basename } from 'node:path'
import type { Tool } from '../agents/provider.ts'
import { obj, str } from '../agents/schema.ts'
import type { Ctx, StepInfo } from '../engine/engine.ts'
import type { Runtime } from '../kernel/types.ts'
import { clear } from '../sandbox/confine.ts'
import type { Checks } from './checks.ts'
import * as C from './contracts.ts'
import { Part, type Place } from './place.ts'
import { COMMANDS, systemFor } from './roles.ts'
import type { Tools } from './tools.ts'
import { copyTree } from './verify.ts'

type Told = Pick<Runtime, 'install' | 'build' | 'test'>
const SAYS =
  /^(package\.json|pnpm-workspace\.yaml|pyproject\.toml|setup\.(py|cfg)|requirements[\w.-]*\.txt|cargo\.toml|go\.mod|(gnu)?makefile|justfile|cmakelists\.txt|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|pom\.xml|gemfile|composer\.json|[\w.-]+\.csproj)$/i

/** Whether commits that touched these files can have made the commands wrong. `read` gives a file before and after them. */
export async function mayDiffer(files: string[], told: Told, read: (file: string) => Promise<[string, string]>): Promise<boolean> {
  const words = `${told.install} ${told.build} ${told.test}`.split(/[\s;&|()'"=]+/).map((w) => w.replace(/^\.\//, ''))
  if (files.some((f) => words.includes(f))) return true
  for (const f of files.filter((x) => SAYS.test(basename(x)))) {
    if (basename(f) !== 'package.json') return true
    // Its version and its packages change all the time. How it is built is said in these.
    const says = (text: string) => {
      try {
        const j = JSON.parse(text)
        return JSON.stringify([j.scripts, j.packageManager, j.workspaces, j.type])
      } catch {
        return text
      }
    }
    const [was, is] = await read(f)
    if (says(was) !== says(is)) return true
  }
  return false
}

/** How a repository of the owner is installed, built and tested: found out once, and again when their own commits change it. */
export class Commands extends Part {
  readonly #checks: Checks
  readonly #tools: Tools
  /** Changes begin beside each other. One finds out for all of them. */ readonly #turn = new Map<string, Promise<unknown>>()
  constructor(place: Place, checks: Checks, tools: Tools) {
    super(place)
    this.#checks = checks
    this.#tools = tools
  }
  /** What somebody who looks for the commands tries them with: a clean build as it counts later, and a built copy to use afterwards. */
  trying(p: string, cwd: string, info: StepInfo) {
    const dir = this.dir(p, 'agents', `${basename(cwd)}-built`),
      byHand = this.#tools.runTool(p, cwd, info)
    let built = false
    const cleanBuild: Tool = {
      name: 'clean_build',
      description:
        'Runs these commands from a clean checkout, the way Factory will: install, build, and the tests, with those that fail at times set aside. Says what failed, or that they hold; after that the run tool works in a built copy. Takes as long as they take.',
      input: obj({ install: str(), build: str(), test: str() }),
      run: async (a) => {
        const b = await this.#checks.buildAt(
          p,
          await this.repo(p).head(),
          { surface: 'library', start: '', health: '', install: a.install, build: a.build, test: a.test },
          info,
        )
        if (!b.ok) return { text: this.#checks.buildFailure(b) }
        clear(dir)
        mkdirSync(this.dir(p, 'agents'), { recursive: true })
        await copyTree(b.dir, dir)
        built = true
        const aside = b.stages.find((s) => s.unsteady)?.unsteady
        return {
          text: `They hold, in ${Math.round(b.stages.reduce((n, s) => n + s.ms, 0) / 1000)} s. Give exactly these commands in your answer. /work is a built copy from now on.${aside ? `\n\nThese tests fail at times or failed before anybody changed anything. They are known now and stop nothing:\n${aside.slice(0, 2000)}` : ''}`,
        }
      },
    }
    const run: Tool = { ...byHand, run: (a, signal) => (built ? this.#tools.runTool(p, dir, info) : byHand).run(a, signal) }
    return { tools: [run, cleanBuild], done: () => clear(dir) }
  }
  /** The commands held for the code as it is now. */
  async held(p: string) {
    this.setSource(p, { built: await this.repo(p).head() })
  }
  /** Before work on newly arrived commits begins: whoever builds it must not be judged by commands that these commits made wrong. */
  follow(c: Ctx) {
    const p = c.run.project,
      mine = (this.#turn.get(p) ?? Promise.resolve()).catch(() => {}).then(() => this.#follow(c))
    this.#turn.set(p, mine)
    return mine
  }
  async #follow(c: Ctx) {
    const p = c.run.project,
      repo = this.repo(p),
      told = this.blueprint(p)?.runtime
    if (!told) return
    const failed = await c.step('commands', async (i) => {
      const sha = await repo.head(),
        from = this.source(p)?.built
      if (from === sha) return ''
      // A file that is only on one side reads as nothing there.
      const at = (ref: string, f: string) => repo.read(ref, f).catch(() => '')
      if (from && !(await mayDiffer(await repo.changed(from, sha), told, async (f) => [await at(from, f), await at(sha, f)]))) return ''
      const b = await this.#checks.buildAt(p, sha, told, i, undefined, from)
      return b.ok ? '' : this.#checks.buildFailure(b)
    })
    if (failed)
      await c.step('commands:again', async (i) => {
        const cwd = await repo.open('commands'),
          tries = this.trying(p, cwd, i)
        try {
          const out = await this.workforce.run({
              project: p,
              role: 'architect',
              info: i,
              cwd,
              files: 'read',
              tools: tries.tools,
              schema: C.TOLD,
              system: systemFor('architect'),
              review: (o) =>
                told.test.trim() && !o.test.trim() ? ['test: its tests ran until now, so there is a command that runs them'] : [],
              prompt: `${COMMANDS}\n\n# The commands until now\n${JSON.stringify({ install: told.install, build: told.build, test: told.test, start: told.start })}\n\n# What they say now\n${failed}\n\n# Toolchain available in the sandbox\n${await this.toolchain()}`,
            }),
            now: Runtime = { ...told, ...out },
            b = await this.#checks.buildAt(p, await repo.head(), now, i)
          // Whoever broke the build, it was not this change. Its builder is told by the same failure, and may mend it.
          if (!b.ok) return this.store.emit(p, 'commands.unknown', { why: this.#checks.buildFailure(b).slice(0, 600) }, 'architect', i.run)
          const plan = this.blueprint(p)!
          this.store.putNode(
            p,
            { id: 'blueprint', kind: 'decision', title: plan.name, status: 'current', data: { ...plan, runtime: now } },
            'architect',
            i.run,
          )
          this.store.emit(p, 'commands.learned', { was: told, now }, 'architect', i.run)
        } finally {
          await repo.close('commands')
          tries.done()
        }
      })
    await c.step('commands:held', () => this.held(p))
  }
}
