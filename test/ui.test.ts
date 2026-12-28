import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createApp } from '../src/app.ts'
import { createServer } from '../src/server/server.ts'
import { BROWSER } from '../src/sandbox/sandbox.ts'
import { Scripted } from './fixtures/scripted.ts'

const built = existsSync(join(import.meta.dirname, '../ui/dist/index.html')) && existsSync(BROWSER)
mkdirSync(join(homedir(), '.cache/factory-test'), { recursive: true })
const home = mkdtempSync(join(homedir(), '.cache/factory-test/u-')),
  PORT = 4680 + (process.pid % 9),
  shots = process.env.SHOTS

test('the whole journey through the real interface', { skip: !built && 'build the interface first: npm run ui:build' }, async () => {
  const app = await createApp(home, [new Scripted()]),
    web = createServer(app, 'secret', PORT)
  await new Promise<void>((ok) => web.server.listen(PORT, '127.0.0.1', ok))
  await app.ops.resume()
  app.engine.recover()
  const browser = await chromium.launch({ executablePath: BROWSER, args: ['--disable-gpu'] })
  after(async () => {
    await browser.close()
    for (const p of app.store.projects()) await app.ops.stop(p.id).catch(() => {})
    web.close()
    await app.close()
    rmSync(home, { recursive: true, force: true })
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }),
    problems: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text())
  })
  page.on('pageerror', (e) => problems.push(e.message))
  page.setDefaultTimeout(15000)
  const t0 = Date.now()
  let n = 0
  const shot = async (name: string) => {
    if (process.env.TIMES) console.error('at', name, Date.now() - t0)
    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.waitForTimeout(500)
      await page.screenshot({ path: join(shots, `${String(++n).padStart(2, '0')}-${name}.png`) })
    }
  }
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

  /** Real mouse click inside the prototype, which is shown scaled; the driver's own hit test ignores the scale. */
  const press = async (fid: string) => {
    const el = page.locator('iframe').first(),
      box = (await el.boundingBox())!,
      scale = box.width / (await el.evaluate((e) => (e as any).offsetWidth))
    const r = await page
      .frameLocator('iframe')
      .first()
      .locator(`[data-fid="${fid}"]`)
      .evaluate((e: any) => {
        const b = e.getBoundingClientRect()
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
      })
    // The browser sends clicks into a frame it has just loaded only a moment later, so arrive first, as a hand does.
    await page.mouse.move(box.x + r.x * scale, box.y + r.y * scale, { steps: 4 })
    await page.waitForTimeout(150)
    await page.mouse.click(box.x + r.x * scale, box.y + r.y * scale)
  }
  await page.goto(`http://127.0.0.1:${PORT}/#token=secret`)
  await page.getByLabel('What do you want to make?').fill('Something that counts')
  assert.doesNotMatch(page.url(), /secret/)
  await shot('home')
  await button('Start project').click()
  await button('Use the recommendations').waitFor()
  await shot('interview')
  await button('Use the recommendations').click()
  await button('Approve blueprint').waitFor()
  await shot('blueprint')
  await button('Approve blueprint').click()

  await page.getByText('The design is ready for your approval').first().waitFor()
  await page.keyboard.press('3')
  const frame = page.frameLocator('iframe').first()
  await frame.getByRole('heading', { name: 'Counter' }).waitFor()
  await button('Interact').click()
  await frame.locator('html[data-factory-mode=use]').waitFor({ state: 'attached' })
  await press('add')
  await frame.getByRole('status').getByText('1', { exact: true }).waitFor({ timeout: 4000 }) // the prototype runs its own script
  await button('Edit').click()
  await frame.locator('html[data-factory-mode=edit]').waitFor({ state: 'attached' })
  await press('title')
  await page.getByLabel('Selected element').waitFor()
  await shot('design')
  await button('Approve design').click()

  await page.keyboard.press('1')
  await page.getByLabel('The running product').waitFor({ timeout: 60000 })
  const product = page.frameLocator('iframe').first()
  await product.getByRole('button', { name: 'Add' }).click()
  await product.getByText('1', { exact: true }).waitFor()
  await shot('product')
  await page.getByRole('link', { name: 'Requirements' }).click()
  await page.getByText('The number is still there after a restart').first().waitFor()
  await shot('promises')
  await page.getByText('The number is still there after a restart').first().click()
  // The recording can be walked through: what was done, and what the product had to do for it.
  const did = page.getByRole('list', { name: 'What the test did' })
  await did.getByText('Restarted').waitFor()
  await shot('player')
  await page.getByLabel('Place in the recording').press('End')
  assert.ok((await did.locator('.hold').count()) > 0)
  await page.locator('.scene img').waitFor()
  await shot('player-end')
  await button('How it was checked').click()
  await shot('trace')
  await page.locator('details', { hasText: 'export default async' }).last().locator('summary').first().click()
  await page
    .getByText(/export default async/)
    .first()
    .waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('4')
  await page.getByRole('tab', { name: 'How it is built' }).click()
  await page.getByRole('button', { name: /^Server/ }).waitFor()
  await shot('plan')
  await page.keyboard.press('5')
  await page.getByText('server.mjs').first().click()
  await page.locator('.cm-content').waitFor()
  await shot('code')
  await page.keyboard.press('Escape')
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('6')
  await shot('operate')
  // Pointing at a button does not press it. The request says what was pointed at.
  await page.keyboard.press('1')
  await button('Point').click()
  await product.getByRole('button', { name: 'Add' }).hover()
  await shot('pointing')
  await product.getByRole('button', { name: 'Add' }).click()
  const wish = page.getByLabel(/What should be different about the button Add under Counter/)
  await wish.fill('Say Count instead')
  await shot('pointed')
  await product.getByText('1', { exact: true }).waitFor()
  await button('Ask for change').last().click()
  await page.getByText('Sent. The change appears').waitFor()
  const p = app.store.projects()[0]!.id,
    asked = app.engine.runs(p).find((r) => /Say Count instead/.test(String(r.input.request)))!
  assert.match(String(asked.input.request), /Kind: "button"[\s\S]*Reads: "Add"[\s\S]*Selector: /)
  assert.equal(asked.workflow, 'change')
  assert.equal(app.store.nodes(p, 'change').at(-1)!.title, 'Say Count instead')
  app.engine.cancel(asked.id) // what becomes of a change is the matter of other tests
  await product.getByRole('button', { name: 'Add' }).click()
  await product.getByText('2', { exact: true }).waitFor()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(page.url().replace(/#.*/, '#/'))
  await shot('home-dark')
  // From everyone who works or worked, to one agent and what it did.
  await page.getByRole('link', { name: 'Agents' }).click()
  await page.getByRole('heading', { name: 'Everything is done' }).waitFor()
  await page.getByRole('link', { name: /Say Count instead/ }).waitFor()
  await shot('agents')
  // What stands there is the latest work. An agent of earlier work is reached by its own address.
  const built = app.store.sessions(p).find((x) => x.role === 'builder')!
  await page.goto(page.url().replace(/#.*/, `#/p/${p}/operate?run=${built.run}&session=${built.id}`))
  await page.getByRole('heading', { name: 'Work done' }).waitFor()
  await page.locator('.sessions li.at details[open] .logs, .sessions li.at details[open] .muted').first().waitFor()
  await shot('agent-in-its-work')
  assert.deepEqual(problems, [])
  if (process.env.TIMES)
    for (const r of app.engine.runs(p).reverse())
      for (const x of app.engine.steps(r.id)) console.error(r.workflow, x.key, x.started - t0, (x.ended ?? Date.now()) - x.started)
})
