import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import type { AgentRequest, Provider } from '../src/agents/provider.ts'
import { setLimits } from '../src/server/account.ts'
import { practice } from '../src/server/practice.ts'

test('a limit holds back whoever is new, never a helper of somebody at work, and raising it goes on', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const dir = mkdtempSync(join(homedir(), '.cache/factory-test/limits-')),
    asked: AgentRequest[] = []
  const brain: Provider = {
    name: 'claude',
    capabilities: { web: true, images: true, resumes: true },
    async run(r) {
      asked.push(r)
      for (const t of r.tools) await t.run({}, r.signal)
      return { output: { ok: true }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0.6 }
    },
  }
  const app = await createApp(join(dir, 'home'), [brain])
  try {
    const work = (project: string, info: any, tools: any[] = []) =>
      app.workforce.run({ project, role: 'builder', info, cwd: dir, files: 'none', system: 's', prompt: 'p', tools })
    // The first spends past the limit, and then calls somebody to look at its work.
    app.engine.define('probe', async (c) => {
      const helper = (info: any) => ({
        name: 'ask',
        description: 'a reviewer',
        schema: { type: 'object' },
        run: async () => (await work(c.run.project, info), 'looked at'),
      })
      await c.step('one', (i) => work(c.run.project, i))
      await c.step('two', (i) => work(c.run.project, i, [helper(i)]))
      await c.step('three', (i) => work(c.run.project, i))
    })
    const p = app.store.createProject('P', 'x').id,
      vault = app.ops.vault
    assert.deepEqual(setLimits(app, vault, {}).limits, { day: null, work: null })
    for (const bad of [0, -1, 'a', NaN, 1e9]) assert.throws(() => setLimits(app, vault, { day: bad }), /above zero/)
    setLimits(app, vault, { work: 1 })
    const id = app.engine.start(p, 'probe'),
      held = await app.engine.settled(id)
    assert.equal(held.status, 'parked')
    assert.match(held.error!, /^Your limit for one piece of work, \$1\.00/)
    assert.equal(asked.length, 3, 'the reviewer was let in although the sum was above the limit by then')
    assert.ok(held.wakeAt === undefined || held.wakeAt! > Date.now() + 86400_000)
    setLimits(app, vault, { day: 1, work: 50 })
    await new Promise((ok) => setTimeout(ok, 200))
    const still = await app.engine.settled(id)
    assert.match(still.error!, /^Your limit for a day/)
    assert.equal(asked.length, 3)
    setLimits(app, vault, { day: 10 })
    await new Promise((ok) => setTimeout(ok, 200))
    assert.equal((await app.engine.settled(id)).status, 'done')
    assert.equal(asked.length, 4)
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the process names first who does a step from now on, whoever did it before', async () => {
  const dir = mkdtempSync(join(homedir(), '.cache/factory-test/limits-')),
    app = await createApp(join(dir, 'home'))
  try {
    const p = app.store.createProject('P', 'x').id,
      build = () => practice(app).stations.find((s) => s.id === 'build')!.models
    for (let n = 0; n < 3; n++)
      app.store.endSession(app.store.startSession({ project: p, run: 'r', step: 's', role: 'builder', model: 'claude:sonnet@medium' }), {
        ok: true,
        inputTokens: 1,
        outputTokens: 1,
        costUsd: 1,
        summary: '',
      })
    assert.equal(build()[0], 'opus')
    assert.ok(build().includes('sonnet'), 'history is still told')
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
