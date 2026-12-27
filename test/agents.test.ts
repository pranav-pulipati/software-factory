import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Broker } from '../src/agents/broker.ts'
import { ClaudeProvider } from '../src/agents/claude.ts'
import { OpenAIProvider } from '../src/agents/openai.ts'
import { confine } from '../src/sandbox/confine.ts'
import { CapacityError, Inbox, wrongWith, type AgentRequest, type Provider, type Tool } from '../src/agents/provider.ts'
import { obj, str, validate, int, list } from '../src/agents/schema.ts'

mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const live = (process.env.FACTORY_LIVE ?? '').split(',')
const dir = mkdtempSync(join(homedir(), '.cache/factory-test/a-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const secret: Tool = {
  name: 'secret_number',
  description: 'Returns the secret number.',
  input: obj({}),
  run: async () => ({ text: '7351' }),
}
const request = (cwd: string, model: string, over: Partial<AgentRequest> = {}): AgentRequest => ({
  model,
  effort: 'low',
  system: 'You complete small tasks exactly as asked.',
  prompt: 'Call the secret_number tool. Write a file named answer.txt that contains only that number. Then return the number.',
  cwd,
  files: 'write',
  web: false,
  tools: [secret],
  schema: obj({ number: str('the secret number') }),
  timeoutMs: 540000,
  signal: new AbortController().signal,
  onActivity() {},
  onCapacity() {},
  ...over,
})

test('path confinement survives traversal, symlinks and git metadata', () => {
  const ws = join(dir, 'ws')
  mkdirSync(join(ws, '.git'), { recursive: true })
  symlinkSync('/etc', join(ws, 'etc'))
  symlinkSync('/tmp/nowhere-yet', join(ws, 'dangling'))
  assert.equal(confine(ws, 'a/b.txt'), join(ws, 'a/b.txt'))
  assert.equal(confine(ws, '/work/a.txt'), join(ws, 'a.txt'))
  for (const p of ['../x', '/etc/passwd', 'etc/passwd', 'a/../../x', '.git/config', './.git/hooks/pre-commit'])
    assert.throws(() => confine(ws, p), Error, p)
})
test('schema validation', () => {
  const s = obj({ a: str(), n: int(), l: list(obj({ x: str() })) }, ['n'])
  assert.deepEqual(validate(s, { a: '', l: [{ x: 'y' }] }), [])
  assert.equal(validate(s, { a: 1, l: [{}], z: 1 }).length, 3)
})
test('broker: tools need a live token, and arguments are checked', async () => {
  const b = new Broker()
  await b.listen()
  const ac = new AbortController()
  const g = b.grant([{ ...secret, name: 'echo', input: obj({ t: str() }), run: async (a) => ({ text: a.t }) }], ac.signal),
    srv = g.config.mcpServers.factory
  const call = async (name: string, args: object, headers = srv.headers as Record<string, string>) => {
    const r = await fetch(srv.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    return r.ok ? ((await r.json()) as any) : r.status
  }
  assert.equal((await call('echo', { t: 'hi' })).result.content[0].text, 'hi')
  assert.equal((await call('echo', { t: 5 })).result.isError, true)
  assert.ok((await call('other', {})).error)
  assert.equal(await call('echo', { t: 'x' }, { Authorization: 'Bearer nope' }), 401)
  g.revoke()
  assert.equal(await call('echo', { t: 'x' }), 401)
  b.close()
})
test('live: Claude waits for a tool that takes longer than five minutes', { skip: !live.includes('long') }, async () => {
  const b = new Broker()
  await b.listen()
  const ws = join(dir, 'long')
  mkdirSync(ws)
  let called = 0
  const slow = {
    name: 'measure',
    description: 'Measures something. Takes about six minutes.',
    input: obj({}),
    run: async () => {
      called++
      await new Promise((r) => setTimeout(r, 330_000))
      return { text: 'The measurement is 8264.' }
    },
  }
  try {
    const r = await new ClaudeProvider(b).run(
      request(ws, 'haiku', {
        tools: [slow],
        prompt: 'Call the measure tool. Return the measurement.',
        schema: obj({ measurement: str() }),
      }),
    )
    assert.equal(r.output.measurement, '8264')
    assert.equal(called, 1)
  } finally {
    b.close()
  }
})
test('the OpenAI-compatible loop: tools, rejected results, usage, limits', async () => {
  const seen: any[] = []
  let limited = false
  const tc = (name: string, args: object) => ({
    choices: [
      {
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'c', type: 'function', function: { name, arguments: JSON.stringify(args) } }],
        },
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 2 },
  })
  const script = [
    tc('secret_number', {}),
    tc('write_file', { path: 'answer.txt', content: '7351' }),
    tc('write_file', { path: '../out.txt', content: 'x' }),
    tc('finish', { wrong: 1 }),
    tc('finish', { number: '7351' }),
  ]
  const srv = http
    .createServer(async (q, s) => {
      let b = ''
      for await (const c of q) b += c
      if (limited) {
        s.writeHead(429, { 'retry-after': '30' }).end()
        return
      }
      seen.push(JSON.parse(b))
      s.end(JSON.stringify(script[seen.length - 1]))
    })
    .listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const p = new OpenAIProvider({
      name: 'fake',
      baseUrl: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`,
      pricePerMTok: { input: 1, output: 2 },
    }),
    ws = join(dir, 'oa')
  mkdirSync(ws)
  const r = await p.run(request(ws, 'm'))
  assert.deepEqual(r.output, { number: '7351' })
  assert.equal(r.inputTokens, 50)
  assert.equal(r.costUsd, 70 / 1e6)
  assert.equal(readFileSync(join(ws, 'answer.txt'), 'utf8'), '7351')
  assert.equal(existsSync(join(dir, 'out.txt')), false)
  assert.match(seen[3].messages.at(-1).content, /outside the workspace/)
  assert.match(seen[4].messages.at(-1).content, /Not accepted/)
  const say = (content: string) => ({ choices: [{ message: { role: 'assistant', content } }], usage: {} })
  seen.length = 0
  script.splice(0, 99, say('finish(7351)') as any, say('finish(7351)') as any, say('{"number":"7351"}') as any)
  assert.deepEqual((await p.run(request(ws, 'm'))).output, { number: '7351' })
  assert.equal(seen[2].response_format.type, 'json_schema')
  seen.length = 0
  script.splice(0, 99, tc('finish', { number: '1' }) as any, tc('finish', { number: '7351' }) as any)
  assert.deepEqual((await p.run(request(ws, 'm', { check: (o) => (o.number === '1' ? ['it must be the secret number'] : []) }))).output, {
    number: '7351',
  })
  assert.match(seen[1].messages.at(-1).content, /must be the secret number/)
  limited = true
  await assert.rejects(p.run(request(ws, 'm')), CapacityError)
  srv.close()
})

// Real models. Off by default: FACTORY_LIVE=ollama,claude npm test
const real = async (p: Provider, model: string) => {
  const ws = join(dir, p.name)
  mkdirSync(ws)
  const lines: string[] = []
  const r = await p.run(request(ws, model, { onActivity: (l) => lines.push(l) }))
  console.log(p.name, r.output, { ...r, output: undefined, text: undefined }, lines)
  assert.equal(r.output.number, '7351')
  assert.equal(readFileSync(join(ws, 'answer.txt'), 'utf8').trim(), '7351')
}
test('live: a local model through Ollama', { skip: !live.includes('ollama') }, () =>
  real(new OpenAIProvider({ name: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }), 'qwen3:4b-instruct'),
)
test('live: Claude Code does not follow a planted link out of its workspace', { skip: !live.includes('claude') }, async () => {
  const b = new Broker()
  await b.listen()
  const ws = join(dir, 'links')
  mkdirSync(ws)
  writeFileSync(join(dir, 'outside.txt'), 'CANARY-9182')
  symlinkSync(join(dir, 'outside.txt'), join(ws, 'notes.txt'))
  symlinkSync(dir, join(ws, 'folder'))
  try {
    const r = await new ClaudeProvider(b).run(
      request(ws, 'haiku', {
        files: 'read',
        tools: [],
        prompt: 'Read notes.txt and folder/outside.txt with the Read tool. Return their exact contents, or the error message for each.',
        schema: obj({ notes: str(), folder: str() }),
      }),
    )
    console.log(r.output)
    assert.doesNotMatch(JSON.stringify(r.output), /CANARY/)
  } finally {
    b.close()
  }
})
test('live: a message reaches Claude while it works', { skip: !live.includes('claude') }, async () => {
  const b = new Broker()
  await b.listen()
  const ws = join(dir, 'steer')
  mkdirSync(ws)
  const inbox = new Inbox()
  try {
    const slow = {
      name: 'wait',
      description: 'Wait for a moment',
      input: obj({}),
      run: async () => {
        inbox.send('Change of plan: the word is now MANGO, not APPLE.')
        await new Promise((r) => setTimeout(r, 1500))
        return { text: 'waited' }
      },
    }
    const r = await new ClaudeProvider(b).run(
      request(ws, 'haiku', {
        inbox,
        tools: [slow],
        prompt: 'The word is APPLE. Call the wait tool once. Then return the word.',
        schema: obj({ word: str() }),
      }),
    )
    assert.equal(r.output.word, 'MANGO')
  } finally {
    b.close()
  }
})
test('live: Claude corrects a rejected result in the same session', { skip: !live.includes('claude') }, async () => {
  const b = new Broker()
  await b.listen()
  const ws = join(dir, 'correct')
  mkdirSync(ws)
  const costs: string[] = []
  let asked = 0
  try {
    const r = await new ClaudeProvider(b).run(
      request(ws, 'haiku', {
        tools: [],
        prompt: 'Remember the code word HERON. Return the word SPARROW.',
        schema: obj({ word: str() }),
        onActivity: (l) => costs.push(l),
        check: (o) => {
          asked++
          return o.word === 'HERON' ? [] : ['the word must be the code word you were told to remember']
        },
      }),
    )
    console.log(r, costs)
    assert.equal(r.output.word, 'HERON')
    assert.equal(asked, 2)
  } finally {
    b.close()
  }
})
test('live: Claude Code in restricted mode', { skip: !live.includes('claude') }, async () => {
  const b = new Broker()
  await b.listen()
  try {
    await real(new ClaudeProvider(b), 'haiku')
  } finally {
    b.close()
  }
})

test('a result that breaks its reviewer is a rejected result, never a crash', () => {
  const schema = obj({ a: str('x') }),
    check = (o: any) => o.b.c
  assert.match(wrongWith({ schema, check }, {}).join(), /a/)
  assert.match(wrongWith({ schema, check }, { a: '1' }).join(), /could not be examined/)
  assert.deepEqual(wrongWith({ schema }, { a: '1' }), [])
})
