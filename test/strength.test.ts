import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import type { AgentRequest, AgentResult } from '../src/agents/provider.ts'
import { approved, Scripted } from './fixtures/scripted.ts'
import { isProductSource, plant, plantable } from '../src/factory/strength.ts'

test('faults are planted in product code only, once per line, and the same way every time', () => {
  const dir = mkdtempSync(join(tmpdir(), 'strength-'))
  mkdirSync(join(dir, 'src'))
  try {
    writeFileSync(
      join(dir, 'src/a.ts'),
      "import x from 'a === b'\n// if (a === b)\nconst s = 'a === b && c'\nif (a === b && c) { go() }\nreturn total\nconst d = n + 1\n",
    )
    writeFileSync(join(dir, 'tool'), '#!/usr/bin/env python3\nif not ready:\n    return None\n')
    const files = ['src/a.ts', 'tool', 'LICENSE', 'src/a.test.ts', 'tests/b.ts', 'README.md', 'vite.config.ts'],
      f = plantable(dir, files, 20)
    assert.deepEqual(files.filter(isProductSource), ['src/a.ts', 'tool'])
    assert.deepEqual(f, plantable(dir, files, 20))
    assert.deepEqual(f.map((x) => `${x.file}:${x.line}`).sort(), ['src/a.ts:4', 'src/a.ts:5', 'src/a.ts:6', 'tool:2'])
    for (const x of f) {
      plant(dir, x)
      assert.equal(readFileSync(join(dir, x.file), 'utf8').split('\n')[x.line - 1], x.after)
      assert.notEqual(x.before, x.after)
    }
  } finally {
    rmSync(dir, { recursive: true })
  }
})

