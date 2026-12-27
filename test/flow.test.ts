import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/app.ts'
import { flow } from '../src/server/flow.ts'
import { Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'

test('the live map holds what agents, the owner and people did, each on the line of its work', { timeout: 60000 }, async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), '.cache/factory-test/flow-')),
    own = join(root, 'own')
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, c)
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Mira Holt', '-c', 'user.email=mira@x', ...a], { cwd: own })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'Lower case')
  const app = await createApp(join(root, 'home'), [new Dev()])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal((await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))).status, 'done')
    const f = await flow(app as never, p),
      mine = f.rows.filter((r) => r.line === 'change-1')
    assert.deepEqual(f.people, ['Mira Holt'])
    assert.deepEqual(
      f.rows.filter((r) => r.kind === 'committed').map((r) => [r.who.name, r.what, r.line]),
      [['Mira Holt', 'Lower case', null]],
      'what the factory committed itself is on the line of its work, not here',
    )
    assert.equal(mine.at(-1)!.kind, 'asked')
    assert.equal(mine.at(-1)!.who.kind, 'you')
    assert.ok(mine.some((r) => r.who.role === 'builder'))
    assert.ok(mine.some((r) => r.who.role === 'qa'))
    assert.equal(f.lines.find((l) => l.id === 'change-1')!.state, 'done')
    assert.deepEqual(
      f.rows.map((r) => r.at),
      f.rows.map((r) => r.at).sort((a, b) => b - a),
    )
    assert.deepEqual(f.waiting, [])
    for (const actor of ['release', 'operations']) app.store.emit(p, 'release.live', { id: 'release-1', title: 'Version 1' }, actor)
    assert.equal((await flow(app as never, p)).rows.filter((r) => r.kind === 'released').length, 1, 'starting it again is no new version')
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})
