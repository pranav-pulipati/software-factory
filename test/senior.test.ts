import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createApp } from '../src/app.ts'
import type { AgentRequest, AgentResult } from '../src/agents/provider.ts'
import { Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'
import { use } from './fixtures/scripted.ts'

/** Its first work keeps every promise and still has something in it that a careful reader would stop. */
class Careless extends Dev {
  said: string[] = []
  readers = 0
  dismissed = 0
  long = (_: string) => ''
  between = () => {}
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (/most experienced engineer/.test(r.system)) {
      this.readers++
      const first = await super.run(r)
      return {
        ...first,
        stays: {
          end: () => {
            this.dismissed++
          },
          ask: async (prompt: string) => super.run({ ...r, prompt }),
        },
      }
    }
    if (!/senior engineer/.test(r.system)) return super.run(r)
    for (const [note, twice] of [
      ['LEFTOVER', 'TWICE'],
      ['tidy', 'TWICE'],
    ]) {
      await use(r, 'change', {
        edits: [
          {
            file: 'index.mjs',
            content: `${EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()')}export const shout = (s) => s.toUpperCase() + "!" // ${note}\n`,
          },
          { file: 'other.mjs', content: `// ${twice}\n` },
          { file: 'long.mjs', content: this.long('two') },
        ],
      })
      this.said.push(await use(r, 'hand_in', { summary: 'Shout' }))
      if (/^Accepted/.test(this.said.at(-1)!)) break
      this.between()
    }
    return { output: { summary: 'Shout', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
test('work that keeps every promise is still read, and what a reader finds is put right before it lands', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/senior-')),
    own = join(root, 'own'),
    brain = new Careless()
  // One function that fills its file: a line changed in it does not bring all of it along.
  const long = (note: string) =>
    `export const long = () => {\n${Array.from({ length: 400 }, (_, n) => `  // line ${n} of a very long function`).join('\n')}\n  return 1 // ${note}\n}\n`
  brain.long = long
  put(own, 'long.mjs', long('one'))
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
    const issue = (title: string, severity: string) => ({ title, severity, detail: 'Remove it', file: 'index.mjs' })
    brain.senior = [
      {
        summary: '',
        touches: [],
        earlier: [],
        issues: [issue('A leftover', 'medium'), issue('The same twice', 'medium'), issue('A matter of taste', 'low')],
      },
      {
        summary: 'Better',
        touches: [],
        earlier: [
          { number: 1, resolved: true },
          { number: 2, resolved: false },
        ],
        issues: [],
      },
    ]
    // A referee decides while the work goes back. A reader who is not told of it asks for the opposite until the work is given up.
    brain.between = () => {
      const run = app.engine.runs(p).find((x) => x.status === 'running')!.id
      for (const [of, fault, reason] of [
        [run, 'product', 'The mark has to stay'],
        [run, 'check', 'The check read it wrongly'],
        ['another', 'product', 'Of another change'],
      ])
        app.store.emit(p, 'referee.verdict', { claim: `c-${fault}`, fault, reason }, 'referee', of!)
    }
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.match(brain.said[0]!, /Not accepted yet[\s\S]*A leftover[\s\S]*The same twice/)
    assert.doesNotMatch(brain.said[0]!, /taste/)
    assert.match(brain.said[1]!, /^Accepted/, 'a lesser finding goes back once')
    assert.match(brain.read[0]!, /Let it shout/)
    assert.match(brain.read[0]!, /# The change/)
    assert.match(brain.read[0]!, /shout adds an exclamation mark/)
    assert.match(brain.read[0]!, /Changed files as they are now[\s\S]*<file path="index\.mjs">/, 'what it would open anyway comes along')
    assert.doesNotMatch(brain.read[1]!, /as they are now/)
    assert.doesNotMatch(brain.read.join('\n'), /builder says|\nShout\n/, 'a reader is never told what the builder says about its own work')
    assert.doesNotMatch(brain.read[0]!, /# Decided already/)
    assert.match(brain.read[1]!, /# Decided already[\s\S]*- The mark has to stay/)
    assert.doesNotMatch(brain.read[1]!, /read it wrongly|another change/)
    brain.between = () => {}
    assert.match(brain.read[0]!, /return 1 \/\/ two/)
    assert.doesNotMatch(brain.read[0]!, /line 200 of/, 'a long function is not shown whole for one line')
    assert.equal(brain.readers, 1, 'the reader waited for the correction')
    assert.equal(brain.dismissed, 1)
    assert.doesNotMatch(brain.read[1]!, /# What was asked for/)
    assert.deepEqual(
      app.store.node<any>(p, 'change-1.work')!.data.caught.map((x: any) => [x.by, x.title]),
      [
        ['reader', 'A leftover'],
        ['reader', 'The same twice'],
      ],
      'what was put right stays on record',
    )
    assert.match(brain.read[1]!, /What changed since you last looked/)
    assert.match(brain.read[1]!, /\+.*tidy/)
    assert.doesNotMatch(brain.read[1]!, /TWICE/, 'what did not change is not read again')
    assert.match(brain.read[1]!, /## 1: A leftover/)
    assert.deepEqual(
      app.store
        .nodes<any>(p, 'issue')
        .filter((x) => x.data.source === 'review')
        .map((x) => [x.title, x.status]),
      [['The same twice', 'open']],
      'what stays is on record',
    )
    assert.equal(app.factory.gates(p).find((g) => g.id === 'review')?.state, 'pass')
    // Whoever works on that file next settles whether it is gone. It is asked about, and does not hold up the new work.
    const at = brain.read.length
    brain.senior = [{ summary: '', touches: [], earlier: [{ number: 1, resolved: true }], issues: [] }]
    const next = await app.engine.settled(app.factory.requestChange(p, 'Let it shout louder' + SPELLED))
    assert.equal(next.status, 'done', next.error ?? '')
    assert.match(brain.read[at]!, /# Your earlier findings[\s\S]*## 1: The same twice/)
    assert.equal(
      app.store.nodes(p, 'issue').find((x) => x.title === 'The same twice')?.status,
      'fixed',
      'an old finding is closed once it is gone',
    )
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})
