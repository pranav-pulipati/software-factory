import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { CapacityError, type AgentRequest, type AgentResult } from '../src/agents/provider.ts'
import { approved, Scripted, server, use } from './fixtures/scripted.ts'

/** Reads a first version for everything, security too: it finds one thing, and later says that it is gone. */
const reads = (r: AgentRequest, calls: Scripted['calls']) => {
  calls.push({ role: 'reviewer', prompt: r.prompt, cwd: r.cwd })
  return calls.filter((c) => c.role === 'reviewer').length === 1
    ? {
        summary: '',
        touches: [],
        earlier: [],
        issues: [{ title: 'Any site can add to the counter', severity: 'high', detail: 'Check the origin', file: 'server.mjs' }],
      }
    : { summary: '', touches: [], earlier: [{ number: 1, resolved: true }], issues: [] }
}
/** One builder from the first file to the release, with a design that gets better while it works. */
class Owner extends Scripted {
  said: string[] = []
  told: string[] = []
  #handing = Promise.withResolvers<void>()
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }),
      put = (f: string, c: string) => writeFileSync(join(r.cwd, f), c)
    if (/You try a prototype/.test(r.system)) {
      await this.#handing.promise
      return done({ goals: [], troubles: [{ where: 'Add', what: 'Too small to press', weight: 'slows' }] })
    }
    if (/Improve the prototype/.test(r.prompt)) {
      const f = join(r.cwd, 'prototype.html')
      writeFileSync(f, readFileSync(f, 'utf8').replace('Kept on this device', 'Press anywhere'))
      this.calls.push({ role: 'designer', prompt: r.prompt, cwd: r.cwd })
      return done({ note: 'The whole page can be pressed', rationale: '' })
    }
    if (/most experienced engineer/.test(r.system)) return done(reads(r, this.calls))
    if (!/senior engineer/.test(r.system)) return super.run(r)
    this.calls.push({ role: 'builder', prompt: r.prompt, cwd: r.cwd })
    r.inbox!.listen((t) => this.told.push(t))
    put('server.test.mjs', "import test from 'node:test'; test('starts', () => {})\n")
    put('server.mjs', server())
    assert.equal(existsSync(join(r.cwd, 'design/prototype.html')), false, 'it starts before there is a design')
    this.said.push(await use(r, 'wait_for_design', {}))
    assert.match(readFileSync(join(r.cwd, 'design/prototype.html'), 'utf8'), /Kept on this device/)
    const early = use(r, 'hand_in', { summary: 'Counter' }),
      twice = use(r, 'hand_in', { summary: 'Counter' })
    this.#handing.resolve()
    this.said.push(await early)
    assert.equal(await twice, this.said[1])
    assert.match(readFileSync(join(r.cwd, 'design/prototype.html'), 'utf8'), /Press anywhere/)
    this.said.push(await use(r, 'hand_in', { summary: 'Counter' }))
    put('server.mjs', server() + '// asks where a request comes from\n')
    this.said.push(await use(r, 'hand_in', { summary: 'Counter' }))
    return done({ summary: 'Counter', concerns: [] })
  }
}
test('a first version has one builder, who hears from every reviewer before anything lands', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/whole-')),
    brain = new Owner(),
    app = await createApp(home, [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  app.engine.recover()
  let p = ''
  try {
    p = await approved(app, 'Something that counts, on my phone')
    const run = await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal(run.status, 'done', `${run.error} ${brain.said.join(' | ')}`)
    const by = (role: string) => brain.calls.filter((c) => c.role === role),
      task = app.store.node<any>(p, 'app')!
    assert.match(by('builder')[0]!.prompt, /on my phone/)
    assert.equal(by('builder').length, 1, 'nobody else had to learn the code')
    assert.match(brain.said[0]!, /has to look like/)
    assert.match(brain.said[1]!, /^Not tried yet: the design/)
    assert.match(brain.told[0]!, /The whole page can be pressed[\s\S]*\+.*Press anywhere/)
    assert.match(brain.said[2]!, /Any site can add/)
    assert.match(brain.said[3]!, /^Accepted/)
    assert.deepEqual(
      task.data.caught.map((x: any) => x.by),
      ['reader'],
    )
    // Everyone looked at it twice, before it landed. Nothing was looked at again afterwards.
    assert.equal(by('security').length, 0)
    assert.equal(by('reviewer').length, 2)
    assert.equal(by('design-review').length, 2)
    assert.match(by('reviewer')[0]!.prompt, /security reviewer as well/)
    assert.match(by('reviewer')[1]!.prompt, /asks where a request comes from[\s\S]*## 1: Any site/)
    assert.equal(app.store.nodes<any>(p, 'release').filter((x) => x.status === 'live').length, 1)
    assert.equal(app.store.nodes<any>(p, 'release').length, 1)
    assert.equal(app.store.nodes(p, 'task').length, 1)
    assert.match(await app.factory.repo(p).read('main', 'design/prototype.html'), /Press anywhere/)
    assert.equal(app.store.node<any>(p, 'design')!.data.approvedVersion, 2)
    for (const x of ['count.add', 'count.keep']) assert.equal(app.store.claimState(p, x), 'proven')
  } finally {
    if (p) await app.ops.stop(p).catch(() => {})
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})

/** An engineer and a design engineer in one workspace, who meet at an interface. */
class Two extends Scripted {
  plan = ''
  said: string[] = []
  told: string[] = []
  #read = Promise.withResolvers<void>()
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }),
      put = (f: string, c: string) => writeFileSync(join(r.cwd, f), c)
    if (/You interview/.test(r.system) && /product brief/.test(r.prompt)) {
      const x = await super.run(r)
      return done({ ...(x.output as object), pages: true })
    }
    if (/into a blueprint/.test(r.system)) {
      const x = await super.run(r)
      return done({
        ...(x.output as object),
        seam: { pages: ['pages.mjs'], file: 'seam.ts', between: 'export function home(count: number): string' },
      })
    }
    if (/design engineer: designer/.test(r.system)) {
      this.calls.push({ role: 'pages', prompt: r.prompt, cwd: r.cwd })
      this.plan = r.prompt
      assert.match(readFileSync(join(r.cwd, 'seam.ts'), 'utf8'), /home/)
      await this.#read.promise
      put('server.mjs', "not the designer's")
      put('pages.mjs', 'export const home = (n) => String(n)\n')
      return done({ summary: 'One large number', decisions: ['The number leads'] })
    }
    if (/most experienced engineer/.test(r.system)) return done(reads(r, this.calls))
    if (!/senior engineer/.test(r.system)) return super.run(r)
    this.calls.push({ role: 'builder', prompt: r.prompt, cwd: r.cwd })
    r.inbox!.listen((t) => this.told.push(t))
    put('server.test.mjs', "import test from 'node:test'; test('starts', () => {})\n")
    put('server.mjs', server())
    put('pages.mjs', '// half a page')
    this.said.push(await use(r, 'wait_for_pages', {}))
    put('server.mjs', server() + '// asks where a request comes from\n')
    this.#read.resolve()
    this.said.push(await use(r, 'wait_for_pages', {}))
    this.said.push(await use(r, 'hand_in', { summary: 'Counter' }))
    return done({ summary: 'Counter', concerns: [] })
  }
}
test('an engineer and a design engineer build a first version side by side, and it is read before it is finished', async () => {
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/two-')),
    brain = new Two(),
    app = await createApp(home, [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  app.engine.recover()
  let p = ''
  try {
    p = await approved(app, 'Something that counts, on my phone')
    const run = await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal(run.status, 'done', `${run.error} ${brain.said.join(' | ')}`)
    const by = (role: string) => brain.calls.filter((c) => c.role === role)
    assert.match(brain.said[0]!, /not finished yet[\s\S]*Any site can add/)
    assert.match(brain.said[1]!, /The pages are finished[\s\S]*One large number[\s\S]*The number leads/)
    assert.match(brain.said[2]!, /^Accepted/)
    assert.match(by('builder')[0]!.prompt, /home\(count: number\)[\s\S]*in your workspace already as seam\.ts[\s\S]*pages\.mjs will be put/)
    assert.match(by('pages')[0]!.prompt, /on my phone/)
    assert.match(brain.plan, /level-1 heading[\s\S]*home\(count: number\)/)
    assert.equal(by('designer').length + by('visitor').length, 0, 'nothing is drawn twice')
    assert.doesNotMatch(by('reviewer')[0]!.prompt, /half a page/)
    assert.match(by('reviewer')[1]!.prompt, /export const home/)
    assert.equal(by('reviewer').length, 2)
    assert.equal(by('design-review').length, 1)
    assert.match(by('design-review')[0]!.prompt, /No prototype was drawn/)
    assert.match(await app.factory.repo(p).read('main', 'pages.mjs'), /String\(n\)/)
    for (const x of ['count.add', 'count.keep']) assert.equal(app.store.claimState(p, x), 'proven')
  } finally {
    if (p) await app.ops.stop(p).catch(() => {})
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})

/** Two engineers under the pages, each with one half, and a limit that stops everybody at the same moment. */
class Three extends Scripted {
  said: string[] = []
  seen: string[] = []
  limited = true
  #all = Promise.withResolvers<void>()
  #here = new Set<string>()
  /** Everybody is at work when the limit comes. */
  async #meet(who: string) {
    if (!this.limited) return
    this.#here.add(who)
    if (this.#here.size === 3) {
      setTimeout(() => {
        this.limited = false
      }, 50)
      this.#all.resolve()
    }
    await this.#all.promise
    throw new CapacityError('limit reached', Date.now() + 700)
  }
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }),
      put = (f: string, c: string) => writeFileSync(join(r.cwd, f), c)
    if (/You interview/.test(r.system) && /product brief/.test(r.prompt)) {
      const x = await super.run(r)
      return done({ ...(x.output as object), pages: true })
    }
    if (/into a blueprint/.test(r.system)) {
      const x = await super.run(r)
      return done({
        ...(x.output as object),
        seam: {
          pages: ['pages.mjs'],
          file: 'seam.ts',
          between: 'export function home(count: number): string',
          second: { title: 'Counting', paths: ['count.mjs'], file: 'core.ts', between: 'export function next(n: number): number' },
        },
      })
    }
    if (/design engineer: designer/.test(r.system)) {
      await use(r, 'wait_for_plan', {}).catch(() => '')
      await this.#meet('pages')
      put('pages.mjs', 'export const home = (n) => String(n)\n')
      return done({ summary: 'One large number', decisions: [] })
    }
    if (/build one half of a new product/.test(r.system)) {
      this.calls.push({ role: 'engineer', prompt: r.prompt, cwd: r.cwd })
      this.seen.push(readFileSync(join(r.cwd, 'core.ts'), 'utf8'))
      await this.#meet('engineer')
      put('count.mjs', 'export const next = (n) => n + 1\n')
      return done({ summary: 'Counting stands', decisions: ['Whole numbers only'], open: [] })
    }
    if (/most experienced engineer/.test(r.system)) {
      this.calls.push({ role: 'reviewer', prompt: r.prompt, cwd: r.cwd })
      return done({ summary: '', touches: [], earlier: [], issues: [] })
    }
    if (!/senior engineer/.test(r.system)) return super.run(r)
    this.calls.push({ role: 'builder', prompt: r.prompt, cwd: r.cwd })
    await this.#meet('builder')
    put('server.test.mjs', "import test from 'node:test'; test('starts', () => {})\n")
    put('server.mjs', server())
    this.said.push(await use(r, 'wait_for_colleague', {}))
    assert.ok(existsSync(join(r.cwd, 'count.mjs')))
    this.said.push(await use(r, 'wait_for_pages', {}))
    this.said.push(await use(r, 'hand_in', { summary: 'Counter' }))
    return done({ summary: 'Counter', concerns: [] })
  }
}
test('two engineers build one half each, and a limit that stops everybody at once only pauses the work', async () => {
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/three-')),
    brain = new Three(),
    app = await createApp(home, [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  app.engine.recover()
  let p = ''
  const lost: unknown[] = [],
    hear = (e: unknown) => {
      lost.push(e)
    }
  process.on('unhandledRejection', hear)
  try {
    p = await approved(app, 'Something that counts, on my phone')
    const id = app.engine.runs(p)[0]!.id
    let run = await app.engine.settled(id)
    assert.equal(run.status, 'parked', String(run.error))
    assert.equal(brain.said.length, 0)
    for (const end = Date.now() + 60_000; run.status === 'parked' && Date.now() < end;) {
      await new Promise((ok) => setTimeout(ok, 300))
      app.engine.wake()
      run = await app.engine.settled(id)
    }
    assert.equal(run.status, 'done', `${run.error} ${brain.said.join(' | ')}`)
    assert.deepEqual(lost, [], 'nothing that failed went unheard')
    assert.match(brain.said[0]!, /Counting stands[\s\S]*Whole numbers only/)
    assert.match(brain.said[1]!, /The pages are finished/)
    assert.match(brain.said[2]!, /^Accepted/)
    const by = (role: string) => brain.calls.filter((c) => c.role === role)
    assert.match(
      by('builder')[0]!.prompt,
      /builds this half in your workspace at the same time: Counting \(count\.mjs\)[\s\S]*next\(n: number\)|next\(n: number\)[\s\S]*at the same time: Counting \(count\.mjs\)/,
    )
    assert.match(by('engineer')[0]!.prompt, /Your half: Counting[\s\S]*next\(n: number\)[\s\S]*home\(count: number\)/)
    assert.equal(by('engineer')[0]!.cwd, by('builder')[0]!.cwd)
    assert.match(brain.seen[0]!, /next/)
    assert.match(await app.factory.repo(p).read('main', 'count.mjs'), /n \+ 1/)
    for (const x of ['count.add', 'count.keep']) assert.equal(app.store.claimState(p, x), 'proven')
  } finally {
    process.off('unhandledRejection', hear)
    if (p) await app.ops.stop(p).catch(() => {})
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})
