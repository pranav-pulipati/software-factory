import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createApp } from '../src/app.ts'
import type { AgentRequest, AgentResult } from '../src/agents/provider.ts'
import { changeReport } from '../src/server/report.ts'
import { Dev, EXISTING, put, SPELLED } from './fixtures/existing.ts'
import { use } from './fixtures/scripted.ts'

const TRIMS = EXISTING['index.mjs'].replace('toLowerCase()', 'toLowerCase().trim()')
/** Adds what was asked to the code as it finds it. The careless one breaks something older on the way, and puts it right when told. */
class Adds extends Dev {
  said: string[] = []
  careless = false
  override async run(r: AgentRequest): Promise<AgentResult> {
    if (!/senior engineer/.test(r.system)) return super.run(r)
    const found = readFileSync(join(r.cwd, 'index.mjs'), 'utf8') + 'export const shout = (s) => s.toUpperCase() + "!"\n',
      hand = async () => this.said.push(await use(r, 'hand_in', { summary: 'Shout' }))
    put(r.cwd, 'index.mjs', this.careless ? found.replace('.trim()', '') : found)
    await hand()
    if (!/^Accepted/.test(this.said[0]!)) {
      put(r.cwd, 'index.mjs', found)
      await hand()
    }
    return { output: { summary: 'Shout', concerns: [] }, text: '', inputTokens: 1, outputTokens: 1, costUsd: 0 }
  }
}
async function repository(
  name: string,
  brain: Adds,
  work: (x: { app: Awaited<ReturnType<typeof createApp>>; p: string; commit: (index: string, take?: string) => void }) => Promise<void>,
) {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const root = mkdtempSync(join(homedir(), `.cache/factory-test/${name}-`)),
    own = join(root, 'own')
  for (const [f, c] of Object.entries(EXISTING)) put(own, f, f === 'index.mjs' ? TRIMS : c)
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@x', ...a], { cwd: own, encoding: 'utf8' })
  git('init', '-qb', 'main')
  git('add', '-A')
  git('commit', '-qm', 'start')
  const app = await createApp(join(root, 'home'), [brain])
  app.factory.recheckAfter = 0
  app.engine.recover()
  try {
    const p = (await app.factory.importProject({ path: own, autonomy: 'autonomous' })).id
    await app.engine.settled(app.engine.runs(p)[0]!.id)
    assert.equal(app.store.claimState(p, 'text.trim'), 'proven')
    await work({
      app,
      p,
      commit: (index, take) => {
        if (take) git('merge', '-q', '--no-edit', take)
        put(own, 'index.mjs', index)
        git('commit', '-qam', 'by hand')
      },
    })
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
}
for (const [title, first] of [
  ['what the owner undid is not put into the next change, and is told', false],
  ['what the owner undid does not stop the next change when it was seen before that began', true],
] as const)
  test(title, { timeout: 60000 }, async () => {
    const brain = new Adds()
    await repository('undone', brain, async ({ app, p, commit }) => {
      commit(EXISTING['index.mjs'])
      await app.factory.syncSource(p)
      if (first) {
        await app.engine.settled(app.engine.start(p, 'verify', { quiet: true }))
        assert.equal(app.store.claimState(p, 'text.trim'), 'refuted')
      }
      const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
      assert.equal(run.status, 'done', run.error ?? '')
      assert.equal(brain.said.length, 1, brain.said.join('\n---\n'))
      assert.equal(app.store.node<any>(p, 'change-1')!.status, 'delivered')
      assert.deepEqual(app.store.node<any>(p, 'change-1.work')!.data.caught ?? [], [])
      assert.equal(app.store.claimState(p, 'text.trim'), 'refuted', 'it stays visible')
      assert.equal(app.store.claimState(p, 'text.lower'), 'proven', 'everything else was tried and held')
      const r = (await changeReport(app as never, p, 'change-1'))!
      assert.deepEqual(
        r.undone.map((x) => x.id),
        ['text.trim'],
      )
      // Once it holds again it counts again: the next change may not break it.
      commit(TRIMS + 'export const shout = (s) => s.toUpperCase() + "!"\n', app.store.node<any>(p, 'change-1')!.data.branch)
      await app.factory.syncSource(p)
      await app.engine.settled(app.engine.start(p, 'verify', { quiet: true }))
      assert.equal(app.store.claimState(p, 'text.trim'), 'proven')
      assert.equal((await changeReport(app as never, p, 'change-1'))!.undone.length, 0)
    })
  })
test('what a change breaks itself is still sent back, also right after a commit of the owner', { timeout: 60000 }, async () => {
  const brain = new Adds()
  brain.careless = true
  await repository('blamed', brain, async ({ app, p, commit }) => {
    commit(TRIMS + '// a note\n')
    await app.factory.syncSource(p)
    assert.equal(app.store.claimState(p, 'text.trim'), 'stale')
    const run = await app.engine.settled(app.factory.requestChange(p, 'Let it shout' + SPELLED))
    assert.equal(run.status, 'done', run.error ?? '')
    assert.equal(brain.said.length, 2)
    assert.match(brain.said[0]!, /Not accepted yet/)
    assert.equal(app.store.claimState(p, 'text.trim'), 'proven')
  })
})
