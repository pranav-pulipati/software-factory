import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { installKey, keepPackages, lendPackages, locksOf } from '../src/factory/packages.ts'
import { buildCommit } from '../src/factory/verify.ts'
import { Repo } from '../src/factory/git.ts'

const place = (name: string) => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  return mkdtempSync(join(homedir(), `.cache/factory-test/${name}-`))
}
test('packages are shared only where everything that decides them is known and the same', () => {
  const dir = place('key'),
    key = (m: object, install = 'npm install --no-audit') => {
      writeFileSync(join(dir, 'package.json'), JSON.stringify(m))
      return installKey(dir, install)
    }
  try {
    const plain = key({ name: 'a', dependencies: { left: '1' } })
    assert.ok(plain)
    assert.equal(
      key({ name: 'a', version: '2', scripts: { test: 'node --test' }, dependencies: { left: '1' } }),
      plain,
      'its own version and other commands decide nothing',
    )
    assert.notEqual(key({ name: 'a', dependencies: { left: '2' } }), plain)
    assert.notEqual(key({ name: 'a', dependencies: { left: '1' } }, 'npm install --omit=dev'), plain)
    for (const m of [
      { scripts: { postinstall: 'node make.js' } },
      { scripts: { prepare: 'npm run build' } },
      { dependencies: { a: 'file:../a' } },
      { dependencies: { a: './a' } },
    ])
      assert.equal(key(m), null, JSON.stringify(m))
    assert.ok(key({ name: 'a', scripts: { prepare: 'husky' } }), 'git hooks bring no packages')
    for (const c of ['npx -y pnpm@12.6.0 install --frozen-lockfile', 'CI=1 pnpm install', 'corepack pnpm install'])
      assert.ok(key({ name: 'a' }, c), c)
    for (const c of [
      'npx -y left install',
      'npm install && node make.js',
      'npm install; rm x',
      'pip install -r requirements.txt',
      'npm install left',
      '',
    ])
      assert.equal(key({ name: 'a' }, c), null, c)
    writeFileSync(join(dir, 'package-lock.json'), '{}')
    const locked = key({ name: 'a', dependencies: { left: '1' } })
    assert.notEqual(locked, plain)
    assert.ok(locked)
    symlinkSync('/etc', join(dir, 'node_modules'))
    assert.equal(key({ name: 'a' }), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('a build takes the packages of an earlier one, and asks again when they are old', async () => {
  const root = place('lend')
  try {
    const repo = new Repo(join(root, 'repo'), join(root, 'wt'))
    await repo.init({
      '.gitignore': 'node_modules/\n',
      'package.json': '{"name":"a","dependencies":{"left":"1"}}',
      'a.test.mjs': "import left from 'left'; import t from 'node:test'; t('has it', () => { if (left !== 5) throw 1 })\n",
    })
    const runtime = { surface: 'library', install: 'npm install', build: '', test: 'node --test', start: '' } as any,
      from = join(root, 'from'),
      store = join(root, 'packages')
    await repo.export('main', from)
    const key = installKey(from, runtime.install)!
    mkdirSync(join(from, 'node_modules/left'), { recursive: true })
    writeFileSync(join(from, 'node_modules/left/package.json'), '{"name":"left","type":"module","exports":"./i.js"}')
    writeFileSync(join(from, 'node_modules/left/i.js'), 'export default 5\n')
    writeFileSync(join(from, 'package-lock.json'), '{}')
    await keepPackages(store, key, from, [])
    mkdirSync(join(root, 'cache'))
    const b = await buildCommit(repo, await repo.head(), runtime, join(root, 'builds'), join(root, 'cache'))
    assert.equal(b.ok, true, JSON.stringify(b.stages))
    assert.match(b.stages[0]!.output, /earlier install/)
    assert.deepEqual(locksOf(b.dir), ['package-lock.json'])
    const ws = await repo.open('w')
    assert.equal(await repo.ignores('w', 'node_modules/'), true)
    assert.equal(await repo.ignores('w', 'package.json'), false)
    assert.equal(await lendPackages(store, key, ws, false), true)
    assert.equal(readFileSync(join(ws, 'node_modules/left/i.js'), 'utf8'), 'export default 5\n')
    assert.equal(existsSync(join(ws, 'package-lock.json')), false, 'nothing is added to the work itself')
    writeFileSync(join(ws, 'node_modules/left/i.js'), 'changed')
    const other = join(root, 'other')
    mkdirSync(other)
    await lendPackages(store, key, other)
    assert.equal(readFileSync(join(other, 'node_modules/left/i.js'), 'utf8'), 'export default 5\n', 'everyone has a copy of their own')
    const old = new Date(Date.now() - 2 * 24 * 3600e3)
    utimesSync(join(store, key), old, old)
    const late = join(root, 'late')
    mkdirSync(late)
    assert.equal(await lendPackages(store, key, late), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('a repository of several packages shares them too, and what any of its members says counts', async () => {
  const root = place('many')
  try {
    const dir = join(root, 'a'),
      store = join(root, 'packages'),
      put = (f: string, x: object | string) => writeFileSync(join(dir, f), typeof x === 'string' ? x : JSON.stringify(x)),
      key = () => installKey(dir, 'pnpm install --frozen-lockfile')
    mkdirSync(join(dir, 'adapters/one'), { recursive: true })
    put('package.json', { name: 'a' })
    put('pnpm-workspace.yaml', 'packages:\n  - adapters/*\n')
    put('adapters/one/package.json', { name: 'one', devDependencies: { a: 'workspace:*' } })
    const first = key()
    assert.ok(first)
    put('adapters/one/package.json', { name: 'one', devDependencies: { a: 'workspace:*', left: '1' } })
    const second = key()
    assert.ok(second)
    assert.notEqual(second, first)
    for (const m of [{ scripts: { postinstall: 'x' } }, { bin: './x.js' }, { dependencies: { b: 'file:../b' } }]) {
      put('adapters/one/package.json', m)
      assert.equal(key(), null, JSON.stringify(m))
    }
    put('adapters/one/package.json', { name: 'one', devDependencies: { a: 'workspace:*' } })
    put('pnpm-workspace.yaml', 'packages:\n  - adapters/*\npatchedDependencies:\n  left: x.patch\n')
    assert.equal(key(), null)
    put('pnpm-workspace.yaml', 'packages:\n  - adapters/*\n')
    mkdirSync(join(dir, 'node_modules/.pnpm'), { recursive: true })
    mkdirSync(join(dir, 'adapters/one/node_modules'))
    symlinkSync('../../..', join(dir, 'adapters/one/node_modules/a'))
    await keepPackages(store, first, dir, [])
    const to = join(root, 'b')
    mkdirSync(join(to, 'adapters'), { recursive: true })
    symlinkSync(root, join(to, 'adapters/one')) // a hostile copy: nothing is written through its link
    assert.equal(await lendPackages(store, first, to), true)
    assert.equal(existsSync(join(root, 'node_modules')), false)
    rmSync(join(to, 'adapters/one'))
    rmSync(join(to, 'node_modules'), { recursive: true })
    mkdirSync(join(to, 'adapters/one'))
    await lendPackages(store, first, to)
    assert.equal(readlinkSync(join(to, 'adapters/one/node_modules/a')), '../../..')
    symlinkSync('/etc', join(dir, 'adapters/one/node_modules/out'))
    await keepPackages(join(root, 'none'), first, dir, [])
    assert.equal(existsSync(join(root, 'none', first)), false, 'what leads elsewhere is not kept')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
