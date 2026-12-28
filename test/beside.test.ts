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
  /** What its maker saw when it compared before it handed in again, and what lay in the reader's copy at each look. */ compared: string[] =
    []
  found: string[] = []
  leaves = false
  /** Something it sees go wrong each time that had been wrong before as well. */ also: string | null = null
  /** What it joins with at each hand-in. The owner's repository joins with a stroke. */ joins = ['+', '-', '/']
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
      this.found.push(existsSync(join(r.cwd, 'cases/run.sh')) ? await use(r, 'run', { command: 'bash cases/run.sh' }) : '')
      if (this.leaves)
        await use(r, 'run', {
          command: `mkdir -p cases && cat > cases/run.sh <<'X'
for v in before now; do node --input-type=module -e "import * as m from '/work/$v/index.mjs'; console.log('case', '$v', m.path(['a', 'b']))"; done
X
ln -s /etc/passwd cases/passwd`,
        })
      const lost = out.includes('before a/b') && !out.includes('now a/b')
      const issues = lost
        ? [
            {
              title: `path joins with ${/now a(.)b/.exec(out)?.[1]}`,
              severity: 'medium',
              detail: 'before a/b',
              file: 'index.mjs',
              broke: true,
              seen: true,
            },
          ]
        : []
      if (this.also)
        issues.push({ title: 'An empty list fails', severity: this.also, detail: 'seen', file: 'index.mjs', broke: false, seen: true })
      // Each time it is another fault, so the one from before is gone.
      return done({ summary: 'compared', issues, earlier: [{ number: 1, resolved: true }], touches: [] })
    }
    if (r.tools.some((t) => t.name === 'hand_in')) {
      const own = readFileSync(join(r.cwd, 'index.mjs'), 'utf8')
      for (const by of this.joins) {
        put(r.cwd, 'index.mjs', own.replace("'/'", `'${by}'`) + 'export const shout = (s) => s.toUpperCase()\n')
        if (this.leaves) this.compared.push(await use(r, 'compare', {}))
        this.said.push(await use(r, 'hand_in', { summary: 'done' }))
      }
      return done({ summary: 'done', concerns: [] })
    }
    return super.run(r)
  }
}

async function changed(brain: Pair, look: (app: Awaited<ReturnType<typeof createApp>>, p: string) => void) {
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
  const app = await createApp(join(home, 'factory'), [brain])
  app.factory.recheckAfter = 0
  app.factory.faults = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: src })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    const r = await app.engine.settled(app.factory.requestChange(p, `Loud text${SPELLED}`))
    assert.equal(r.status, 'done', `${r.error} ${brain.said.join('\n')} ${brain.ran.join('\n')}`)
    look(app, p)
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
}

test('the reader of a change to a repository runs it beside what was there before', async () => {
  const brain = new Pair()
  await changed(brain, (app, p) => {
    // Nobody had promised it and no test knew of it: only the comparison could tell.
    assert.match(brain.ran[0]!, /before a\/b\s+now a\+b/)
    assert.match(brain.said[0]!, /Not accepted[\s\S]*path joins with \+/)
    // What else broke while that was put right goes back as well, although it is not the first look any more.
    assert.match(brain.said[1]!, /Not accepted[\s\S]*path joins with -/)
    // Only what a correction brought in tells its maker to step back.
    assert.doesNotMatch(brain.said[0]!, /Do not patch on top/)
    assert.match(brain.said[1]!, /Do not patch on top/)
    assert.match(brain.said[2]!, /^Accepted/)
    assert.equal(brain.said.length, 3)
    assert.match(brain.ran.at(-1)!, /before a\/b\s+now a\/b/)
    assert.deepEqual(
      app.store.nodes(p, 'issue').filter((x) => x.status === 'open'),
      [],
    )
  })
})

test('a small fault that was seen holds nothing up and is on record; a larger one goes back more than once', async () => {
  const small = new Pair()
  small.joins = ['/']
  small.also = 'low'
  await changed(small, (app, p) => {
    assert.match(small.said[0]!, /^Accepted/)
    assert.deepEqual(
      app.store.nodes<any>(p, 'issue').map((x) => [x.title, x.status, x.data.severity]),
      [['An empty list fails', 'open', 'low']],
    )
  })
  const larger = new Pair()
  larger.joins = ['/', '/', '/', '/']
  larger.also = 'medium'
  await changed(larger, (app, p) => {
    for (const x of larger.said.slice(0, 3)) assert.match(x, /^Not accepted[\s\S]*An empty list fails/)
    assert.match(larger.said[3]!, /^Accepted/)
    assert.equal(app.store.nodes(p, 'issue').filter((x) => x.status === 'open').length, 1)
  })
})

test('what breaks again and again ends with the last hand-in, and is on record', async () => {
  const brain = new Pair()
  brain.joins = ['+', '-', '=', ':']
  await changed(brain, (app, p) => {
    for (const x of brain.said.slice(0, 3)) assert.match(x, /^Not accepted/)
    assert.match(brain.said[3]!, /^Accepted/)
    const open = app.store.nodes(p, 'issue').filter((x) => x.status === 'open')
    assert.ok(
      open.some((x) => x.title === 'path joins with :'),
      JSON.stringify(open),
    )
  })
})

test('the cases of the reader go to the maker, who tries a correction with them, and are there at the next look', async () => {
  const brain = new Pair()
  brain.leaves = true
  await changed(brain, () => {
    assert.match(brain.compared[0]!, /has left no cases/)
    assert.match(brain.said[0]!, /Not accepted[\s\S]*call `compare`/)
    assert.match(brain.compared[1]!, /exit 0\ncase before a\/b\s+case now a-b/, 'the work as it is now, before it is handed in')
    assert.match(brain.compared[2]!, /case before a\/b\s+case now a\/b/)
    assert.equal(brain.found[0], '')
    assert.match(brain.found[1]!, /case before a\/b\s+case now a-b/)
    assert.match(brain.said.at(-1)!, /^Accepted/)
    assert.doesNotMatch(brain.compared.join(''), /root:/)
  })
})
