import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { expected } from '../src/server/ready.ts'
import { changeReport } from '../src/server/report.ts'
import { Scripted } from './fixtures/scripted.ts'

test('a stopped change says why, a delivered one when it arrived, and past work says what the next will take', async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/ready-')),
    app = await createApp(join(root, 'home'), [new Scripted()]),
    s = app.store
  try {
    const p = s.createProject('Thing', 'A thing', { autonomy: 'autonomous', research: false }).id
    const change = (n: number, status: string, run: string, error: string | null) => {
      s.putNode(p, { id: `change-${n}`, kind: 'change', title: `Change ${n}`, status: 'in-progress', data: { request: 'x' } })
      s.setStatus(p, `change-${n}`, status)
      s.run(
        'INSERT INTO runs(id,project,workflow,status,input,error,created,updated) VALUES(?,?,?,?,?,?,?,?)',
        `r${n}`,
        p,
        'change',
        run,
        JSON.stringify({ change: `change-${n}` }),
        error,
        n,
        n,
      )
      s.run(
        "INSERT INTO sessions(id,project,run,role,model,status,started,ended,cost) VALUES(?,?,?,'builder','m','done',?,?,?)",
        `s${n}`,
        p,
        `r${n}`,
        0,
        n * 60_000,
        n,
      )
    }
    change(1, 'in-progress', 'failed', '"X" was rejected 2 times. Last reason:\nClaim: It saves.\nObserved: nothing')
    const stopped = (await changeReport(app, p, 'change-1'))!.stopped!
    assert.equal(stopped.run, 'r1')
    assert.ok(stopped.why)
    change(2, 'in-progress', 'cancelled', null)
    assert.equal((await changeReport(app, p, 'change-2'))!.stopped!.why, 'You stopped it.')

    change(3, 'delivered', 'done', null)
    const at = (await changeReport(app, p, 'change-3'))!
    assert.equal(at.stopped, null)
    assert.equal(at.unreleased, false, 'there is no version it could be missing from')
    await new Promise((f) => setTimeout(f, 5))
    s.setStatus(p, 'change-3', 'delivered', { seen: true })
    assert.equal((await changeReport(app, p, 'change-3'))!.delivered, at.delivered, 'a later note does not move the date')

    change(4, 'delivered', 'done', null)
    assert.equal(expected(app).change, null, 'two are too few to say anything, and stopped work does not count')
    change(5, 'delivered', 'done', null)
    assert.deepEqual(expected(app), { first: null, change: { of: 3, costUsd: [4, 5], seconds: [240, 300] } })
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})
