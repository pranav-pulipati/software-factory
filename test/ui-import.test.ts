import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createApp } from '../src/app.ts'
import { createServer } from '../src/server/server.ts'
import { Dev, EXISTING, put } from './fixtures/existing.ts'

test('an existing repository through the interface: add it, talk to a working agent, receive a branch', { timeout: 90000 }, async () => {
  mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
  const home = mkdtempSync(join(homedir(), '.cache/factory-test/uii-')),
    src = join(home, 'text-helpers'),
    PORT = 4637
  const git = (...a: string[]) =>
    execFileSync('git', ['-C', src, '-c', 'user.name=me', '-c', 'user.email=me@localhost', ...a], { encoding: 'utf8' }).trim()
  mkdirSync(src)
  git('init', '-q', '-b', 'develop')
  for (const [f, c] of Object.entries(EXISTING)) put(src, f, c)
  git('add', '-A')
  git('commit', '-qm', 'one')
  const brain = new Dev(),
    app = await createApp(join(home, 'factory'), [brain]),
    web = createServer(app, 'secret', PORT)
  app.factory.recheckAfter = 100
  app.factory.faults = 0
  app.engine.recover()
  await new Promise<void>((ok) => web.server.listen(PORT, '127.0.0.1', ok))
  const browser = await chromium.launch({ executablePath: '/opt/brave.com/brave/brave', args: ['--disable-gpu'] }),
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(8000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const shot = async (n: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${n}.png`) })
  }
  let look: NodeJS.Timeout | undefined
  try {
    await page.goto(`http://127.0.0.1:${PORT}/#token=secret`)
    await page.getByText('Existing repository').click()
    await page.getByLabel('Which repository should it work on?').fill(src)
    await shot('20-add')
    await page.getByRole('button', { name: 'Add repository' }).click()
    await page.getByRole('link', { name: 'Requirements' }).click()
    await page.getByText('slug lowers the case').waitFor()
    await page.getByRole('link', { name: /slug trims spaces.*Broken/ }).waitFor()
    await shot('21-learned')
    brain.patient = true
    await page.getByRole('link', { name: 'Product', exact: true }).click()
    await page.getByLabel('Ask for a change').fill('Add shout')
    await page.getByRole('button', { name: 'Ask for change' }).click()
    const dock = page.getByRole('region', { name: 'Agents at work' })
    await dock.getByRole('button', { name: /Builder/ }).click()
    await dock.getByLabel(/Message to/).fill('Use one exclamation mark')
    await shot('22-steer')
    await dock.getByRole('button', { name: 'Send message' }).click()
    await page.getByText('factory/add-shout').waitFor()
    assert.match(brain.told, /Use one exclamation mark/)
    await shot('23-delivered')
    assert.match(git('show', 'factory/add-shout:index.mjs'), /shout/)
    await page.getByRole('button', { name: 'Create pull request' }).waitFor()
    // A commit in the owner's own tools is noticed, and checked again without being asked.
    put(src, 'index.mjs', EXISTING['index.mjs'].replace('toLowerCase()', 'trim().toLowerCase()'))
    git('commit', '-qam', 'Trim')
    look = setInterval(() => void app.factory.follow(), 300)
    // Both changed neighbouring lines. That is said plainly, and merging the delivered branch settles it.
    await page
      .getByRole('alert')
      .getByText(/changed the same lines in: index.mjs/)
      .waitFor()
    await shot('24-conflict')
    try {
      git('merge', '-q', 'factory/add-shout')
    } catch {
      /* the conflict */
    }
    put(src, 'index.mjs', git('show', 'factory/add-shout:index.mjs').replace('toLowerCase()', 'trim().toLowerCase()') + '\n')
    git('commit', '-qam', 'Merge')
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    await page.getByRole('link', { name: 'Requirements' }).click()
    await page.getByText('3 of 3 met').first().waitFor()
    assert.equal(await page.getByRole('alert').count(), 0)
    clearInterval(look)
    assert.equal(await page.getByRole('link', { name: /Broken/ }).count(), 0)
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('file index.mjs')
    await page.keyboard.press('Enter')
    await page.locator('.cm-content:focus').waitFor()
    await page.keyboard.press('Control+f')
    await shot('25-code')
    // A mistake made in the editor is found by the build and points back to its line.
    put(src, 'broken.test.mjs', "import t from 'node:test'\n\nthis is not code\n")
    git('add', '-A')
    git('commit', '-qm', 'Break it')
    look = setInterval(() => void app.factory.follow(), 300)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /^Problems/ }).click()
    await page.getByRole('link', { name: 'broken.test.mjs, line 3' }).waitFor()
    await shot('30-problems')
    await page.getByRole('link', { name: 'broken.test.mjs, line 3' }).click()
    await page.waitForURL(/broken\.test\.mjs&line=3/)
    git('rm', '-qf', 'broken.test.mjs')
    git('commit', '-qm', 'Mend it')
    await page.getByText('This file no longer exists').waitFor()
    await page.getByText('The build and the tests pass, and no requirement is broken.').waitFor()
    clearInterval(look)
    for (let i = errors.length - 1; i >= 0; i--) if (/404/.test(errors[i]!)) errors.splice(i, 1) // asked for at the moment it was deleted
    await page.getByRole('button', { name: /^Problems/ }).click()
    // Find text, read a change side by side, take it back, and answer it line by line.
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByLabel('Find text in every file').fill('TOUPPERCASE')
    await page
      .getByRole('link', { name: /toUpperCase/ })
      .first()
      .click()
    await page.waitForURL(/line=\d/)
    await page.getByRole('button', { name: 'History', exact: true }).click()
    await page
      .getByRole('button', { name: /^Add shout/ })
      .first()
      .click()
    await page.locator('.changes table').waitFor()
    await shot('27-changes')
    brain.patient = false
    await page.getByRole('button', { name: /^Comment on line 2 of index.mjs/ }).click()
    await page.getByRole('textbox', { name: 'Comment on line 2' }).fill('Handle numbers too')
    await page.getByRole('button', { name: 'Add comment' }).click()
    await shot('28-comment')
    await page.getByRole('button', { name: 'Send comments' }).click()
    await page.getByText(/An agent is working on your comments/).waitFor()
    const asked = app.store.nodes<{ request: string }>(app.store.projects()[0]!.id, 'change').at(-1)!
    assert.match(asked.data.request, /index\.mjs, line 2 \(`export const shout.*`\): Handle numbers too/)
    for (const r of app.engine.runs(app.store.projects()[0]!.id))
      if (!['done', 'failed', 'cancelled'].includes(r.status)) app.engine.cancel(r.id)
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('26-phone')
    assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
    assert.deepEqual(errors, [])
  } catch (e) {
    await shot('29-failed')
    throw e
  } finally {
    clearInterval(look)
    await browser.close()
    web.close()
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})