/** A calculator whose first check never tries the boundary. */
class Sums extends Scripted {
  qa = 0
  asked = ''
  /** The first repair drops what the check proved before. */ weaken = false
  /** The specification says nothing about the behaviour. */ silent = false
  /** No claim promises the behaviour, and QA can or cannot write a check for it. */ uncovered = false
  able = true
  meanwhile = () => {}
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }),
      put = (f: string, c: string) => {
        mkdirSync(join(r.cwd, f, '..'), { recursive: true })
        writeFileSync(join(r.cwd, f), c)
      }
    if (/into a blueprint/.test(r.system))
      return done({
        name: 'Sum',
        summary: 'Adds',
        users: 'Anyone',
        outOfScope: [],
        stack: 'Node',
        risks: [],
        decisions: [],
        contract:
          'The command takes two whole numbers and prints their sum on one line. When the second number is 100 or more it prints "big" instead. Exit code 0. '.repeat(
            2,
          ),
        runtime: { surface: 'cli', install: '', build: '', test: 'node --check sum.mjs', start: 'node sum.mjs', health: '' },
        capabilities: [
          {
            id: 'sum',
            title: 'Sum',
            summary: '',
            claims: [{ id: 'sum.add', statement: 'It prints the sum, or big from 100 on', importance: 'must' }],
          },
        ],
        tasks: [{ id: 'all', title: 'Build it', instructions: 'Build', claims: ['sum.add'], dependsOn: [], owns: ['/'] }],
      })
    if (/You are independent QA/.test(r.system)) {
      const say = (n: number, extra: string) =>
        `export default async (t) => { const r = await t.cli('1 ${n}'); t.equal(r.stdout.trim(), '${n + 1}', 'adds'); ${extra} }`
      this.qa++
      if (this.qa > 1) this.asked += r.prompt
      // The first repair demands too much, the second still misses the fault, the third is right.
      this.meanwhile()
      const id = /^- (sum\.\S+): /m.exec(r.prompt)![1]!
      if (id !== 'sum.add') {
        put(`checks/${id}.mjs`, say(2, this.able ? "t.equal((await t.cli('1 100')).stdout.trim(), 'big', 'at 100')" : ''))
        return done({ summary: '', written: [] })
      }
      put(
        'checks/sum.add.mjs',
        (this.weaken
          ? [say(2, ''), "export default async (t) => { t.equal((await t.cli('1 100')).stdout.trim(), 'big', 'forgets the sum') }"]
          : [
              say(2, ''),
              say(2, "t.equal((await t.cli('1 99')).stdout.trim(), 'big', 'too strict')"),
              say(3, ''),
              say(2, "t.equal((await t.cli('1 100')).stdout.trim(), 'big', 'big from 100 on')"),
            ])[this.qa - 1] ?? say(2, "t.equal((await t.cli('1 100')).stdout.trim(), 'big', 'big from 100 on')"),
      )
      return done({ summary: '', written: [] })
    }
    if (/senior engineer/.test(r.system)) {
      put(
        'sum.mjs',
        "const cache = true, [a, b] = process.argv.slice(2).map(Number)\nif (b >= 100) console.log('big')\nelse console.log(a + b)\n",
      )
      return done({ summary: '', concerns: [] })
    }
    if (/small faults were planted/.test(r.prompt))
      return done({
        faults: [...r.prompt.matchAll(/^## (\d+)\. .*\n- (.*)/gm)].map((m) =>
          /cache/.test(m[2]!)
            ? {
                number: +m[1]!,
                reason: 'never read',
                noticeable: false,
                visible: false,
                claim: '',
                promise: '',
                capability: '',
                behaviour: '',
              }
            : {
                number: +m[1]!,
                reason: '',
                noticeable: true,
                visible: !this.silent,
                claim: this.uncovered ? '' : 'sum.add',
                promise: this.uncovered ? 'It prints big at exactly 100' : '',
                capability: this.uncovered ? 'sum' : '',
                behaviour: 'exactly 100 must print big',
              },
        ),
      })
    return super.run(r)
  }
}
test('a check that misses a visible fault is strengthened, and only a sound replacement is kept', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/str-')),
    brain = new Sums()
  brain.findings = 0
  const app = await createApp(home, [brain])
  app.engine.recover()
  try {
    const p = await approved(app, 'Sum'),
      first = await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal(first.status, 'done', first.error ?? '')
    const run = await app.engine.settled(app.engine.runs(p).find((r) => r.workflow === 'strength')!.id)
    assert.equal(run.status, 'done', run.error ?? '')
    // Released, it can be run from any folder and tried in the sandbox.
    assert.match(app.ops.command(p)!, /^node \/.*\/sum\.mjs$/)
    const tried = await app.ops.tryOut(p, '2 3', '')
    assert.deepEqual([tried.code, tried.output], [0, '5\n'])
    const g = app.factory.gates(p).find((x) => x.id === 'strength')!
    assert.match(
      g.detail,
      /^2 of 2 planted faults that break something specified are caught, 1 of them after the checks were strengthened\. 1 more changed nothing visible/,
    )
    assert.deepEqual(g.missed, [])
    assert.equal(brain.qa, 4)
    assert.match(brain.asked, /exactly 100 must print big/)
    assert.match(brain.asked, /fails on a product that is known to be right/)
    assert.match(brain.asked, /still passes on a product where this is broken/)
    assert.doesNotMatch(brain.asked, />=|sum\.mjs/)
    const check = app.store.node<{ source: string; hash: string }>(p, 'check:sum.add')!
    assert.match(check.data.source, /1 100/)
    assert.equal(app.store.claimState(p, 'sum.add'), 'proven')
    assert.equal(app.store.latestEvidence(p, 'claim', 'sum.add')!.data.check, check.data.hash)
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('a repair cannot weaken a check, one test runs at a time, and a claim reworded meanwhile stays unproven', async () => {
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/str-')),
    brain = new Sums()
  brain.findings = 0
  brain.weaken = true
  const app = await createApp(home, [brain])
  app.engine.recover()
  try {
    const p = await approved(app, 'Sum'),
      first = await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal(first.status, 'done', first.error ?? '')
    const id = app.engine.runs(p).find((r) => r.workflow === 'strength')!.id
    assert.equal(app.factory.testChecks(p), id)
    await app.engine.settled(id)
    assert.match(brain.asked, /no longer notices something the previous version/)
    assert.equal(brain.qa, 3)
    const check = () => app.store.node<{ source: string; statement: string }>(p, 'check:sum.add')!.data
    assert.match(check().source, /'3', 'adds'/)
    assert.match(check().source, /1 100/)
    // Back to the weak check, so that the next test repairs it again; this time the claim changes under it.
    const now = app.store.node<any>(p, 'check:sum.add')!,
      weak = "export default async (t) => { t.equal((await t.cli('1 2')).stdout.trim(), '3', 'adds') }"
    app.store.putNode(p, { ...now, data: { ...now.data, source: weak } })
    brain.meanwhile = () => {
      app.store.expireClaim(p, 'sum.add', 'The claim was reworded')
      app.store.putNode(p, { ...app.store.node<any>(p, 'sum.add')!, title: 'It prints the product' })
    }
    const again = await app.engine.settled(app.factory.testChecks(p))
    assert.equal(again.status, 'done', again.error ?? '')
    assert.equal(brain.qa, 4)
    assert.equal(check().source, weak)
    assert.equal(app.store.claimState(p, 'sum.add'), 'stale')
    const run = await app.engine.settled(app.engine.start(p, 'verify'))
    assert.notEqual(app.store.claimState(p, 'sum.add'), 'proven', run.status)
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})

/** Three models sit the exam: one checks well, one so loosely that it notices nothing, and one demands what nobody promised. */
class Candidates extends Sums {
  given = ''
  override async run(r: AgentRequest): Promise<AgentResult> {
    const body = (
      {
        good: "t.equal((await t.cli('1 2')).stdout.trim(), '3', 'adds')",
        loose: "t.assert((await t.cli('1 2')).stdout.trim(), 'prints something')",
        strict: "t.equal((await t.cli('1 2')).stdout, '3', 'adds, without a line end')",
      } as Record<string, string>
    )[r.model]
    if (!body) return super.run(r)
    this.given += r.prompt + readFileSync(join(r.cwd, 'SPECIFICATION.md'), 'utf8')
    mkdirSync(join(r.cwd, 'checks'), { recursive: true })
    for (const [, id] of r.prompt.matchAll(/^- (sum\.\S+): /gm))
      writeFileSync(join(r.cwd, `checks/${id}.mjs`), `export default async (t) => { ${body} }`)
    return { output: { summary: '', written: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0.5 }
  }
}
test('models are examined with promises of a real product, and only by trying what they wrote', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/exam-')),
    brain = new Candidates()
  brain.findings = 0
  brain.weaken = true
  const app = await createApp(home, [brain])
  app.engine.recover()
  try {
    const p = await approved(app, 'Sum two numbers for me'),
      first = await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal(first.status, 'done', first.error ?? '')
    await app.engine.settled(app.engine.runs(p).find((r) => r.workflow === 'strength')!.id)
    const before = app.store.node<any>(p, 'check:sum.add')!.data.source
    assert.throws(() => app.factory.examine(p, ['nobody:x']), /No provider named/)
    const run = await app.engine.settled(app.factory.examine(p, ['claude:good', 'claude:loose', 'claude:strict']))
    assert.equal(run.status, 'done', run.error ?? '')
    const trials = app.store.setting<any[]>('trials', [])
    assert.deepEqual(
      trials.map((t) => [t.spec, t.pass]),
      [
        ['claude:good@medium', true],
        ['claude:loose@medium', false],
        ['claude:strict@medium', false],
      ],
    )
    assert.match(trials[1].detail, /Noticed 0 of/)
    assert.match(trials[2].detail, /false alarm/)
    assert.ok(trials.every((t) => t.costUsd === 0.5))
    assert.match(brain.given, /Sum two numbers for me/)
    assert.doesNotMatch(brain.given, /process\.argv|planted|fault/i, 'nobody is told what will be tried')
    assert.equal(app.store.node<any>(p, 'check:sum.add')!.data.source, before, 'an exam changes no check')
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('faults go into the product, not into its tests, type tests or tool settings', () => {
  for (const f of [
    'typings/index.test-d.ts',
    '.prettierrc.js',
    '.github/x.js',
    'a/.eslintrc.cjs',
    'x.test.ts',
    'tests/a.py',
    'vite.config.ts',
    'index.d.ts',
  ])
    assert.equal(isProductSource(f), false, f)
  for (const f of ['lib/option.js', 'src/a.ts', 'bin/tool', 'app.py']) assert.equal(isProductSource(f), true, f)
})
test('behaviour that no claim covers becomes a proven claim, unless no sound check can be written for it', async () => {
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/str-')),
    brain = new Sums()
  brain.findings = 0
  brain.uncovered = true
  brain.able = false
  const app = await createApp(home, [brain])
  app.engine.recover()
  try {
    const p = await approved(app, 'Sum'),
      first = await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal(first.status, 'done', first.error ?? '')
    const strength = async () => {
        const r = await app.engine.settled(app.factory.testChecks(p))
        assert.equal(r.status, 'done', r.error ?? '')
        return app.factory.gates(p).find((x) => x.id === 'strength')!
      },
      claims = () => app.factory.blueprint(p)!.capabilities[0]!.claims.map((x) => x.statement)
    const without = await strength()
    assert.match(without.detail, /^1 of 2 /)
    assert.match(without.missed![0]!.what, /no claim covers it: exactly 100/)
    assert.equal(claims().length, 1)
    assert.deepEqual(
      app.store.productMap(p).capabilities[0]!.claims.map((x) => x.state),
      ['proven'],
    )
    brain.silent = true
    const open = await strength()
    assert.match(
      open.detail,
      /^1 of 1 .* 1 more a user could notice, but the specification leaves them open. 1 more changed nothing visible/,
    )
    assert.match(open.missed![0]!.what, /leaves this open/)
    brain.silent = false
    brain.able = true
    const g = await strength()
    assert.match(g.detail, /^2 of 2 .* and 1 claim added/)
    assert.deepEqual(claims(), ['It prints the sum, or big from 100 on', 'It prints big at exactly 100'])
    assert.deepEqual(
      app.store.productMap(p).capabilities[0]!.claims.map((x) => x.state),
      ['proven', 'proven'],
    )
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})
