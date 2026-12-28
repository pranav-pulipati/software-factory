import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import type { AgentRequest, AgentResult } from '../src/agents/provider.ts'
import { change, check, CHECKS, claim, Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'
import { use } from './fixtures/scripted.ts'
import { execFileSync } from 'node:child_process'
import { Intent } from '../src/factory/intent.ts'
import { Store } from '../src/kernel/store.ts'
import { workView } from '../src/server/views.ts'
import type { WorkView } from '../src/kernel/types.ts'

/** Starts before the promises exist, waits for them, hands in something wrong, and corrects it in the same session. */
class Warm extends Dev {
  builders = 0
  heard = ''
  said: string[] = []
  early = false
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (!/senior engineer/.test(r.system)) return super.run(r)
    this.builders++
    this.early = !this.calls.some((c) => c.role === 'qa')
    await new Promise<void>((ok) =>
      r.inbox!.listen((t) => {
        this.heard = t
        ok()
      }),
    )
    const hand = r.tools.find((t) => t.name === 'hand_in')!,
      say = async () => {
        this.said.push((await hand.run({ summary: 'Shout' }, r.signal)).text)
      }
    put(
      r.cwd,
      'index.mjs',
      EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()') + 'export const shout = (s) => s + "!"\n',
    )
    await say()
    put(
      r.cwd,
      'index.mjs',
      EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()') + 'export const shout = (s) => s.toUpperCase() + "!"\n',
    )
    await say()
    return { output: { summary: 'Shout', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
test('a change is built at once, judged when handed in, and corrected in the same session', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/hand-')),
    own = join(root, 'own'),
    brain = new Warm()
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c.replace('toLowerCase()', 'toLowerCase().trim()'))
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.equal(brain.builders, 1, 'one session')
    assert.match(brain.heard, /shout adds an exclamation mark/)
    assert.doesNotMatch(brain.heard, /The owner of the product writes/)
    assert.match(brain.said[0]!, /Not accepted yet/)
    assert.match(brain.said[1]!, /^Accepted/)
    const t = app.store.node<any>(p, 'change-1.work')!
    assert.equal(t.status, 'done')
    assert.equal(t.data.attempts, 2)
    // Verified once: the commit that was accepted is the commit that is delivered.
    assert.equal(app.store.node<any>(p, 'change-1')!.data.commit, t.data.commit)
    assert.equal(app.store.claimState(p, 'text.shout'), 'proven')
    assert.match(git('show', `${app.store.node<any>(p, 'change-1')!.data.branch}:index.mjs`), /toUpperCase/)
    assert.equal(app.store.evidenceFor(p, 'text.shout').filter((e) => e.kind === 'claim').length, 1)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** Its QA writes one check wrongly and stays to answer for its checks; its builder forgets one of two promises at first. */
class Disputed extends Dev {
  asked: string[] = []
  ended = 0
  taken: string[] = []
  said: string[] = []
  look = () => {}
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 })
    if (r.tools.some((t) => t.name === 'promise')) {
      await use(r, 'promise', change([claim('shout', 'shout adds an exclamation mark'), claim('ask', 'ask adds a question mark')]))
      await use(r, 'write_checks', {
        setup: "export const mark = '!!'",
        checks: [
          { claim: 'text.shout', source: `import { mark } from './setup.mjs'\n${CHECKS['text.shout']!.replace("'A!'", "'A' + mark")}` },
          { claim: 'text.ask', source: check("m.ask('a')", 'a?') },
        ],
      })
      return {
        ...done({ summary: '', written: [] }),
        ...(r.stay
          ? {
              stays: {
                end: () => {
                  this.ended++
                },
                ask: async (text: string) => {
                  this.asked.push(text)
                  this.look()
                  this.taken.push(
                    await use(r, 'write_checks', {
                      checks: [{ claim: 'text.shout', source: "import { mark } from './setup.mjs'\nexport default async () => {}" }],
                    }),
                    await use(r, 'write_checks', { setup: "export const mark = '?'", checks: [] }),
                    await use(r, 'write_checks', {
                      checks: [
                        {
                          claim: 'text.shout',
                          source: `import { mark } from './setup.mjs'\n${CHECKS['text.shout']!.replace("'A!'", "'A' + mark")}`,
                        },
                      ],
                    }),
                    await use(r, 'write_checks', { setup: "export const mark = '!'", checks: [] }),
                  )
                  await use(r, 'product_at_fault', { claim: 'text.ask', observation: 'ask is missing' })
                  return done({ summary: '', written: [] })
                },
              },
            }
          : {}),
      }
    }
    if (/An independent check failed/.test(r.system) && r.prompt.includes('text.ask')) throw new Error('the author should have been asked')
    if (!/senior engineer/.test(r.system)) return super.run(r)
    const hand = r.tools.find((t) => t.name === 'hand_in')!,
      base = EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()') + 'export const shout = (s) => s.toUpperCase() + "!"\n'
    for (const more of ['', 'export const ask = (s) => s + "?"\n']) {
      put(r.cwd, 'index.mjs', base + more)
      this.said.push((await hand.run({ summary: 'Shout' }, r.signal)).text)
    }
    return done({ summary: 'Shout', concerns: [] })
  }
}
test('whoever wrote a check answers for it: a wrong one is corrected, a right one goes to the builder', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/disp-')),
    own = join(root, 'own'),
    brain = new Disputed()
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c.replace('toLowerCase()', 'toLowerCase().trim()'))
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    let live: WorkView | undefined
    brain.look = () => {
      live = workView({ ...app })
    }
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout and ask' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    // Seen while it happened: the check writer answered the builder, so it worked for the builder, under the one piece of work.
    const at = live!.products[0]!,
      team = at.runs[0]!.agents,
      builder = team.find((a) => a.role === 'builder')!
    assert.equal(at.resting, false)
    assert.equal(at.runs.length, 1)
    assert.deepEqual(
      team.filter((a) => a.status === 'running' && a.parent === builder.id).map((a) => a.role),
      ['referee'],
      'whoever answers for a check judges it',
    )
    assert.equal(builder.parent, null)
    const after = workView({ ...app }).products[0]!
    assert.equal(after.resting, true)
    assert.ok(after.runs[0]!.agents.every((a) => a.status !== 'running'))
    assert.equal(brain.asked.length, 1)
    assert.match(brain.asked[0]!, /text\.shout[\s\S]*text\.ask|text\.ask[\s\S]*text\.shout/)
    assert.equal(brain.ended, 1, 'it is dismissed at the end')
    assert.match(brain.taken[0]!, /Not acceptable/)
    assert.match(brain.taken[1]!, /Not acceptable/, 'a new setup is tried in every check that uses it')
    assert.match(brain.taken[2]!, /it stops with/)
    assert.match(brain.taken[3]!, /holds against the new version/)
    assert.match(brain.said[0]!, /ask is missing/)
    assert.doesNotMatch(brain.said[0]!, /exclamation/)
    assert.match(brain.said[1]!, /^Accepted/)
    for (const x of ['text.shout', 'text.ask']) assert.equal(app.store.claimState(p, x), 'proven')
    assert.equal(app.store.node<any>(p, 'check:text.shout')!.data.revision, 2)
    assert.match(app.store.node<any>(p, 'check:text.shout')!.data.source, /share\n[^]*mark = '!'\n/)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** Its QA writes the checks only once the work is being read, and rewords the promise first. */
class Late extends Dev {
  tasks: string[] = []
  #reading = Promise.withResolvers<void>()
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 })
    if (r.tools.some((t) => t.name === 'promise')) {
      await use(r, 'promise', change([claim('shout', 'shout makes noise')]))
      await this.#reading.promise
      await use(r, 'promise', change([claim('shout', 'shout adds an exclamation mark')]))
      await use(r, 'write_checks', { checks: [{ claim: 'text.shout', source: CHECKS['text.shout'] }] })
      return done({ summary: '', written: [] })
    }
    if (/^# What was asked for/.test(r.prompt)) {
      this.tasks.push(r.prompt)
      this.#reading.resolve()
    }
    if (!/senior engineer/.test(r.system)) return super.run(r)
    put(
      r.cwd,
      'index.mjs',
      EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()') + 'export const shout = (s) => s.toUpperCase() + "!"\n',
    )
    assert.match((await r.tools.find((t) => t.name === 'hand_in')!.run({ summary: 'Shout' }, r.signal)).text, /^Accepted/)
    return done({ summary: 'Shout', concerns: [] })
  }
}
test('work is read before its checks are written, and judged by what was promised in the end', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/hand-')),
    own = join(root, 'own'),
    brain = new Late()
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c.replace('toLowerCase()', 'toLowerCase().trim()'))
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.match(brain.tasks[0]!, /shout makes noise/)
    assert.equal(app.store.claimState(p, 'text.shout'), 'proven')
    const last = app.store.evidenceFor(p, 'text.shout', 1)[0]!
    assert.equal(last.data.statement, 'shout adds an exclamation mark')
    assert.equal(last.commit, app.store.node<any>(p, 'change-1.work')!.data.commit)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** A reader who finds something at once, and checks that take longer to say what does not hold. */
