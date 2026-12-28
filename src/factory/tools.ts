import { readFileSync } from 'node:fs'
import { confine } from '../sandbox/confine.ts'
import type { Runtime } from '../kernel/types.ts'
import { all, type StepInfo } from '../engine/engine.ts'
import type { Tool } from '../agents/provider.ts'
import { bool, int, list, obj, str, oneOf } from '../agents/schema.ts'
import { sh } from '../sandbox/sandbox.ts'
import * as C from './contracts.ts'
import { systemFor } from './roles.ts'
import { applyFileEdits, type Edit } from './edits.ts'
import { Part, type Place } from './place.ts'
import type { Checks } from './checks.ts'
import { words } from './fitting.ts'
import type { Shot } from './verify.ts'

/** The tools that agents get. Every one is confined to the workspace it was made for. */
export class Tools extends Part {
  private readonly checks: Checks
  constructor(place: Place, checks: Checks) {
    super(place)
    this.checks = checks
  }
  /** Edits and the command that tries them, in one step. */
  changeTool(p: string, ws: string, info: StepInfo): Tool {
    const run = this.runTool(p, ws, info)
    return {
      name: 'change',
      description:
        'Make any number of edits, in any number of files, and then run a command that builds and tests them, all in one step. An edit replaces the text in find, which has to be in the file exactly once, by replace. For a new file, or to write one anew, give content instead.',
      input: obj(
        {
          edits: list(
            obj(
              {
                file: str('relative to the workspace'),
                find: str(),
                replace: str(),
                all: bool('replace every occurrence'),
                content: str('the whole file'),
                remove: bool('delete the file'),
              },
              ['find', 'replace', 'all', 'content', 'remove'],
            ),
          ),
          run: str('bash command to run afterwards, as with the run tool'),
        },
        ['run'],
      ),
      run: async (a: { edits: Edit[]; run?: string }, signal) => {
        const { done, problems } = applyFileEdits(ws, a.edits),
          made = done.length ? `Changed ${done.join(', ')}.` : 'Nothing was changed.'
        if (problems.length)
          return {
            text: `${made}\nThese edits were not made${a.run ? ', so the command did not run' : ''}:\n${problems.map((x) => `- ${x}`).join('\n')}\nEvery other edit is in place. Repeat only these.`,
          }
        return a.run ? { text: `${made}\n${(await run.run({ command: a.run }, signal)).text}` } : { text: made }
      },
    }
  }
  /** Lets whoever owns a piece of work divide it: parts a specialist decides about, and parts where only typing is left. */
  delegateTool(
    p: string,
    ws: string,
    info: StepInfo,
    whole: string,
    /** Work on which much rests: nobody smaller than Sonnet touches it. */ careful = false,
  ): Tool {
    return {
      name: 'delegate',
      description:
        'Give a part of your work to a helper in your workspace, and get back what was done and decided. Call it several times in one step for parts in different files: they are done at the same time. The helper sees the files and your instructions, and nothing else you know.',
      input: obj({
        part: str('a few words, for the record'),
        instructions: str(
          'yours: what has to be true at the end, the boundary, and what others rely on. settled: exactly what to write, where, and how to try it; for tests every case with its outcome',
        ),
        files: list(str('path'), 'the files it needs to see: those to change, and one that shows the pattern to follow'),
        authority: oneOf(
          ['settled', 'yours'],
          'settled: nothing is left to decide. yours: a specialist decides how, inside the boundary you give',
        ),
      }),
      run: async (a: { part: string; instructions: string; files: string[]; authority: string }) => {
        let room = 60_000
        const shown = a.files.flatMap((f) => {
          try {
            const text = readFileSync(confine(ws, f), 'utf8')
            if (text.length > room || text.includes('\0')) return []
            room -= text.length
            return [`<file path="${f}">\n${text}\n</file>`]
          } catch {
            return []
          }
        })
        const r = await this.workforce.aside(() =>
          this.workforce.run({
            project: p,
            role: 'helper',
            info,
            cwd: ws,
            files: 'read',
            schema: C.HELPED,
            system: systemFor('helper'),
            facts: { careful: careful || a.authority === 'yours', files: a.files.length, words: words(a.instructions) },
            tools: [this.changeTool(p, ws, info), this.runTool(p, ws, info)],
            prompt: `# Your part: ${a.part}\n${a.authority === 'yours' ? 'This part is yours: you decide how.' : 'This part is settled: do what is written here.'}\n\n${a.instructions}\n\n# The whole it belongs to, for orientation\n${whole}${shown.length ? `\n\n# Files as they are now. Do not read them again\n${shown.join('\n')}` : ''}`,
          }),
        )
        return {
          text: `${r.summary}${r.decisions.length ? `\n\nDecided:\n${r.decisions.map((x: string) => `- ${x}`).join('\n')}` : ''}${r.open.length ? `\n\nOpen:\n${r.open.map((x: string) => `- ${x}`).join('\n')}` : ''}`,
        }
      },
    }
  }
  runTool(p: string, ws: string, info: StepInfo, /** Seconds after which a command that does nothing is given up. */ idle = 60): Tool {
    return {
      name: 'run',
      description:
        'Run a bash command in the sandbox. The workspace is /work and the command starts there. No internet. Background processes end with the command.',
      input: obj(
        {
          command: str(),
          registries: bool('allow package registries, for installing dependencies'),
          timeout_seconds: int('default 120, at most 600'),
        },
        ['registries', 'timeout_seconds'],
      ),
      run: async (a) => {
        const r = await sh(
          {
            workspace: ws,
            mode: 'write',
            cache: this.dir(p, 'cache'),
            registries: a.registries ?? false,
            browser: true,
            memoryMb: 4096,
            env: { DATA_DIR: '/tmp/data', PORT: '8080' },
          },
          `mkdir -p /tmp/data; ${a.command.replaceAll(ws, '/work')}`,
          {
            timeoutMs: Math.min(600, Math.max(1, a.timeout_seconds ?? 120)) * 1000,
            signal: info.signal,
            ...(a.registries ? {} : { idleMs: idle * 1000 }),
          },
        )
        return { text: `exit ${r.code}\n${r.output}` }
      },
    }
  }
  /** Pictures of the running product and, for comparison, of files such as the prototype. */
  shotTool(p: string, dir: string, runtime: Runtime, info: StepInfo, files = dir): Tool {
    let kept: string | undefined
    return {
      name: 'screenshot',
      description:
        'See pages as images, up to eight in one call, with what is measurably wrong on each: cut off, overlapping, too small, scrolling sideways (run the build first if the product has one). A target is a path of the running product ("/") or an HTML file ("file:design/prototype.html"). The product starts empty with every call. setup is JavaScript that runs once on its first page before the pictures, for example with fetch: sign up, sign in, add data worth looking at. The browser stays signed in for all pictures, and setup is kept for later calls, so give it once.',
      input: obj(
        {
          pictures: list(
            obj(
              {
                target: str(),
                width: int('390 for a phone, 1280 is the default'),
                dark: bool(),
                full: bool('whole page'),
                script: str('JavaScript run on this page first, for example to click something'),
              },
              ['width', 'dark', 'full', 'script'],
            ),
          ),
          setup: str('replaces an earlier one'),
        },
        ['setup'],
      ),
      run: async (a: { pictures: (Shot & { target: string })[]; setup?: string }) => {
        if (!a.pictures.length || a.pictures.length > 8) throw new Error('One to eight pictures at a time')
        if (runtime.surface !== 'web' && a.pictures.some((x) => !x.target.startsWith('file:'))) throw new Error('this product has no pages')
        if (a.setup !== undefined) kept = a.setup || undefined
        const of = (own: boolean) =>
          a.pictures
            .filter((x) => x.target.startsWith('file:') === own)
            .map(({ target, ...x }): Shot => ({ ...x, ...(own ? { file: target.slice(5) } : { path: target }) }))
        const some = await all(
          [of(false), of(true)].map(async (x, own) =>
            x.length ? this.checks.pictures(p, own ? files : dir, runtime, x, own ? undefined : kept, info) : null,
          ),
        )
        return { text: some.flatMap((x) => (x ? [x.text] : [])).join('\n'), images: some.flatMap((x) => x?.images ?? []) }
      },
    }
  }
  fileShotTool(p: string, cwd: string, runtime: Runtime, info: StepInfo): Tool {
    return {
      name: 'screenshot',
      description:
        'See the prototype as an image. script is optional JavaScript run in the page first, for example to click something or open a state.',
      input: obj({ target: str('always "prototype.html"'), width: int(), dark: bool(), full: bool('whole page'), script: str() }, [
        'width',
        'dark',
        'full',
        'script',
      ]),
      run: (a) =>
        this.checks.shoot(p, cwd, { runtime, file: 'prototype.html', width: a.width, dark: a.dark, full: a.full, script: a.script }, info),
    }
  }
  /** A person's hands and eyes on the prototype. */
  walkTool(p: string, cwd: string, runtime: Runtime, who: { width: number; zoom?: number | undefined }, info: StepInfo): Tool {
    let acts: { do: string; on: string; text?: string }[] = [],
      looks = 0
    const ENOUGH = 22
    return {
      name: 'use',
      description:
        'Do one or more things on the screen, one after another, and then see it. With no steps you only look. again: open it afresh first.',
      input: obj(
        {
          steps: list(
            obj(
              {
                do: oneOf(['press', 'type', 'choose', 'key', 'scroll']),
                on: str('press, type, choose: the name exactly as listed. key: such as Tab, Enter or Escape. scroll: up or down'),
                text: str('what to type or choose'),
              },
              ['text'],
            ),
          ),
          again: bool(),
        },
        ['again'],
      ),
      run: async (a) => {
        if (++looks > ENOUGH + 3) return { text: 'Your time is up. Report what happened so far; what you did not get to was not reached.' }
        if (a.again) acts = []
        const before = acts.length,
          tried = [...acts, ...a.steps].slice(0, 60),
          r = await this.checks.walk(p, cwd, { runtime, file: 'prototype.html', ...who, acts: tried }, info)
        acts = r.stuck ? tried.slice(0, r.stuck.step) : tried
        // Two screens of things to press are told in full, the rest by name.
        const near = r.seen.filter((x) => !x.away || x.here).concat(r.seen.filter((x) => x.away && !x.here).slice(0, 25)),
          far = r.seen.filter((x) => !near.includes(x))
        return {
          imagePng: r.imagePng,
          text: `${r.stuck ? `${r.stuck.step > before ? `The first ${r.stuck.step - before} worked. Then: ` : ''}${r.stuck.why}.\n\n` : ''}${looks >= ENOUGH ? 'Your patience is running out: finish what you are doing and report.\n\n' : ''}On the screen you can use:\n${near.map((x) => `- ${x.name} (${[x.kind, x.value && `now "${x.value}"`, x.off && 'switched off', x.here && 'selected by the keyboard', x.away && `out of sight, ${x.away}`].filter(Boolean).join(', ')})`).join('\n') || 'nothing'}${
            far.length
              ? `\nFurther away, after scrolling: ${far
                  .slice(0, 150)
                  .map((x) => x.name)
                  .join('; ')}${far.length > 150 ? `; and ${far.length - 150} more` : ''}`
              : ''
          }`,
        }
      },
    }
  }
}
