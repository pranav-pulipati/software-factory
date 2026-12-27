import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fold, readable, unfold } from '../src/factory/shared.ts'

const SETUP = `import { randomUUID } from 'node:crypto'\nconst PASSWORD = 'long enough $& $1'\nexport async function start(t) { return [PASSWORD, randomUUID().length, t] }\nexport const two = () => 2\n`
const check = (name: string, uses: string) =>
  `import { ${uses} } from './setup.mjs'\nconst PASSWORD = 'its own'\nexport default async (t) => [${name}, PASSWORD, ${uses.split(', ')[0]}(t)]\n`
const load = async (source: string) => (await import(`data:text/javascript,${encodeURIComponent(source)}`)).default

test('a shared setup is folded into each check, and names of the two never meet', async () => {
  const a = fold(check('1', 'start'), () => SETUP)
  assert.doesNotMatch(a, /setup\.mjs/)
  const [n, own, made] = await (await load(a))('x')
  assert.deepEqual([n, own, await made], [1, 'its own', ['long enough $& $1', 36, 'x']])
  assert.equal(
    fold('export default 1', () => SETUP),
    'export default 1',
  )
  assert.match(
    fold(check('1', 'start'), () => null),
    /setup\.mjs/,
    'a missing file is left to be reported',
  )
})
test('checks go back to their author with the setup once, and come back the same', async () => {
  const kept = {
    a: fold(check('1', 'start'), () => SETUP),
    b: fold(check('2', 'two, start'), () => SETUP),
    c: 'export default 3\n',
    d: fold(check('4', 'two'), () => 'export const two = () => 22\n'),
  }
  const files = unfold(kept)
  assert.deepEqual(Object.keys(files).sort(), ['a.mjs', 'b.mjs', 'c.mjs', 'd.mjs', 'setup-2.mjs', 'setup.mjs'])
  assert.match(files['setup.mjs']!, /export \{ start, two \}/)
  for (const id of ['a', 'b', 'c', 'd'] as const)
    assert.equal(
      fold(files[`${id}.mjs`]!, (f) => files[f] ?? null),
      kept[id],
    )
  const mended: Record<string, string> = { ...files, 'setup.mjs': files['setup.mjs']!.replace('=> 2', '=> 5') }
  assert.equal((await (await load(fold(mended['b.mjs']!, (f) => mended[f]!)))('x'))[2], 5)
})
test('a reader sees a shared setup once', () => {
  const show = readable(),
    a = fold(check('1', 'start'), () => SETUP),
    b = fold(check('2', 'start'), () => SETUP)
  assert.equal(show(a), a)
  assert.ok(show(b).length < b.length / 1.5)
  assert.match(show(b), /shown above, from which it takes start/)
})