class Early extends Disputed {
  told2 = Promise.withResolvers<string>()
  gate = Promise.withResolvers<void>()
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (/most experienced engineer/.test(r.system))
      this.senior = [
        this.read.length
          ? { summary: '', touches: [], earlier: [{ number: 1, resolved: true }], issues: [] }
          : {
              summary: '',
              touches: [],
              earlier: [],
              issues: [{ title: 'A leftover', severity: 'medium', detail: 'Remove it', file: 'index.mjs' }],
            },
      ]
    if (!r.tools.some((t) => t.name === 'hand_in')) {
      const x = await super.run(r)
      if (!x.stays) return x
      const ask = x.stays.ask
      return {
        ...x,
        stays: {
          ...x.stays,
          ask: async (...a) => {
            await this.gate.promise
            return ask(...a)
          },
        },
      }
    }
    r.inbox!.listen((t) => {
      if (/now that the rest was tried/.test(t)) this.told2.resolve(t)
    })
    const hand = r.tools.find((t) => t.name === 'hand_in')!,
      base = EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()') + 'export const shout = (s) => s.toUpperCase() + "!"\n'
    put(r.cwd, 'index.mjs', base + '// leftover\n')
    this.said.push((await hand.run({ summary: 'Shout' }, r.signal)).text)
    this.gate.resolve()
    await this.told2.promise
    put(r.cwd, 'index.mjs', base + 'export const ask = (s) => s + "?"\n')
    this.said.push((await hand.run({ summary: 'Shout' }, r.signal)).text)
    return { output: { summary: 'Shout', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
test('the builder hears of the first fault at once, and of the rest while it works', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/early-')),
    own = join(root, 'own'),
    brain = new Early()
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c.replace('toLowerCase()', 'toLowerCase().trim()'))
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout and ask' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.match(brain.said[0]!, /A leftover[\s\S]*still being tried/)
    assert.doesNotMatch(brain.said[0]!, /ask is missing/)
    assert.match(await brain.told2.promise, /ask is missing/)
    assert.match(brain.said[1]!, /^Accepted/)
    assert.deepEqual(
      app.store.node<any>(p, 'change-1.work')!.data.caught.map((x: any) => x.by),
      ['reader', 'check'],
      'both stay on record',
    )
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** A maker who hands in again at once, while the slow tests of the first version are still running. */
class Hasty extends Dev {
  took = 0
  said: string[] = []
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (/most experienced engineer/.test(r.system))
      this.senior = [
        this.read.length
          ? { summary: '', touches: [], earlier: [{ number: 1, resolved: true }], issues: [] }
          : {
              summary: '',
              touches: [],
              earlier: [],
              issues: [{ title: 'A leftover', severity: 'medium', detail: 'Remove it', file: 'index.mjs' }],
            },
      ]
    if (!r.tools.some((t) => t.name === 'hand_in')) return super.run(r)
    const hand = r.tools.find((t) => t.name === 'hand_in')!,
      base = EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()') + 'export const shout = (s) => s.toUpperCase() + "!"\n'
    put(r.cwd, 'index.mjs', base + '// leftover\n')
    put(
      r.cwd,
      'index.test.mjs',
      "import t from 'node:test'; import { readFileSync } from 'node:fs'; t('slow at first', async () => { if (readFileSync('index.mjs', 'utf8').includes('leftover')) await new Promise((f) => setTimeout(f, 60000)) })\n",
    )
    this.said.push((await hand.run({ summary: 'Shout' }, r.signal)).text)
    const at = Date.now()
    put(r.cwd, 'index.mjs', base)
    this.said.push((await hand.run({ summary: 'Shout' }, r.signal)).text)
    this.took = Date.now() - at
    return { output: { summary: 'Shout', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
test('newer work does not wait until the tests of the older are over', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/hasty-')),
    own = join(root, 'own'),
    brain = new Hasty()
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c.replace('toLowerCase()', 'toLowerCase().trim()'))
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.match(brain.said[0]!, /A leftover/)
    assert.match(brain.said[1]!, /^Accepted/)
    assert.ok(brain.took < 30_000, `it took ${brain.took} ms`)
    assert.equal(app.store.claimState(p, 'text.shout'), 'proven')
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** Owns the work: writes the rule itself, and gives two settled parts away at the same time. */
class Owner extends Dev {
  models: string[] = []
  prompts: string[] = []
  most = 0
  now = 0
  answers2: string[] = []
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 })
    if (/one part of a colleague's work/.test(r.system)) {
      this.models.push(r.model)
      this.prompts.push(r.prompt)
      this.most = Math.max(this.most, ++this.now)
      for (let i = 0; i < 100 && this.most < 2; i++) await new Promise((x) => setTimeout(x, 20))
      this.now--
      const file = /Write (\w+\.md)/.exec(r.prompt)![1]!
      await use(r, 'change', { edits: [{ file, content: 'text\n' }] })
      return done({
        summary: `Wrote ${file}`,
        decisions: file === 'B.md' ? ['Plain text, as the rest is'] : [],
        open: file === 'B.md' ? ['Is this right?'] : [],
      })
    }
    if (!r.tools.some((t) => t.name === 'delegate')) return super.run(r)
    this.models.push(`owner ${r.model}`)
    await use(r, 'change', {
      edits: [
        {
          file: 'index.mjs',
          content:
            EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()') + 'export const shout = (s) => s.toUpperCase() + "!"\n',
        },
      ],
    })
    this.answers2 = await Promise.all(
      [
        ['A.md', 'settled'],
        ['B.md', 'yours'],
      ].map(([f, authority]) =>
        use(r, 'delegate', {
          part: `Write ${f}`,
          instructions: `Write ${f} as said`,
          files: ['index.mjs', '../../../factory.db', '/etc/passwd'],
          authority,
        }),
      ),
    )
    await use(r, 'hand_in', { summary: 'Shout' })
    return done({ summary: 'Shout', concerns: [] })
  }
}
test('whoever owns the work gives settled parts away, several at once, each to the model it needs', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/own-')),
    own = join(root, 'own'),
    brain = new Owner()
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c.replace('toLowerCase()', 'toLowerCase().trim()'))
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.deepEqual([...brain.models].sort(), ['haiku', 'owner opus', 'sonnet'])
    assert.equal(brain.most, 2, 'both at the same time')
    assert.match(brain.prompts[0]!, /<file path="index\.mjs">[\s\S]*shout/, 'a helper sees the files as they are now')
    assert.doesNotMatch(brain.prompts.join(''), /passwd">|factory\.db">/, 'and nothing outside the workspace')
    assert.match(brain.answers2[1]!, /Wrote B\.md[\s\S]*Decided:\n- Plain text, as the rest is[\s\S]*Open:\n- Is this right\?/)
    const all = app.store.sessions(p),
      builder = all.find((s) => s.role === 'builder')!
    assert.deepEqual(
      all.filter((s) => s.role === 'helper').map((s) => s.parent),
      [builder.id, builder.id],
      'the tree shows whose helpers they are',
    )
    assert.equal(await app.factory.repo(p).read('main', 'B.md'), 'text\n')
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** Its product is wrong in a way that only a check notices, after the check's author has gone. */
class Judged extends Dev {
  judged: AgentRequest[] = []
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (/An independent check failed/.test(r.system)) this.judged.push(r)
    return super.run(r)
  }
}
test('whoever judges a failed check never sees the code of the product', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/blind-')),
    own = join(root, 'own'),
    brain = new Judged()
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c) // slug does not trim, though it is claimed
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.ok(brain.judged.length > 0)
    for (const r of brain.judged) {
      assert.ok(existsSync(r.cwd), 'it has a place to work, even before anything was recorded')
      assert.equal(r.files, 'none')
      assert.doesNotMatch(r.prompt, /s\.toLowerCase/)
      assert.match(r.prompt, /Observed:/)
      assert.match(r.prompt, /# Contract/)
    }
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** Its QA writes a wrong check. Whoever is asked to correct it first brings it back as it was, or as wrong as before. */
class Stubborn extends Dev {
  said: string[] = []
  corrected: string[] = []
  #wrong: number
  constructor(wrong: number) {
    super()
    this.#wrong = wrong
  }
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 })
    if (r.tools.some((t) => t.name === 'promise')) {
      await use(r, 'promise', change([claim('shout', 'shout adds an exclamation mark')]))
      await use(r, 'write_checks', { checks: [{ claim: 'text.shout', source: check("m.shout('a')", 'A!!') }] })
      return done({ summary: '', written: [] })
    }
    if (/An independent check failed/.test(r.system))
      return done({
        verdicts: [{ claim: 'text.shout', fault: 'check', reason: 'It wants two marks', observation: 'One mark, as promised' }],
      })
    if (/You are independent QA/.test(r.system) && /found to be at fault/.test(r.prompt)) {
      const n = this.corrected.push(r.model)
      if (n > 1) put(r.cwd, 'checks/text.shout.mjs', n > this.#wrong ? CHECKS['text.shout']! : check("m.shout('a')", `A!${'!'.repeat(n)}`))
      return done({ summary: '', written: [] })
    }
    if (!/senior engineer/.test(r.system)) return super.run(r)
    put(
      r.cwd,
      'index.mjs',
      EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()') + 'export const shout = (s) => s.toUpperCase() + "!"\n',
    )
    for (let n = 0; n < 3 && !/^Accepted/.test(this.said.at(-1) ?? ''); n++)
      this.said.push((await r.tools.find((t) => t.name === 'hand_in')!.run({ summary: 'Shout' }, r.signal)).text)
    return done({ summary: 'Shout', concerns: [] })
  }
}
for (const [name, wrong, answers] of [
  ['a wrong check that comes back unchanged goes to a stronger model, and the work never hears of it', 1, 1],
  ['work is not blamed for a check that cannot be put right at once', 3, 2],
] as const)
  test(name, async () => {
    mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
    const root = mkdtempSync(join(homedir(), '.cache/factory-test/stub-')),
      own = join(root, 'own'),
      brain = new Stubborn(wrong)
    for (const [f, c] of Object.entries(EXISTING)) put(own, f, c.replace('toLowerCase()', 'toLowerCase().trim()'))
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
    git('init', '-qb', 'main')
    git('add', '-A')
    git('commit', '-qm', 'start')
    const app = await createApp(join(root, 'home'), [brain])
    app.factory.recheckAfter = 0
    app.engine.recover()
    try {
      const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
      await app.engine.settled(app.engine.runs(p)[0]!.id)
      const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
      assert.equal(run.status, 'done', run.error ?? '')
      assert.equal(brain.said.length, answers)
      assert.match(brain.said.at(-1)!, /^Accepted/)
      assert.notEqual(brain.corrected[0], brain.corrected[1], 'somebody else looks at it')
      if (answers > 1) {
        assert.match(brain.said[0]!, /the check is wrong, not your work[\s\S]*It wants two marks[\s\S]*leave your work as it is/)
      }
      assert.deepEqual(app.store.node<any>(p, 'change-1.work')!.data.caught ?? [], [], 'nothing was wrong with the work')
      assert.equal(app.store.claimState(p, 'text.shout'), 'proven')
    } finally {
      await app.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

/** Does what was asked, and leaves an old fault of the repository alone. */
class Narrow extends Dev {
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (!/senior engineer/.test(r.system)) return super.run(r)
    put(r.cwd, 'index.mjs', EXISTING['index.mjs'] + 'export const shout = (s) => s.toUpperCase() + "!"\n')
    assert.match((await r.tools.find((t) => t.name === 'hand_in')!.run({ summary: 'Shout' }, r.signal)).text, /^Accepted/)
    return { output: { summary: 'Shout', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
test('a fault that a repository arrived with does not make every change be reviewed twice', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/narrow-')),
    own = join(root, 'own')
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c)
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [new Narrow()])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const old = app.store.project(p)!.settings.source!.broken!
    assert.ok(old.length, 'it arrived with a fault')
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.equal(app.store.sessions(p).filter((x) => x.role === 'security').length, 0)
    assert.equal(app.store.claimState(p, old[0]!), 'refuted', 'the fault stays visible')
    assert.equal(app.store.claimState(p, 'text.shout'), 'proven')
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** Tries its work, hears what a colleague found in it, and hands in. */
class Watched extends Dev {
  said: string[] = []
  heard: string[] = []
  deaf: boolean
  late: boolean
  moves: boolean
  ignores: boolean
  handed = Promise.withResolvers<void>()
  constructor(how: {
    /** Hands in without waiting for the reader. */ deaf?: boolean
    /** The fault comes only after the first look. */ late?: boolean
    /** Goes on with something else before handing in. */ moves?: boolean
    /** Is told of the fault in time, and hands in all the same. */ ignores?: boolean
  }) {
    super()
    this.deaf = how.deaf === true
    this.late = how.late === true
    this.moves = how.moves === true
    this.ignores = how.ignores === true
  }
  override async run(r: AgentRequest): Promise<AgentResult> {
    const LEFT = '// leftover\n'
    if (/most experienced engineer/.test(r.system)) {
      // Its early look ends only once the work was handed in, however busy the computer is.
      if (this.deaf) await this.handed.promise
      const added = r.prompt.split('\n').some((l) => l === `+${LEFT.trim()}`),
        there = readFileSync(join(r.cwd!, 'now/index.mjs'), 'utf8').includes(LEFT.trim()),
        known = /Your earlier findings/.test(r.prompt)
      this.senior = [
        {
          summary: 'Read',
          touches: [],
          earlier: known ? [{ number: 1, resolved: !there }] : [],
          issues: added && !known ? [{ title: 'A leftover', severity: 'medium', detail: 'Remove it', file: 'index.mjs' }] : [],
        },
      ]
    }
    if (!/senior engineer/.test(r.system)) return super.run(r)
    const heard = Promise.withResolvers<void>()
    r.inbox!.listen((t) => {
      if (/experienced colleague/.test(t)) {
        this.heard.push(t)
        heard.resolve()
      }
    })
    const write = (more: string) =>
      use(r, 'change', {
        edits: [{ file: 'index.mjs', content: `${EXISTING['index.mjs']}export const shout = (s) => s.toUpperCase() + "!"\n${more}` }],
        run: 'node --test',
      })
    const hand = async () => {
      setTimeout(() => this.handed.resolve(), 200)
      this.said.push(await use(r, 'hand_in', { summary: 'Shout' }))
    }
    await write(this.late ? '' : LEFT)
    if (this.late) {
      for (let i = 0; i < 200 && !this.read.length; i++) await new Promise((ok) => setTimeout(ok, 20))
      await write(LEFT)
    } else if (!this.deaf) {
      await heard.promise
      await write(this.ignores ? LEFT + '// more\n' : '')
    } else if (this.moves) await write(LEFT + '// more\n')
    await hand()
    if (!/^Accepted/.test(this.said[0]!)) {
      await write('')
      await hand()
    }
    return { output: { summary: 'Shout', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
for (const [title, how, times] of [
  ['a change is read while its maker still tries it, and what is found is put right before it is handed in', {}, 1],
  ['work that is handed in before the early reading ends is held to what it finds', { deaf: true }, 2],
  ['what the early reading finds after the hand-in goes back at once, without a second look at the same', { deaf: true, moves: true }, 2],
  ['a fault that its maker was told of and left in stops the hand-in', { ignores: true }, 2],
  ['a fault that comes in after the early reading is still sent back', { late: true }, 2],
] as const)
  test(title, async () => {
    mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
    const root = mkdtempSync(join(homedir(), '.cache/factory-test/watch-')),
      own = join(root, 'own'),
      brain = new Watched(how)
    for (const [f, c] of Object.entries(EXISTING)) put(own, f, c)
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
    git('init', '-qb', 'main')
    git('add', '-A')
    git('commit', '-qm', 'start')
    const app = await createApp(join(root, 'home'), [brain])
    app.factory.recheckAfter = 0
    app.engine.recover()
    try {
      const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
      await app.engine.settled(app.engine.runs(p)[0]!.id)
      const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
      assert.equal(run.status, 'done', run.error ?? '')
      assert.equal(brain.said.length, times, brain.said.join('\n---\n'))
      assert.match(brain.said.at(-1)!, /^Accepted/)
      if (times > 1) assert.match(brain.said[0]!, /A leftover/)
      if (brain.moves) assert.equal(brain.read.length, 2, 'the early look, and the one at what lands')
      const t = app.store.node<any>(p, 'change-1.work')!
      assert.ok(
        t.data.caught.some((x: { title: string }) => x.title === 'A leftover'),
        'it is on record',
      )
      assert.doesNotMatch(git('show', `${app.store.node<any>(p, 'change-1')!.data.branch}:index.mjs`), /leftover/)
      // Only the reading of what landed counts as evidence.
      assert.deepEqual(
        app.store.evidenceFor(p, 'review').map((e) => e.commit),
        [t.data.commit],
      )
    } finally {
      await app.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

/** Its QA writes a wrong check; its engineer goes on trying the work until that check was put right. */
class Ahead extends Dev {
  said: string[] = []
  heard: string[] = []
  mended = Promise.withResolvers<void>()
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 })
    if (r.tools.some((t) => t.name === 'promise')) {
      await use(r, 'promise', change([claim('shout', 'shout adds an exclamation mark')]))
      await use(r, 'write_checks', { checks: [{ claim: 'text.shout', source: CHECKS['text.shout']!.replace("'A!'", "'A!!'") }] })
      return {
        ...done({ summary: '', written: [] }),
        ...(r.stay
          ? {
              stays: {
                end: () => {},
                ask: async () => {
                  await use(r, 'write_checks', { checks: [{ claim: 'text.shout', source: CHECKS['text.shout'] }] })
                  this.mended.resolve()
                  return done({ summary: '', written: [] })
                },
              },
            }
          : {}),
      }
    }
    if (!/senior engineer/.test(r.system)) return super.run(r)
    r.inbox!.listen((t) => {
      this.heard.push(t)
    })
    await use(r, 'change', {
      edits: [{ file: 'index.mjs', content: `${EXISTING['index.mjs']}export const shout = (s) => s.toUpperCase() + "!"\n` }],
      run: 'node --test',
    })
    await this.mended.promise
    this.said.push(await use(r, 'hand_in', { summary: 'Shout' }))
    return done({ summary: 'Shout', concerns: [] })
  }
}
test('a wrong check is put right while the work is still being tried, and never holds it up', { timeout: 60000 }, async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/ahead-')),
    own = join(root, 'own'),
    brain = new Ahead()
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c)
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.equal(brain.said.length, 1)
    assert.match(brain.said[0]!, /^Accepted/)
    assert.ok(!brain.heard.some((x) => /were tried on/.test(x)), 'the engineer never heard of it')
    const sha = app.store.node<any>(p, 'change-1.work')!.data.commit
    assert.ok(!app.store.evidenceFor(p, 'text.shout').some((e) => !e.pass && e.commit === sha), 'it held at the first try on what landed')
    assert.equal(app.store.claimState(p, 'text.shout'), 'proven')
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** QA makes its promise from what the engineer settled; the engineer settles it, or goes on without a word. */
class Settling extends Dev {
  silent: boolean
  asked = ''
  early = false
  heard = ''
  again = ''
  constructor(silent: boolean) {
    super()
    this.silent = silent
  }
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (r.tools.some((t) => t.name === 'promise')) this.asked = r.prompt
    if (!/senior engineer/.test(r.system)) return super.run(r)
    assert.match(r.prompt, /call `settle` (before you write code|in the same step)/)
    await new Promise((ok) => setTimeout(ok, 150))
    this.early = this.asked !== ''
    if (!this.silent) {
      await use(r, 'settle', { meaning: 'It ends with one exclamation mark' })
      this.again = await use(r, 'settle', { meaning: 'Something else' })
    }
    put(r.cwd, 'index.mjs', EXISTING['index.mjs'] + 'export const shout = (s) => s.toUpperCase() + "!"\n')
    assert.match(await use(r, 'hand_in', { summary: 'Shout' }), /^Accepted/)
    return { output: { summary: 'Shout', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
for (const [title, silent] of [
  ['what a short request means is settled by its engineer, and promised after that', false],
  ['an engineer who settles nothing holds nobody up', true],
] as const)
  test(title, { timeout: 60000 }, async () => {
    mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
    const root = mkdtempSync(join(homedir(), '.cache/factory-test/settle-')),
      own = join(root, 'own'),
      brain = new Settling(silent)
    for (const [f, c] of Object.entries(EXISTING)) put(own, f, c)
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
    git('init', '-qb', 'main')
    git('add', '-A')
    git('commit', '-qm', 'start')
    const app = await createApp(join(root, 'home'), [brain])
    app.factory.recheckAfter = 0
    app.engine.recover()
    try {
      const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
      await app.engine.settled(app.engine.runs(p)[0]!.id)
      const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout'))
      assert.equal(run.status, 'done', run.error ?? '')
      assert.equal(brain.early, false, 'nothing is promised before the engineer spoke')
      assert.equal(/It ends with one exclamation mark/.test(brain.asked), !silent)
      if (!silent) {
        assert.match(brain.again, /settled already/)
        assert.equal(app.store.node<any>(p, 'change-1.work')!.data.settled, 'It ends with one exclamation mark')
      }
      assert.equal(app.store.claimState(p, 'text.shout'), 'proven')
    } finally {
      await app.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

test('an engineer who is done before anybody listens leaves nobody waiting', () => {
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/over-')),
    store = new Store(join(root, 'x.db'))
  try {
    const p = store.createProject('x', 'x').id,
      t = {
        id: 'change-1.work',
        title: 'x',
        claims: [],
        dependsOn: [],
        owns: ['/'],
        attempts: 0,
        direct: true,
        instructions: 'Let it shout',
      }
    store.putNode(p, { id: t.id, kind: 'task', title: 'x', status: 'planned', data: t })
    const intent = new Intent(store)
    intent.over(p, t.id)
    return Promise.race([
      intent.settled(p, t, new AbortController().signal),
      new Promise((_, no) => setTimeout(() => no(new Error('still waiting')), 1000).unref()),
    ])
      .then((x) => assert.equal(x, ''))
      .finally(() => {
        store.close()
        rmSync(root, { recursive: true, force: true })
      })
  } catch (e) {
    rmSync(root, { recursive: true, force: true })
    throw e
  }
})
