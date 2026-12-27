import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentRequest, AgentResult } from '../src/agents/provider.ts'
import { createApp } from '../src/app.ts'
import { correct } from '../src/factory/objections.ts'
import { change, check, claim, Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'
import { use } from './fixtures/scripted.ts'

const OLD = 'shout(text) ends with a full stop.',
  NEW = 'shout(text) ends with an exclamation mark.',
  STYLE = 'Loud text ends with an exclamation mark. The full stop of version 1 is gone.'

/** An engineer who is right, a contract that is out of date, and a judge who only sees what is shown. */
class Party extends Dev {
  judged: string[] = []
  said: string[] = []
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 })
    if (r.tools.some((t) => t.name === 'promise')) {
      await use(r, 'promise', change([claim('shout', 'shout makes text loud')]))
      await use(r, 'write_checks', { checks: [{ claim: 'text.shout', source: check("m.shout('a')", 'A.') }] })
      return done({ summary: '', written: [] })
    }
    if (/An independent check failed/.test(r.system) && r.prompt.includes('## text.shout')) {
      this.judged.push(r.prompt)
      const shown = r.prompt.includes(STYLE)
      return done({
        verdicts: [
          {
            claim: 'text.shout',
            fault: shown ? 'outdated' : 'product',
            reason: shown ? 'The style guide ended the full stop' : 'The contract wants a full stop',
            observation: 'It has to end with a full stop',
            ...(shown ? { corrections: [{ find: OLD, replace: NEW }] } : {}),
          },
        ],
      })
    }
    if (r.tools.some((t) => t.name === 'object')) {
      put(r.cwd, 'index.mjs', readFileSync(join(r.cwd, 'index.mjs'), 'utf8') + 'export const shout = (s) => s.toUpperCase() + "!"\n')
      put(r.cwd, 'docs/mine.md', STYLE)
      this.said.push(await use(r, 'hand_in', { summary: 'done' }))
      const object = (files: string[], of = 'shout makes  text loud') =>
        use(r, 'object', { claim: of, why: 'The style guide says otherwise', files })
      this.said.push(await object(['docs/mine.md', '../../etc/passwd']), await object(['docs/style.md'], 'something else'))
      this.said.push(await object(['docs/style.md:1-1', 'docs/mine.md']))
      this.said.push(await use(r, 'hand_in', { summary: 'done' }))
      return done({ summary: 'done', concerns: [] })
    }
    return super.run(r)
  }
}

test('a correction has to name text that is in the contract once', () => {
  const b = { contract: 'one two one' } as Parameters<typeof correct>[0]
  assert.deepEqual(correct(b, [{ find: 'two', replace: '2' }]), { contract: 'one 2 one', problems: [] })
  assert.equal(correct(b, [{ find: 'one', replace: '1' }]).problems.length, 1)
  assert.equal(correct(b, [{ find: 'three', replace: '3' }]).problems.length, 1)
  assert.equal(correct(b, []).problems.length, 1)
})

test("the owner's own files put an outdated contract right, and the engineer's do not", async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/obj-')),
    src = join(home, 'mine'),
    git = (...a: string[]) => execFileSync('git', ['-C', src, '-c', 'user.name=me', '-c', 'user.email=me@localhost', ...a])
  mkdirSync(src)
  git('init', '-q', '-b', 'main')
  for (const [f, c] of Object.entries({ ...EXISTING, 'package.json': '{"type":"module"}', 'docs/style.md': STYLE })) put(src, f, c)
  git('add', '-A')
  git('commit', '-qm', 'mine')
  const brain = new Party(),
    app = await createApp(join(home, 'factory'), [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  app.engine.recover()
  after(async () => {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  })
  const p = (await app.factory.importProject({ path: src })).id
  await app.engine.settled(app.engine.runs(p)[0]!.id)
  const node = app.store.node<{ contract: string }>(p, 'blueprint')!
  app.store.putNode(p, { ...node, data: { ...node.data, contract: `${node.data.contract}\n${OLD}\n` } }, 'architect')
  const r = await app.engine.settled(app.factory.requestChange(p, `Loud text${SPELLED}`))
  assert.equal(r.status, 'done', `${r.error} ${brain.said.join('\n')}`)
  const [refused, own, unknown, noted, accepted] = brain.said
  assert.match(refused!, /Not accepted.*use `object`/s)
  assert.match(own!, /Nothing to judge by.*docs\/mine\.md, \.\.\/\.\.\/etc\/passwd/)
  assert.match(unknown!, /no such claim/)
  assert.match(noted!, /^Noted\. Not there before your work, so not counted: docs\/mine\.md/)
  assert.match(accepted!, /^Accepted/)
  assert.ok(!brain.judged[0]!.includes(STYLE))
  const contract = app.store.node<{ contract: string }>(p, 'blueprint')!.data.contract
  assert.ok(contract.includes(NEW) && !contract.includes(OLD))
  assert.equal(app.store.claimState(p, 'text.shout'), 'proven')
  assert.equal(app.store.events(p, 0, 1e6).filter((e) => e.type === 'contract.corrected').length, 1)
})
