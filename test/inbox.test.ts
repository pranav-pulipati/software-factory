import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import type { AgentRequest, AgentResult } from '../src/agents/provider.ts'
import { readPolicy, practice, reword, station } from '../src/server/practice.ts'
import { inbox, settle, stopped } from '../src/server/inbox.ts'
import { changePage } from '../src/server/page.ts'
import { changeReport } from '../src/server/report.ts'
import { Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'
import { Scripted } from './fixtures/scripted.ts'

const setUp = async (brain: Scripted) => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/inbox-'))
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  return { root, app }
}

class Curious extends Scripted {
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (!/interview the owner/.test(r.system))
      return new Promise((_, no) => r.signal.addEventListener('abort', () => no(new Error('stopped'))))
    const q = (id: string) => ({ id, question: `Which ${id}?`, why: 'It matters.', options: ['one', 'two'], recommended: 'one' })
    return {
      output: {
        name: 'Thing',
        summary: 'A thing.',
        questions: [q('size'), q('colour')],
        ...(/Write the product brief/.test(r.prompt) ? { followUps: [] } : {}),
      },
      text: '',
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 0,
    }
  }
}
test('questions are answered one at a time, by choice or in own words, and work goes on after the last', async () => {
  const { root, app } = await setUp(new Curious())
  try {
    const p = (await app.factory.createProject({ idea: 'A thing', autonomy: 'guided', research: false })).id,
      run = app.engine.runs(p)[0]!.id,
      first = await app.engine.settled(run)
    assert.equal(first.status, 'waiting', first.error ?? '')
    const asks = inbox(app)
    assert.deepEqual(
      asks.map((a) => [a.kind, a.title, a.recommended]),
      [
        ['question', 'Which size?', 'one'],
        ['question', 'Which colour?', 'one'],
      ],
    )
    await assert.rejects(settle(app, p, asks[0]!.id, 'three', ''), /Choose one/)
    await assert.rejects(settle(app, p, 'question:none', 'one', ''), /settled already/)
    await settle(app, p, asks[0]!.id, 'two', '')
    assert.equal(inbox(app).length, 1)
    assert.equal(app.engine.get(run)!.status, 'waiting')
    await settle(app, p, asks[1]!.id, null, 'green, please')
    assert.equal(inbox(app).length, 0)
    for (let i = 0; i < 200 && app.store.nodes(p, 'question').some((q) => q.status === 'open'); i++)
      await new Promise((f) => setTimeout(f, 20))
    assert.deepEqual(
      app.store.nodes<any>(p, 'question').map((q) => [q.data.answer, q.data.by]),
      [
        ['two', 'owner'],
        ['green, please', 'owner'],
      ],
    )
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

class Asked extends Dev {
  asked = ''
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (!/experienced colleague the owner/.test(r.system)) return super.run(r)
    this.asked = r.prompt
    return { output: { answer: 'Only when asked.', wish: 'Whisper by default' }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
test('a release waits where the owner wants to be asked, and what they refuse is taken back out', async () => {
  const brain = new Asked(),
    { root, app } = await setUp(brain),
    own = join(root, 'own'),
    s = app.store
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c.replace('toLowerCase()', 'toLowerCase().trim()'))
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    // As if it had been made here, and its first version was live.
    const { source: _, ...rest } = s.project(p)!.settings
    s.run('UPDATE projects SET settings=? WHERE id=?', JSON.stringify(rest), p)
    const first = await app.factory.repo(p).head()
    s.putNode(p, {
      id: 'release-1',
      kind: 'release',
      title: 'Version 1',
      status: 'live',
      data: { version: 1, commit: first, url: null, notes: '' },
    })
    const policy = readPolicy({ release: { behaviour: 'ask', nonsense: 'ask', stored: 'whatever' } }, app.factory.policy)
    assert.deepEqual(policy.release, { behaviour: 'ask' })
    s.setSetting('policy', policy)
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
    assert.equal(run.status, 'waiting', run.error ?? '')
    const [a] = inbox(app)
    assert.equal(a!.kind, 'release')
    assert.match(a!.points[0]!, /lines? (was|were) used in the tests|which cannot be followed/)
    assert.equal(s.nodes(p, 'release').length, 1)
    assert.equal(s.node(p, 'change-1')!.status, 'held')
    // Somebody who did not build it answers what the owner wants to know, from the code and the record, and decides nothing.
    await app.engine.settled(app.factory.talk.ask(p, 'change-1', ' Does it shout at everybody? '))
    const said = (await changeReport(app, p, 'change-1'))!
    assert.equal(said.answering, false)
    assert.equal(said.run, run.id, 'the question is not the work')
    assert.deepEqual(
      said.talk.map((x) => [x.by, x.text, x.wish]),
      [
        ['owner', 'Does it shout at everybody?', undefined],
        ['reviewer', 'Only when asked.', 'Whisper by default'],
      ],
    )
    assert.match(brain.asked, /Let it shout[\s\S]*waits for the owner[\s\S]*\+.*[\s\S]*Owner: Does it shout/)
    assert.equal(s.node(p, 'change-1')!.status, 'held')
    assert.equal(app.engine.get(run.id)!.status, 'waiting')
    // Somebody without the factory gets the same in one file, with nothing in it that could run.
    s.setStatus(p, 'change-1', 'held', { talk: [...said.talk, { by: 'owner', text: '<script>alert(1)</script>', at: 1 }] }, 'owner')
    const page = (await changePage(app, p, 'change-1'))!
    assert.match(page.name, /^[a-z0-9-]+\.html$/)
    assert.match(page.html, /Waiting for a decision[\s\S]*What it has to do[\s\S]*Only when asked/)
    assert.doesNotMatch(page.html, /<script/)
    // Where the look was not judged since the last change, having it judged is the advice, and nothing is released by a slip.
    const gates = app.factory.gates.bind(app.factory),
      open = (state: string) => {
        app.factory.gates = (x: string) => [...gates(x), { id: 'design', mandatory: false, state, detail: '', commit: null } as any]
      }
    open('not-evaluated')
    const [b] = inbox(app)
    assert.equal(b!.recommended, 'look')
    assert.ok(b!.choices.some((c) => c.id === 'look'))
    assert.match(b!.doubts!.join(), /not looked at/)
    open('pass')
    const [c] = inbox(app)
    assert.notEqual(c!.recommended, 'look')
    assert.equal(c!.doubts!.length, 0)
    app.factory.gates = gates
    await settle(app, p, a!.id, 'no', '')
    assert.equal((await app.engine.settled(run.id)).status, 'done')
    assert.equal(s.node(p, 'change-1')!.status, 'declined')
    assert.equal(s.nodes(p, 'release').length, 1)
    assert.doesNotMatch(await app.factory.repo(p).read('main', 'index.mjs'), /shout/)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('rules of the owner are kept, counted and proposed only where they are about the product', async () => {
  const { root, app } = await setUp(new Scripted()),
    s = app.store
  try {
    app.factory.addRule('Every list says what to do when it is empty.')
    const [r] = app.factory.rules(),
      p = s.createProject('One', 'idea').id
    s.putNode(p, {
      id: 'change-1.work',
      kind: 'task',
      title: 'Work',
      status: 'done',
      data: { claims: [], caught: [{ by: 'reader', title: 'The empty list is blank', detail: '', rule: r!.id }] },
    })
    const x = practice(app)
    assert.deepEqual(
      x.rules.map((y) => [y.text, y.by, y.caught, y.last?.what]),
      [['Every list says what to do when it is empty.', 'owner', 1, 'The empty list is blank']],
    )
    assert.equal(x.stations.find((y) => y.id === 'review')!.caught, 1)
    for (const [i, about] of ['product', 'checks', 'product', 'product', 'product'].entries())
      s.putNode(p, {
        id: `lesson-${i}`,
        kind: 'lesson',
        title: `Rule ${i}`,
        status: 'candidate',
        data: { text: `Rule ${i}`, scope: 'project', about },
      })
    assert.equal(inbox(app).length, 3, 'not more in a day')
    await settle(app, p, 'rule:lesson-4', 'all', '')
    await settle(app, p, 'rule:lesson-3', 'no', '')
    assert.deepEqual(
      app.factory.rules().map((y) => y.title),
      ['Every list says what to do when it is empty', 'Rule 4'],
    )
    assert.equal(inbox(app).length, 1)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

/** Notes the instructions that each role was given. */
class Told extends Scripted {
  systems: string[] = []
  override async run(r: AgentRequest) {
    this.systems.push(r.system)
    return { output: { answer: 'x' }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0.5 }
  }
}
test('a step takes the words of the owner from the next work on, keeps every version, and says what happened under each', async () => {
  const brain = new Told(),
    { root, app } = await setUp(brain),
    s = app.store
  try {
    const p = s.createProject('One', 'idea').id,
      run = 'r-1',
      info = { run, key: 'k', signal: new AbortController().signal } as any
    s.run("INSERT INTO runs(id,project,workflow,input,status,created,updated) VALUES(?,?,'change','{}','running',1,1)", run, p)
    const ask = (role: 'builder' | 'qa') =>
      app.workforce.run({
        project: p,
        role,
        info,
        cwd: root,
        files: 'none',
        prompt: 'x',
        system: 'Base.',
        schema: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false },
      })
    await ask('builder')
    reword(app, 'build', '  Prefer the standard library. ')
    await ask('builder')
    await ask('qa')
    assert.equal(brain.systems[0], 'Base.')
    assert.match(
      brain.systems[1]!,
      /^Base\.\n\n# How the owner wants this step to be done\nPrefer the standard library\.\n[\s\S]*never loosens/,
    )
    assert.equal(brain.systems[2], 'Base.', 'only the step it was said to')
    const d = reword(app, 'build', 'Prefer the standard library.')
    assert.equal(d.wordings.length, 2, 'the same words are no new version')
    assert.deepEqual(
      d.wordings.map((w) => [w.text, w.times, w.costUsd]),
      [
        ['', 1, 0.5],
        ['Prefer the standard library.', 1, 0.5],
      ],
    )
    assert.equal(practice(app).stations.find((x) => x.id === 'build')!.own, 'Prefer the standard library.')
    assert.match(d.roles[0]!.says, /engineer/)
    const back = reword(app, 'build', '')
    assert.deepEqual(
      back.wordings.map((w) => w.text),
      ['', 'Prefer the standard library.', ''],
    )
    await ask('builder')
    assert.equal(brain.systems[3], 'Base.')
    assert.throws(() => reword(app, 'release', 'x'), /nobody to tell/)
    assert.throws(() => reword(app, 'nonsense', 'x'), /no such step/)
    assert.throws(() => reword(app, 'build', 'x'.repeat(4001)), /4000/)
    assert.equal(station(app, 'constructor'), null)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})
test('work that stopped says what was not met and what the test saw, in the words of the owner', () => {
  const one = stopped(
    '"Export as CSV" was rejected 4 times. Last reason:\nClaim: The file opens in a spreadsheet.\nObserved: the first line was empty',
  )
  assert.equal(one.tried, 4)
  assert.match(one.why, /handed in 4 times .* this requirement was not met/)
  assert.deepEqual(one.points, ['The file opens in a spreadsheet. The test saw: the first line was empty'])
  assert.match(
    stopped('"X" was rejected 2 times. Last reason:\nClaim: A.\nObserved: b\n\nClaim: C.\nObserved: d').why,
    /these 2 requirements were not met/,
  )
  const other = stopped('The disk is full\n- 0 bytes left')
  assert.deepEqual(other, { why: 'The disk is full', points: ['0 bytes left'], tried: 0 })
})

test('a line that no test used is said in the few words beside a recommendation, wherever it is', async () => {
  const { shortDoubt } = await import('../src/server/inbox.ts')
  assert.equal(shortDoubt([], 0, 1), '1 untested line')
  assert.equal(shortDoubt([], 2, 3), '3 untested lines, and 2 small design flaws found')
  assert.equal(shortDoubt([], 0, 0, 2), '2 known faults still open')
  assert.equal(shortDoubt([], 0), '')
})
