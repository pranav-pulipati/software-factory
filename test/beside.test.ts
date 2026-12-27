import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentRequest, AgentResult } from '../src/agents/provider.ts'
import { createApp } from '../src/app.ts'
import { change, check, claim, Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'
import { use } from './fixtures/scripted.ts'

/** An engineer whose first work breaks what the owner's repository did, and a reader who only believes what it runs. */
class Pair extends Dev {
  ran: string[] = []
  said: string[] = []
  override async run(r: AgentRequest): Promise<AgentResult> {
    const done = (output: unknown) => ({ output, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 })
    if (r.tools.some((t) => t.name === 'promise')) {
      await use(r, 'promise', change([claim('shout', 'shout makes text loud')]))
      await use(r, 'write_checks', { checks: [{ claim: 'text.shout', source: check("m.shout('a')", 'A') }] })
      return done({ summary: '', written: [] })
    }
    if (/others depend on/.test(r.system)) {
      assert.ok(existsSync(join(r.cwd, 'before/index.mjs')) && existsSync(join(r.cwd, 'now/index.mjs')))
      const out = await use(r, 'run', {
        command: `for v in before now; do node --input-type=module -e "import * as m from '/work/$v/index.mjs'; console.log('$v', m.path(['a', 'b']))"; done`,
      })
      this.ran.push(out)
      const lost = out.includes('before a/b') && !out.includes('now a/b')
      const issues = lost
        ? [
            {
              title: 'path joins with something else',
              severity: 'medium',
              detail: 'before a/b, now not',
              file: 'index.mjs',
            },
          ]
        : []
      return done({ summary: 'compared', issues, earlier: [{ number: 1, resolved: !lost }], touches: [] })
    }
    if (r.tools.some((t) => t.name === 'hand_in')) {
      const own = readFileSync(join(r.cwd, 'index.mjs'), 'utf8'),
        shout = 'export const shout = (s) => s.toUpperCase()\n'
      put(r.cwd, 'index.mjs', own.replace("'/'", "'+'") + shout)
      this.said.push(await use(r, 'hand_in', { summary: 'done' }))
      put(r.cwd, 'index.mjs', own + shout)
      this.said.push(await use(r, 'hand_in', { summary: 'done' }))
      return done({ summary: 'done', concerns: [] })
    }
    return super.run(r)
  }
}

test('the reader of a change to a repository runs it beside what was there before', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/beside-')),
    src = join(home, 'mine'),
    git = (...a: string[]) => execFileSync('git', ['-C', src, '-c', 'user.name=me', '-c', 'user.email=me@localhost', ...a]),
    path = "export const path = (parts) => parts.join('/')\n"
  mkdirSync(src)
  git('init', '-q', '-b', 'main')
  for (const [f, c] of Object.entries({ ...EXISTING, 'index.mjs': EXISTING['index.mjs'] + path, 'package.json': '{"type":"module"}' }))
    put(src, f, c)
  git('add', '-A')
  git('commit', '-qm', 'mine')
  const brain = new Pair(),
    app = await createApp(join(home, 'factory'), [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: src })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const r = await app.engine.settled(app.factory.requestChange(p, `Loud text${SPELLED}`))
    assert.equal(r.status, 'done', `${r.error} ${brain.said.join('\n')} ${brain.ran.join('\n')}`)
    // Nobody had promised it and no test knew of it: only the comparison could tell.
    assert.match(brain.ran[0]!, /before a\/b\s+now a\+b/)
    assert.match(brain.said[0]!, /Not accepted[\s\S]*path joins with something else/)
    assert.match(brain.said.at(-1)!, /^Accepted/)
    assert.match(brain.ran.at(-1)!, /before a\/b\s+now a\/b/)
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})
