import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { ClaudeProvider } from '../src/agents/claude.ts'
import { Broker } from '../src/agents/broker.ts'
import { AgentError, CapacityError, type AgentRequest, type Provider } from '../src/agents/provider.ts'

mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const dir = mkdtempSync(join(homedir(), '.cache/factory-test/r-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const spent = { inputTokens: 10, outputTokens: 5, costUsd: 0.5 }

test('an agent cut off by a limit or a restart goes on with its own conversation; one that failed does not', async () => {
  const asked: AgentRequest[] = [],
    ends: ((r: AgentRequest) => unknown)[] = []
  const brain: Provider = {
    name: 'claude',
    capabilities: { web: true, images: true, resumes: true },
    async run(r) {
      asked.push(r)
      await ends.shift()?.(r)
      return { output: { ok: true }, text: '', ...spent }
    },
  }
  const start = async () => {
    const app = await createApp(join(dir, 'home'), [brain])
    app.factory.recheckAfter = 0
    app.engine.define('probe', async (c) => {
      await c.step('work', (info) =>
        app.workforce.run({
          project: c.run.project,
          role: 'builder',
          info,
          cwd: dir,
          files: 'none',
          system: 's',
          prompt: 'the whole task',
          going: 'go on',
        }),
      )
    })
    app.engine.recover()
    return app
  }
  let app = await start()
  const p = app.store.createProject('P', 'x').id
  // The plan is used up for an hour. Then somebody else signs in.
  ends.push(() => {
    throw new CapacityError('limit reached', Date.now() + 3600_000, spent)
  })
  const id = app.engine.start(p, 'probe')
  assert.equal((await app.engine.settled(id)).status, 'parked')
  assert.equal(asked[0]!.conversation?.going, undefined)
  assert.equal(app.store.sessions(p)[0]!.costUsd, 0.5, 'what was used until then is known')
  // Now it is at work and the factory is stopped.
  let begun = () => {}
  const atWork = new Promise<void>((ok) => {
    begun = ok
  })
  ends.push((r) => {
    begun()
    return new Promise((_, no) => r.signal.addEventListener('abort', () => no(r.signal.reason)))
  })
  app.engine.wake()
  await atWork
  await app.close()
  assert.equal(asked[1]!.conversation?.going, 'go on')
  assert.equal(asked[1]!.conversation?.id, asked[0]!.conversation!.id)
  assert.equal(asked[1]!.conversation?.paid, 0.5, 'what was paid before is not billed again')
  // Failing at the work is another matter: whoever comes next starts afresh.
  ends.push(() => {
    throw new AgentError('it did not finish', spent)
  })
  app = await start()
  assert.equal((await app.engine.settled(id)).status, 'done')
  assert.equal(asked[2]!.conversation?.id, asked[0]!.conversation!.id, 'after a restart too')
  assert.equal(asked[3]!.conversation?.going, undefined)
  assert.notEqual(asked[3]!.conversation?.id, asked[0]!.conversation!.id)
  await app.close()
})

test(
  'a new sign-in wakes work that waited for the old plan, and late reports about the old plan are ignored',
  { timeout: 15000 },
  async () => {
    const conf = join(dir, 'conf'),
      file = join(conf, '.credentials.json'),
      before = process.env['CLAUDE_CONFIG_DIR']
    mkdirSync(conf, { recursive: true })
    writeFileSync(file, 'one')
    process.env['CLAUDE_CONFIG_DIR'] = conf
    const later = Date.now() + 3600_000,
      full = { fiveHour: 99, sevenDay: 10, resetsAt: later, at: Date.now() }
    let runs = 0,
      old: AgentRequest | undefined
    const brain: Provider = {
      name: 'claude',
      capabilities: { web: true, images: true, resumes: true },
      async run(r) {
        if (runs++ === 0) {
          old = r
          r.onCapacity(full)
          throw new CapacityError('limit reached', later, spent)
        }
        old!.onCapacity(full)
        return { output: { ok: true }, text: '', ...spent }
      },
    }
    const app = await createApp(join(dir, 'signed'), [brain], 30)
    try {
      app.engine.define('probe', async (c) => {
        await c.step('work', (info) =>
          app.workforce.run({ project: c.run.project, role: 'builder', info, cwd: dir, files: 'none', system: 's', prompt: 'p' }),
        )
      })
      const id = app.engine.start(app.store.createProject('S', 'x').id, 'probe')
      assert.equal((await app.engine.settled(id)).status, 'parked')
      assert.equal(app.workforce.capacity()?.fiveHour, 99)
      writeFileSync(file, 'two')
      const { utimesSync } = await import('node:fs')
      utimesSync(file, new Date(), new Date(Date.now() + 5000))
      while (app.engine.runs().find((r) => r.id === id)!.status !== 'done') await new Promise((ok) => setTimeout(ok, 20))
      assert.equal(runs, 2)
      assert.equal(app.workforce.capacity(), null, 'the old plan says nothing about the new one')
    } finally {
      await app.close()
      if (before === undefined) delete process.env['CLAUDE_CONFIG_DIR']
      else process.env['CLAUDE_CONFIG_DIR'] = before
    }
  },
)

test('whoever builds goes on in the conversation of whoever planned, and pays only for what is new', async () => {
  const asked: AgentRequest[] = [],
    brain: Provider = {
      name: 'claude',
      capabilities: { web: true, images: true, resumes: true },
      async run(r) {
        asked.push(r)
        return { output: { ok: true }, text: '', ...spent }
      },
    }
  const app = await createApp(join(dir, 'after'), [brain]),
    at = (x: string) => {
      const d = join(dir, x)
      mkdirSync(d, { recursive: true })
      return d
    },
    base = { files: 'none' as const, system: 's' }
  app.engine.define('probe', async (c) => {
    const p = c.run.project
    await c.step('plan', (info) =>
      app.workforce.run({ ...base, project: p, role: 'architect', info, cwd: at('one'), prompt: 'plan', keep: true }),
    )
    for (const n of [1, 2])
      await c.step(`build:${n}`, (info) =>
        app.workforce.run({
          ...base,
          project: p,
          role: 'builder',
          info,
          cwd: at('two'),
          prompt: 'everything',
          ...(n === 1 ? { after: { role: 'architect', cwd: at('one'), say: 'build it' } } : {}),
        }),
      )
  })
  const p = app.store.createProject('P', 'x').id
  assert.equal((await app.engine.settled(app.engine.start(p, 'probe'))).status, 'done')
  const [plan, build, later] = asked.map((x) => x.conversation)
  assert.equal(plan!.keep, true)
  assert.deepEqual(build, { id: plan!.id, going: 'build it', paid: 0.5, from: join(dir, 'one') })
  assert.equal(asked[1]!.prompt, 'everything', 'for somebody new, should the conversation be gone')
  assert.equal(later, undefined)
  await app.close()
})

test('what an agent writes is told while it writes it, and a model that has gone silent is asked again', { timeout: 20000 }, async () => {
  const bin = join(dir, 'bin'),
    ws = join(dir, 'silent'),
    path = process.env.PATH
  mkdirSync(bin)
  mkdirSync(ws)
  // It stands in for Claude Code: it writes a file in pieces, uses a tool for longer than anybody would wait for a word, and then says nothing any more.
  writeFileSync(
    join(bin, 'claude'),
    `#!${process.execPath}
const say = (x) => console.log(JSON.stringify(x)), piece = (partial_json) => say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json } } })
const block = (name) => say({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', name } } })
say({ type: 'stream_event', event: { type: 'message_start', message: { model: 'claude-opus-5-6', usage: { input_tokens: 1000, cache_creation_input_tokens: 10000, cache_read_input_tokens: 100000, output_tokens: 1 } } } }); say({ type: 'stream_event', event: { type: 'message_delta', usage: { output_tokens: 1000 } } })
block('Read'); piece('{"file_path":"read-only.ts"}'); block('mcp__factory__change'); for (const x of ['{"edits":[{"fi', 'le":"src/mon', 'ey.ts","content":"a"},{"file":"src/split.ts","content":"b"},', '{"file":"src/split.ts"']) piece(x)
for (const [id, file_path, no] of [['w1', 'kept.ts'], ['w2', 'refused.ts', true]]) { say({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Write', input: { file_path } }] } }); say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: no, content: no ? 'It is a sensitive file' : 'ok' }] } }) }
say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w3', name: 'Write', input: { file_path: 'unanswered.ts' } }] } }); say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'mcp__factory__change', input: {} }] } })
setTimeout(() => say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' }, { type: 'tool_result', tool_use_id: 'w3', is_error: true }] } }), 1500); setInterval(() => {}, 1000)
`,
    { mode: 0o755 },
  )
  const broker = new Broker()
  await broker.listen()
  process.env.PATH = `${bin}:${path}`
  const told: string[] = [],
    began = Date.now()
  try {
    await assert.rejects(
      new ClaudeProvider(broker, 600).run({
        model: 'haiku',
        effort: 'low',
        system: 's',
        prompt: 'p',
        cwd: ws,
        files: 'write',
        web: false,
        timeoutMs: 15000,
        signal: new AbortController().signal,
        onActivity: (t) => {
          told.push(t)
        },
        onCapacity() {},
        tools: [],
      }),
      (e) => {
        assert.ok(e instanceof CapacityError && /stopped answering/.test(e.message))
        assert.deepEqual(
          [e.usage.inputTokens, e.usage.outputTokens, e.usage.costUsd.toFixed(4)],
          [111000, 1000, '0.0940'],
          'what it used counts, though no account came',
        )
        return true
      },
    )
  } finally {
    process.env.PATH = path
    broker.close()
  }
  assert.deepEqual(
    told.filter((t) => t.startsWith('Writing')),
    ['Writing src/money.ts', 'Writing src/split.ts'],
  )
  assert.deepEqual(
    told.filter((t) => /^(Wrote|Could not write)/.test(t)),
    ['Wrote kept.ts', 'Could not write refused.ts: It is a sensitive file', 'Could not write unanswered.ts'],
    'only what was written is said to be',
  )
  assert.ok(Date.now() - began > 2000, 'a tool at work is waited for')
})
test('work waits for the connection and goes on in the same conversation, instead of being given up', { timeout: 20000 }, async () => {
  const bin = join(dir, 'offline-bin'),
    ws = join(dir, 'offline'),
    path = process.env.PATH
  mkdirSync(bin)
  mkdirSync(ws)
  // What Claude Code says when the network is gone.
  writeFileSync(
    join(bin, 'claude'),
    `#!${process.execPath}
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: "API Error: Can't reach the API server \u2014 check your internet or DNS (EAI_AGAIN)", total_cost_usd: 0.25, usage: { input_tokens: 1, output_tokens: 1 } })); process.exit(1)
`,
    { mode: 0o755 },
  )
  const broker = new Broker()
  await broker.listen()
  process.env.PATH = `${bin}:${path}`
  const claude = new ClaudeProvider(broker, 600),
    asked: AgentRequest[] = []
  let tries = 0
  const brain: Provider = {
    name: 'claude',
    capabilities: { web: true, images: true, resumes: true },
    async run(r) {
      asked.push(r)
      if (tries++) return { output: { ok: true }, text: '', ...spent }
      return claude.run(r)
    },
  }
  const app = await createApp(join(dir, 'offline-home'), [brain])
  try {
    app.engine.define('probe', async (c) => {
      await c.step('work', (info) =>
        app.workforce.run({
          project: c.run.project,
          role: 'builder',
          info,
          cwd: ws,
          files: 'none',
          system: 's',
          prompt: 'p',
          going: 'go on',
        }),
      )
    })
    const p = app.store.createProject('O', 'x').id,
      id = app.engine.start(p, 'probe')
    const run = await app.engine.settled(id)
    assert.equal(run.status, 'parked')
    assert.match(run.error ?? '', /^No connection/)
    assert.ok((app.store.get('SELECT wake_at w FROM runs WHERE id=?', id)?.w as number) - Date.now() < 16_000, 'it looks again soon')
    assert.equal(app.store.get("SELECT count(*) n FROM events WHERE type='step.failed'")!.n, 0)
    assert.equal(app.store.sessions(p)[0]!.costUsd, 0.25, 'what was used before counts')
    app.engine.wake()
    while (app.engine.runs().find((r) => r.id === id)!.status !== 'done') await new Promise((ok) => setTimeout(ok, 20))
    assert.equal(asked.length, 2)
    assert.deepEqual([asked[1]!.conversation?.id, asked[1]!.conversation?.going], [asked[0]!.conversation?.id, 'go on'])
  } finally {
    process.env.PATH = path
    await app.close()
    broker.close()
  }
})
test(
  'live: Claude goes on after it was cut off',
  { skip: !(process.env.FACTORY_LIVE ?? '').split(',').includes('claude'), timeout: 120000 },
  async () => {
    const broker = new Broker()
    await broker.listen()
    const c = new ClaudeProvider(broker),
      id = crypto.randomUUID(),
      stop = new AbortController(),
      ws = join(dir, 'ws')
    mkdirSync(ws)
    const base: AgentRequest = {
      model: 'haiku',
      effort: 'low',
      system: 'You do what you are asked, briefly.',
      prompt: 'Remember the word marzipan. Then call the wait tool.',
      cwd: ws,
      files: 'read',
      web: false,
      timeoutMs: 60000,
      signal: stop.signal,
      onActivity() {},
      onCapacity() {},
      conversation: { id },
      tools: [
        {
          name: 'wait',
          description: 'Waits for a long time.',
          input: { type: 'object', properties: {}, required: [], additionalProperties: false } as any,
          run: async () => {
            stop.abort(new Error('restart'))
            return { text: '' }
          },
        },
      ],
    }
    await assert.rejects(c.run(base), /restart/)
    const r = await c.run({
      ...base,
      tools: [],
      signal: new AbortController().signal,
      conversation: { id, going: 'You were interrupted. Which word was it? Answer with that word only.' },
    })
    assert.match(r.text, /marzipan/i)
    broker.close()
  },
)
test(
  'live: Claude goes on in another folder, with other tools, where somebody else stopped',
  { skip: !(process.env.FACTORY_LIVE ?? '').split(',').includes('claude'), timeout: 120000 },
  async () => {
    const broker = new Broker()
    await broker.listen()
    const c = new ClaudeProvider(broker),
      id = crypto.randomUUID(),
      one = join(dir, 'one-live'),
      two = join(dir, 'two-live')
    mkdirSync(one)
    mkdirSync(two)
    let told = ''
    const base = {
      model: 'haiku',
      effort: 'low' as const,
      files: 'read' as const,
      web: false,
      timeoutMs: 60000,
      signal: new AbortController().signal,
      onActivity() {},
      onCapacity() {},
    }
    const answer = (name: string) =>
      ({ type: 'object', properties: { [name]: { type: 'string' } }, required: [name], additionalProperties: false }) as any
    const first = await c.run({
      ...base,
      system: 'You make plans.',
      prompt: 'Plan a dessert with one unusual main ingredient of your choice.',
      cwd: one,
      files: 'none',
      tools: [],
      schema: answer('ingredient'),
      conversation: { id, keep: true },
    })
    const next = await c.run({
      ...base,
      system: 'You carry plans out.',
      prompt: 'You know nothing.',
      cwd: two,
      schema: answer('done'),
      conversation: { id, going: 'Now call the cook tool with the ingredient you planned.', paid: first.costUsd, from: one },
      tools: [
        {
          name: 'cook',
          description: 'Cooks.',
          input: answer('ingredient'),
          run: async (a: any) => {
            told = a.ingredient
            return { text: 'It is ready.' }
          },
        },
      ],
    })
    assert.equal(told.toLowerCase(), first.output.ingredient.toLowerCase())
    assert.ok(next.costUsd > 0 && next.costUsd < 0.1, String(next.costUsd))
    broker.close()
  },
)
test('an agent whose work is sent back thinks harder in the same session, and what came of it is counted once', async () => {
  const levels: string[] = [],
    asked: AgentRequest[] = []
  let act: (r: AgentRequest) => unknown = () => {}
  const brain: Provider = {
    name: 'claude',
    capabilities: { web: true, images: true },
    async run(r) {
      asked.push(r)
      r.inbox!.level = (x) => {
        levels.push(x)
        return true
      }
      await act(r)
      return { output: { ok: true }, text: '', ...spent }
    },
  }
  const app = await createApp(join(dir, 'raise'), [brain]),
    p = app.store.createProject('R', 'x').id
  let facts = {}
  app.engine.define('probe', async (c) => {
    await c.step('work', (info) =>
      app.workforce.run({ project: p, role: 'builder', info, facts, cwd: dir, files: 'none', system: 's', prompt: 'x' }),
    )
  })
  try {
    const go = async (f: object, how: typeof act) => {
      facts = f
      act = how
      levels.length = 0
      assert.equal((await app.engine.settled(app.engine.start(p, 'probe'))).status, 'done')
      return [asked.at(-1)!.effort, ...levels]
    }
    assert.deepEqual(
      await go({ words: 60 }, (r) => {
        r.inbox!.verdict = false
        r.inbox!.learn('refused')
        r.inbox!.learn('refused')
        r.inbox!.learn('refused')
      }),
      ['low', 'medium', 'high'],
    )
    assert.deepEqual(
      await go({ words: 60 }, (r) => {
        r.inbox!.learn({ promises: 1 })
        r.inbox!.learn({ careful: true })
        r.inbox!.learn({ careful: false })
        r.inbox!.verdict = true
      }),
      ['low', 'medium'],
      'what turns out to be delicate gets more, never less',
    )
    assert.deepEqual(
      app.workforce.outcomes().map((x) => [x.weight, x.spec, x.held]),
      [
        ['light', 'claude:opus@low', false],
        ['light', 'claude:opus@low', true],
      ],
    )
    assert.match(String(app.store.events(p, 0, 500).find((e) => e.type === 'agent.started')!.data['why']), /Light work/)
    assert.equal(app.store.events(p, 0, 500).filter((e) => e.type === 'agent.raised').length, 3)
    app.store.setSetting('models', { builder: 'claude:opus@low' })
    assert.deepEqual(await go({ whole: true }, (r) => r.inbox!.learn('refused')), ['low'], 'the owner decided it')
  } finally {
    await app.close()
  }
})
