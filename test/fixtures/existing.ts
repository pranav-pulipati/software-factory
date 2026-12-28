import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentRequest, AgentResult } from '../../src/agents/provider.ts'
import { Scripted, use } from './scripted.ts'

export const put = (dir: string, f: string, c: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), c) }
/** A small library that already exists, with one fault: slug does not trim. */
export const EXISTING = { 'index.mjs': 'export const slug = (s) => s.toLowerCase()\n', 'index.test.mjs': "import t from 'node:test'; t('x', () => {})\n" }
/** What makes a request one that leaves nothing to settle: its engineer and QA begin at the same time. */
export const SPELLED = '\n\nThe library gets a function for it that takes one text and returns another one. The answer is in capital letters, with one exclamation mark at its end and nothing else added. Everything that the library does today stays exactly as it is now.'
export const claim = (id: string, statement: string) => ({ id: `text.${id}`, statement, importance: 'must' })
const old = [claim('lower', 'slug lowers the case'), claim('trim', 'slug trims spaces')]
const runtime = { surface: 'library', install: '', build: '', test: 'node --test', start: '', health: '' }
const plan = (claims: object[], tasks: object[]) => ({ name: 'Text', summary: 'Text helpers', users: 'Programmers', outOfScope: [], stack: 'Node', risks: [], decisions: [], runtime, contract: 'index.mjs exports slug(text), which returns a lower-case string without spaces at the ends. '.repeat(4), capabilities: [{ id: 'text', title: 'Text', summary: '', claims }], tasks })
export const change = (claims: object[]) => ({ summary: '', runtime, contractEdits: [], contractAdd: '', capabilities: [{ id: 'text', title: '', summary: '', claims }], retire: [], sensitive: true, decisions: [], risks: [], inScopeNow: [] })
export const check = (expr: string, want: string) => `export default async (t) => { const r = await t.run(\`node --input-type=module -e "import * as m from '/work/index.mjs'; console.log(${expr})"\`); t.equal(r.stdout.trim(), '${want}', 'the result is right') }`
export const CHECKS: Record<string, string> = { 'text.lower': check("m.slug('ABC')", 'abc'), 'text.trim': check("m.slug(' a ').length", '1'), 'text.shout': check("m.shout('a')", 'A!') }

/** Plays the roles for a repository that already exists. */
export class Dev extends Scripted {
  peak = 0; active = 0; /** How often the commands had to be found out again. */ relearned = 0; /** The commands it found then, which it goes on using. */ commands: object = {}; told = ''; /** Makes the builder wait for a message from the owner. */ patient = false; security: string[] = []; read: string[] = []; /** What the senior reviewer answers, one after another. */ senior: { summary: string; touches?: unknown[]; earlier: unknown[]; issues: unknown[] }[] = []
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 })
    if (/do not work any more/.test(r.prompt)) { this.relearned++; this.commands = { runtime: { ...runtime, build: 'node make.mjs' } }; this.answers.push(await use(r, 'clean_build', { install: '', build: 'node make.mjs', test: 'node --test' })); return done({ install: '', build: 'node make.mjs', test: 'node --test', start: '' }) }
    if (/into a blueprint/.test(r.system)) {
      if (r.tools.some((t) => t.name === 'clean_build')) {
        this.answers.push(await use(r, 'clean_build', { install: '', build: 'exit 3', test: '' }), await use(r, 'clean_build', { install: '', build: '', test: 'test -z "$NO_COLOR" && node --test' }))
        await use(r, 'run', { command: 'ls index.mjs && touch only-here' })
      }
      return done({ ...plan(old, []), runtime: { ...runtime, test: 'test -z "$NO_COLOR" && node --test' } })
    }
    if (r.tools.some((t) => t.name === 'promise') && /Add note/.test(r.prompt)) { this.answers.push(await use(r, 'promise', { ...change([]), ...this.commands })); return done({ summary: '', written: [] }) }
    if (r.tools.some((t) => t.name === 'promise')) { await use(r, 'promise', change([claim('shout', 'shout adds an exclamation mark')])); this.answers.push(await use(r, 'write_checks', { checks: [{ claim: 'text.shout', source: CHECKS['text.shout'] }] })); return done({ summary: '', written: [] }) }
    if (/You are independent QA/.test(r.system)) { for (const [k, v] of Object.entries(CHECKS)) if (r.prompt.includes(`- ${k}:`)) put(r.cwd, `checks/${k}.mjs`, v); return done({ summary: '', written: [] }) }
    if (/An independent check failed/.test(r.system)) return done({ verdicts: [...r.prompt.matchAll(/^## (text\.\w+)/gm)].map((m) => ({ claim: m[1], fault: 'product', reason: 'r', observation: 'Spaces stay' })) })
    if (/most experienced engineer/.test(r.system)) { this.read.push(r.prompt); const said: any = this.senior.shift() ?? { summary: 'Good work', touches: [], earlier: [], issues: [] }
      // Whoever has the old version beside the new one also says whether it worked before.
      return done(/others depend on/.test(r.system) ? { ...said, issues: said.issues.map((x: object) => ({ broke: false, seen: false, ...x })) } : said) }
    if (/security reviewer/.test(r.system)) { this.security.push(r.prompt); return done({ summary: '', touches: [], earlier: [], issues: [] }) }
    if (/senior engineer/.test(r.system)) {
      this.active++; this.peak = Math.max(this.peak, this.active)
      if (this.patient) await new Promise<void>((ok) => r.inbox!.listen((t) => { if (/^The owner of the product writes/.test(t)) { this.told = t; ok() } }))
      const f = /note (\w)/.exec(r.prompt)?.[1]
      if (f) { for (let i = 0; i < 100 && this.peak < 2; i++) await new Promise((x) => setTimeout(x, 20)); put(r.cwd, `notes/${f}.txt`, f) }
      else put(r.cwd, 'index.mjs', readFileSync(join(r.cwd, 'index.mjs'), 'utf8') + 'export const shout = (s) => s.toUpperCase() + "!"\n')
      this.active--; return done({ summary: 'done', concerns: [] })
    }
    return super.run(r)
  }
}
