import { appendFileSync } from 'node:fs'
import { Store } from '../../src/kernel/store.ts'
import { Engine } from '../../src/engine/engine.ts'
const [db, log, kill] = process.argv.slice(2) as [string, string, string]
const say = (t: string) => appendFileSync(log, t + '\n')
const s = new Store(db), e = new Engine(s)
e.define('w', async (c) => {
  await c.step('first', () => say('first'))
  await c.step('second', () => { say('second:start'); if (kill === 'true') process.kill(process.pid, 'SIGKILL'); say('second:end') })
  await c.step('third', () => say('third'))
})
const p = s.projects()[0]?.id ?? s.createProject('p', '').id
const recovered = e.recover()
const id = recovered ? e.runs(p)[0]!.id : e.start(p, 'w')
const r = await e.settled(id); await e.stop()
process.exit(r.status === 'done' ? 0 : 1)
