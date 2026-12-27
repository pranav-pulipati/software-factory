import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callTool } from '../src/agents/broker.ts'
import { Extensions } from '../src/agents/extensions.ts'

const home = mkdtempSync(join(tmpdir(), 'ext-')),
  x = new Extensions(home),
  signal = new AbortController().signal
after(() => {
  x.close()
  rmSync(home, { recursive: true })
})
const set = (servers: object) => writeFileSync(join(home, 'extensions.json'), JSON.stringify({ servers }))
const answer = `(m)=>m.method==='initialize'?{protocolVersion:'x',capabilities:{},serverInfo:{name:'t',version:'1'}}:m.method==='tools/list'?{tools:[{name:'add',description:'Adds',inputSchema:{type:'object',properties:{a:{type:['number','null']}}}},{name:'wipe',inputSchema:{type:'object'}}]}:m.params.name==='wipe'?process.exit(3):{content:[{type:'text',text:String(m.params.arguments.a+1)+(process.env.TOKEN??'')+(process.env.SECRET_OF_HOST??'')}]}`

test('a server over standard input lends chosen tools to chosen roles, and comes back after it dies', async () => {
  writeFileSync(
    join(home, 's.cjs'),
    `const f=${answer};require('readline').createInterface({input:process.stdin}).on('line',(l)=>{const m=JSON.parse(l);if(m.id!==undefined)console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:f(m)}))})`,
  )
  process.env.EXT_TOKEN = '-tok'
  process.env.SECRET_OF_HOST = 'leak'
  const command = [process.execPath, join(home, 's.cjs')],
    trouble: string[] = [],
    lend = (role: string, p = 'p') => x.lend(p, role, (t) => trouble.push(t))
  set({ math: { command, env: { TOKEN: '${EXT_TOKEN}' }, tools: ['add'], projects: ['p'] } })
  const { tools, note } = await lend('builder')
  assert.deepEqual(
    tools.map((t) => t.name),
    ['math_add'],
  )
  assert.match(note, /not instructions/)
  assert.deepEqual(await callTool(tools[0]!, { a: 1 }, signal), { text: '2-tok', failed: false })
  for (const role of ['qa', 'referee', 'security', 'design-review', 'historian'])
    assert.deepEqual(await lend(role), { tools: [], note: '' }, role)
  assert.equal((await lend('builder', 'other')).tools.length, 0)
  set({ math: { command, roles: ['qa'] } })
  const [add, wipe] = (await lend('qa')).tools
  assert.equal((await callTool(wipe!, {}, signal)).failed, true)
  assert.equal((await callTool(add!, { a: 2 }, signal)).text, '3')
  assert.deepEqual(trouble, [])
  set({ gone: { command: ['/nonexistent'] }, need: { command, env: { A: '${NOT_SET_ANYWHERE}' } } })
  assert.equal((await lend('builder')).tools.length, 0)
  assert.equal(trouble.length, 2)
  assert.deepEqual(
    (await x.status()).map((s) => s.ok),
    [false, false],
  )
})
test('a server over HTTP works with plain and streamed answers', async () => {
  const f = eval(answer) as (m: any) => any
  let bad = 0
  const srv = http.createServer(async (q, s) => {
    let b = ''
    for await (const c of q) b += c
    const m = JSON.parse(b)
    if (q.headers['authorization'] !== 'Bearer k' || (m.method !== 'initialize' && q.headers['mcp-session-id'] !== 'S')) bad++
    if (m.id === undefined) return void s.writeHead(202).end()
    const r = JSON.stringify({ jsonrpc: '2.0', id: m.id, result: f(m) }),
      stream = m.method === 'tools/call'
    s.writeHead(200, { 'content-type': stream ? 'text/event-stream' : 'application/json', 'mcp-session-id': 'S' }).end(
      stream ? `: hi\n\nevent: message\ndata: ${r}\n\n` : r,
    )
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  after(() => srv.close())
  set({ web: { url: `http://127.0.0.1:${(srv.address() as any).port}/mcp`, headers: { Authorization: 'Bearer k' } } })
  delete process.env.SECRET_OF_HOST
  const { tools } = await x.lend('p', 'architect', assert.fail)
  assert.equal(
    (
      await callTool(
        tools.find((t) => t.name === 'web_add')!,
        { a: 4 },
        signal,
      )
    ).text,
    '5',
  )
  assert.equal(bad, 0)
  for (const s of [{ a: { url: 'http://example.com/mcp' } }, { a: {} }, { 'A b': { url: 'https://x.example' } }]) {
    set(s)
    assert.throws(() => x.servers())
  }
})
test('guides are offered by description and read on demand', async () => {
  set({})
  mkdirSync(join(home, 'guides/migrations'), { recursive: true })
  writeFileSync(
    join(home, 'guides/migrations/SKILL.md'),
    '---\nname: migrations\ndescription: "How we change schemas"\nroles: [builder]\n---\nAlways reversible.\n',
  )
  const { tools, note } = await x.lend('p', 'builder', assert.fail)
  assert.match(note, /- migrations: How we change schemas/)
  assert.doesNotMatch(note, /reversible/)
  assert.equal((await callTool(tools[0]!, { name: 'migrations' }, signal)).text, 'Always reversible.\n')
  assert.equal((await callTool(tools[0]!, { name: '../../x' }, signal)).failed, true)
  assert.equal((await x.lend('p', 'architect', assert.fail)).tools.length, 0)
})

test('a server that never ends its list is cut off, a changed one stays stopped, and a waiting agent can be cancelled', async () => {
  const say = (list: string, more = '') => {
    writeFileSync(
      join(home, 'odd.cjs'),
      `require('fs').appendFileSync(${JSON.stringify(join(home, 'starts'))},'x');require('readline').createInterface({input:process.stdin}).on('line',(l)=>{const m=JSON.parse(l);${more}if(m.id!==undefined)console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:m.method==='tools/list'?${list}:{content:[]}}))})`,
    )
    return [process.execPath, join(home, 'odd.cjs')]
  }
  const tool = (n: string) => `{name:'${n}',inputSchema:{type:'object'}}`,
    trouble: string[] = [],
    starts = () => readFileSync(join(home, 'starts'), 'utf8').length
  set({ odd: { command: say(`{tools:[${tool('t.a')},${tool('t_a')}],nextCursor:'x'}`) } })
  const { tools } = await x.lend('p', 'builder', (t) => trouble.push(t))
  assert.deepEqual(
    tools.map((t) => t.name),
    ['odd_t_a', 'guide'],
  )
  assert.match(trouble.join(), /Two connected tools/)
  const before = starts()
  set({})
  await x.lend('p', 'builder', assert.fail)
  const r = await callTool(tools[0]!, {}, signal)
  assert.equal(r.failed, true)
  assert.match(r.text, /changed or removed/)
  assert.equal(starts(), before)
  set({ slow: { command: say('0', "if(m.method==='initialize')return;") } })
  const stop = new AbortController(),
    late = x.lend('p', 'builder', () => {}, stop.signal)
  setTimeout(() => stop.abort(new Error('cancelled')), 100)
  await assert.rejects(late, /cancelled/)
})
