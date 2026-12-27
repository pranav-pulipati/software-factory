import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { Store } from '../src/kernel/store.ts'
import { Engine, Fatal, Parked } from '../src/engine/engine.ts'

const setup = () => {
  const s = new Store(':memory:')
  const p = s.createProject('p', '').id
  return { s, p, e: new Engine(s) }
}

test('steps run once across waits, and signals resume the run', async () => {
  const { p, e } = setup()
  let calls = 0
  let got: unknown
  e.define('w', async (c) => {
    await c.step('one', () => {
      calls++
    })
    got = await c.wait('ok')
    await c.step('two', () => {
      calls += 10
    })
  })
  const id = e.start(p, 'w')
  assert.equal((await e.settled(id)).status, 'waiting')
  e.signal(id, 'ok', { yes: 1 })
  assert.equal((await e.settled(id)).status, 'done')
  assert.equal(calls, 11)
  assert.deepEqual(got, { yes: 1 })
})

test('retries are bounded, Fatal skips them, and an owner retry keeps finished steps', async () => {
  const { p, e } = setup()
  let a = 0,
    b = 0,
    good = 0,
    fixed = false
  e.define('w', async (c) => {
    await c.step('good', () => {
      good++
    })
    await c.step(
      'bad',
      () => {
        a++
        if (!fixed) throw new Error('x')
      },
      { attempts: 3, backoffMs: 1 },
    )
  })
  e.define('f', async (c) => {
    await c.step(
      'bad',
      () => {
        b++
        throw new Fatal('no')
      },
      { attempts: 5 },
    )
  })
  const id = e.start(p, 'w')
  assert.equal((await e.settled(id)).status, 'failed')
  assert.equal(a, 3)
  assert.equal((await e.settled(e.start(p, 'f'))).status, 'failed')
  assert.equal(b, 1)
  fixed = true
  e.retry(id)
  assert.equal((await e.settled(id)).status, 'done')
  assert.equal(good, 1)
})

test('parking on capacity does not use up an attempt', async () => {
  const { p, e } = setup()
  let n = 0
  const attempts: number[] = []
  e.define('w', async (c) => {
    await c.step(
      's',
      (i) => {
        attempts.push(i.attempt)
        if (n++ === 0) throw new Parked('limit', Date.now() + 30)
      },
      { attempts: 1 },
    )
  })
  const id = e.start(p, 'w')
  assert.equal((await e.settled(id)).status, 'parked')
  await new Promise((r) => setTimeout(r, 40))
  e.tick()
  assert.equal((await e.settled(id)).status, 'done')
  assert.deepEqual(attempts, [1, 1])
})

test('cancel aborts the step; pause returns it to the queue', async () => {
  const { s, p, e } = setup()
  const hang = (sig: AbortSignal) => new Promise<void>((_, no) => sig.addEventListener('abort', () => no(sig.reason)))
  let tries = 0
  e.define('w', async (c) => {
    await c.step('s', (i) => (tries++ === 0 ? hang(i.signal) : undefined))
  })
  const a = e.start(p, 'w')
  await new Promise((r) => setTimeout(r, 10))
  e.cancel(a)
  assert.equal((await e.settled(a)).status, 'cancelled')
  tries = 0
  const b = e.start(p, 'w')
  await new Promise((r) => setTimeout(r, 10))
  s.updateProject(p, { paused: true })
  e.interrupt(p)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(e.get(b)!.status, 'queued')
  assert.equal(tries, 1)
  s.updateProject(p, { paused: false })
  e.tick()
  assert.equal((await e.settled(b)).status, 'done')
})

test('a SIGKILLed process resumes without repeating finished work', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-kill-'))
  const log = join(dir, 'log')
  const run = (kill: boolean) =>
    new Promise<number | null>((done) => {
      const c = spawn(process.execPath, [join(import.meta.dirname, 'fixtures/durable.ts'), join(dir, 'db'), log, String(kill)], {
        stdio: 'inherit',
      })
      c.on('exit', (code) => done(code))
    })
  try {
    assert.equal(await run(true), null, 'the first process dies by signal')
    assert.equal(await run(false), 0)
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['first', 'second:start', 'second:start', 'second:end', 'third'])
  } finally {
    rmSync(dir, { recursive: true })
  }
})
