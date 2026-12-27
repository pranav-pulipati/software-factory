import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Engine } from '../src/engine/engine.ts'
import { Store } from '../src/kernel/store.ts'
import { notify, type Offer } from '../src/server/notify.ts'

test('one decision can be settled from the notification, the way that is recommended, and it goes away when it was decided elsewhere', async () => {
  const s = new Store(':memory:'),
    e = new Engine(s),
    p = s.createProject('Hearth', '').id,
    sent: { t: string; offers: Offer[]; gone: boolean }[] = [],
    opened: string[] = [],
    answered: string[] = [],
    pause = () => new Promise((r) => setTimeout(r, 90))
  e.define('ask', async (c) => {
    await c.wait('answers:1')
  })
  e.recover()
  const ask = (id: string, question: string) =>
    s.putNode(p, {
      id,
      kind: 'question',
      title: question,
      status: 'open',
      data: { question, why: 'It matters.', options: ['Monday', 'Sunday'], recommended: 'Monday' },
    })
  const deps = {
    store: s,
    engine: e,
    factory: {
      answerOne: (_: string, id: string, said: string) => {
        answered.push(`${id} ${said}`)
      },
      asks: () => false,
    },
  } as any
  const stop = notify(
    deps,
    (r) => {
      opened.push(r)
    },
    (t, _, offers) => {
      const x = { t, offers, gone: false }
      sent.push(x)
      return () => {
        x.gone = true
      }
    },
    20,
  )
  ask('q1', 'Which day does a week start on?')
  const one = e.start(p, 'ask')
  await pause()
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.t, 'Hearth: Which day does a week start on?')
  assert.deepEqual(
    sent[0]!.offers.map((o) => o.label),
    ['Monday', 'Look at it'],
  )
  sent[0]!.offers[0]!.act()
  await pause()
  assert.deepEqual(answered, ['q1 Monday'])
  sent[0]!.offers[1]!.act()
  assert.deepEqual(opened, ['inbox'])
  // Decided in the inbox instead: what is on the screen would be a question nobody asks any more.
  s.setStatus(p, 'q1', 'answered')
  e.cancel(one)
  await pause()
  assert.equal(sent[0]!.gone, true)
  // Several questions belong side by side, so only the way to them is offered.
  ask('q2', 'First?')
  ask('q3', 'Second?')
  e.start(p, 'ask')
  await pause()
  assert.deepEqual(
    sent.at(-1)!.offers.map((o) => o.label),
    ['Look at it'],
  )
  stop()
})
