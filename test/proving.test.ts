import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import type { AgentRequest, AgentResult } from '../src/agents/provider.ts'
import { Dev, EXISTING, put } from './fixtures/existing.ts'
import { use } from './fixtures/scripted.ts'
import { breaksOwn } from '../src/factory/proving.ts'
import type { TaskData } from '../src/kernel/types.ts'

/** Tries the work in its own copy, spoils that copy, and finds something once. */
class Tries extends Dev {
  outside = ''
  tools: string[][] = []
  seen: string[] = []
  turns = 0
  /** Where the change lies in the copy. */ at = '.'
  own = EXISTING['index.mjs']
  handed: string[] = []
  look = async (r: AgentRequest) => {
    if (r.tools?.some((t) => t.name === 'run'))
      this.seen.push(
        await use(r, 'run', {
          command: `ls; cd ${this.at} && cat index.mjs; ls sub 2>/dev/null; rm index.mjs; ln -s ${this.outside} sub; true`,
        }),
      )
    return this.turns++
      ? { summary: 'Better', touches: [], earlier: [{ number: 1, resolved: true }], issues: [] }
      : {
          summary: '',
          touches: [],
          earlier: [],
          issues: [
            {
              title: 'Undo gives a wrong sum',
              severity: 'medium',
              detail: 'Seen',
              file: 'index.mjs',
              ...(/others depend on/.test(r.system) ? { broke: false } : {}),
              ...((r.tools ?? []).some((t) => t.name === 'run') ? { seen: true } : {}),
            },
          ],
        }
  }
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = async (q: AgentRequest) => ({ output: await this.look(q), text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 })
    if (/most experienced engineer/.test(r.system)) {
      this.tools.push((r.tools ?? []).map((t) => t.name))
      return { ...(await done(r)), stays: { end: () => {}, ask: async (prompt: string) => done({ ...r, prompt }) } }
    }
    if (!/senior engineer/.test(r.system)) return super.run(r)
    for (const note of ['first', 'second']) {
      await use(r, 'change', {
        edits: [{ file: 'index.mjs', content: `${this.own}export const shout = (s) => s.toUpperCase() + "!" // ${note}\n` }],
      })
      this.handed.push(await use(r, 'hand_in', { summary: 'Shout' }))
      if (/^Accepted/.test(this.handed.at(-1)!)) break
    }
    return { output: { summary: 'Shout', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
for (const mine of [true, false])
  test(
    `the reader of a short request about secrets tries it in a copy of its own, made anew for each look, ${mine ? "in the owner's repository" : 'in a product made here'}`,
    { timeout: 90000 },
    async () => {
      mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
      const root = mkdtempSync(join(homedir(), '.cache/factory-test/proving-')),
        own = join(root, 'own'),
        brain = new Tries()
      brain.outside = join(root, 'outside')
      if (mine) brain.at = 'now'
      // A product made here is not released with a fault that the owner's repository may have had already.
      else brain.own = brain.own.replace('toLowerCase()', 'toLowerCase().trim()')
      mkdirSync(brain.outside)
      writeFileSync(join(brain.outside, 'keep'), 'mine')
      for (const [f, c] of Object.entries({ ...EXISTING, 'index.mjs': brain.own })) put(own, f, c)
      const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own })
      git('init', '-qb', 'main')
      git('add', '-A')
      git('commit', '-qm', 'start')
      const app = await createApp(join(root, 'home'), [brain])
      app.factory.recheckAfter = 0
      app.engine.recover()
      try {
        const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
        await app.engine.settled(app.engine.runs(p)[0]!.id)
        if (!mine) app.store.updateProject(p, { settings: { ...app.store.project(p)!.settings, source: undefined } })
        const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout the password'))
        assert.equal(run.status, 'done', run.error ?? '')
        assert.deepEqual(brain.tools, [['run']], 'one reader, who can run things and change nothing that counts')
        assert.match(brain.handed[0]!, /Undo gives a wrong sum/)
        assert.match(brain.handed.at(-1)!, /^Accepted/)
        assert.match(brain.seen[0]!, /first/)
        assert.equal(/^before$/m.test(brain.seen[0]!), mine, 'what was there before lies beside it only where others depend on it')
        assert.match(brain.seen.at(-1)!, /second/, 'what it broke in its copy is whole again, and it is the corrected work')
        assert.ok(existsSync(join(brain.outside, 'keep')), 'a link it left leads nowhere')
        assert.match(await app.factory.repo(p).read('main', 'index.mjs'), /second/)
      } finally {
        await app.close()
        rmSync(root, { recursive: true, force: true })
      }
    },
  )

test('an engineer tries to break its own work, and somebody else reads it all the same', { timeout: 90000 }, async () => {
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/own-')),
    own = join(root, 'own'),
    brain = new Tries()
  brain.outside = join(root, 'outside')
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c)
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const t = (instructions: string, more: object = {}) =>
      ({ instructions, direct: true, claims: [], owns: [], ...more }) as unknown as TaskData
    assert.equal(breaksOwn(t('Can it remind me?')), true)
    for (const other of [
      undefined,
      t('A list for two', { whole: true }),
      t('A part of a plan', { direct: false }),
      t('Let people reset their password'),
      t('word '.repeat(60)),
    ])
      assert.equal(breaksOwn(other), false, other?.instructions.slice(0, 40))
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout'))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.equal(brain.tools.length, 1, 'a reader of its own')
    assert.match(brain.handed[0]!, /Undo gives a wrong sum/, 'who is heard before it lands')
    const g = app.factory.gates(p)
    assert.equal(g.find((x) => x.id === 'review')!.state, 'pass')
    assert.doesNotMatch(g.map((x) => x.detail).join(), /nobody else read/)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})
